"""
Rig AI copilot: a plain JSON endpoint.

Runs the LangGraph agent to completion and returns one payload. Threads live in
a Postgres checkpointer, so a trip confirmation survives a cold start. The only
abuse guard is a per-visitor daily message cap, because the Gemini key is paid.
"""

import json
import logging
import os
from datetime import date

from django.core.cache import cache
from django.http import JsonResponse
from django.views.decorators.csrf import csrf_exempt

logger = logging.getLogger(__name__)

DAILY_CHAT_LIMIT = int(os.environ.get("RIG_DAILY_CHAT_LIMIT", "10"))
MAX_MESSAGE_CHARS = 2000
# Each tool round is two graph steps, so this allows about seven tool rounds.
MAX_GRAPH_STEPS = 15

_checkpoint_tables_ready = False


class RigOffline(Exception):
    pass


def get_client_ip(request):
    xff = request.META.get("HTTP_X_FORWARDED_FOR")
    return xff.split(",")[0].strip() if xff else request.META.get("REMOTE_ADDR", "anon")


def _over_daily_limit(ip: str) -> bool:
    key = f"rig:day:{ip}:{date.today().isoformat()}"
    cache.add(key, 0, 86400)
    return cache.incr(key) > DAILY_CHAT_LIMIT


def _open_graph():
    """
    Returns (graph, close). Imports here because langchain and langgraph take
    seconds to load, and trip planning runs in the same process without them.
    """
    global _checkpoint_tables_ready
    database_url = os.environ.get("DATABASE_URL")
    if not database_url:
        raise RigOffline("Rig is offline: no database is configured.")

    import psycopg
    from langgraph.checkpoint.postgres import PostgresSaver

    from .graph import workflow

    try:
        conn = psycopg.connect(database_url, prepare_threshold=None, autocommit=True)
    except psycopg.Error as e:
        raise RigOffline("Rig can't reach its memory right now. Try again in a minute.") from e
    try:
        saver = PostgresSaver(conn)
        if not _checkpoint_tables_ready:
            saver.setup()
            _checkpoint_tables_ready = True
        return workflow.compile(checkpointer=saver), conn.close
    except Exception:
        conn.close()
        raise


@csrf_exempt
def chat_view(request):
    """POST {message, thread_id, confirm, trip_id} -> {reply, citations, ui_actions, needs_confirmation}."""
    if request.method != "POST":
        return JsonResponse({"error": "Method not allowed"}, status=405)
    try:
        body = json.loads(request.body)
        message = str(body.get("message") or "").strip()
        thread_id = str(body.get("thread_id") or "").strip()
        trip_id = str(body.get("trip_id") or "").strip()
        confirm = body.get("confirm") is True
    except (ValueError, AttributeError):
        return JsonResponse({"error": "Invalid JSON body"}, status=400)

    if not message and not confirm:
        return JsonResponse({"error": "Message content cannot be empty."}, status=400)
    if len(message) > MAX_MESSAGE_CHARS:
        return JsonResponse({"error": "That message is too long, driver. Keep it under 2,000 characters."}, status=400)
    if not 8 <= len(thread_id) <= 100:
        return JsonResponse({"error": "A thread_id is required."}, status=400)

    try:
        graph, close = _open_graph()
    except RigOffline as e:
        return JsonResponse({"error": str(e)}, status=503)
    except Exception:
        logger.exception("Rig failed to start")
        return JsonResponse({"error": "Rig is offline right now. Try again in a minute."}, status=503)

    try:
        # Confirming finishes a message that was already counted.
        if not confirm and _over_daily_limit(get_client_ip(request)):
            return JsonResponse(
                {"error": f"That's a wrap for today, driver. Rig takes {DAILY_CHAT_LIMIT} "
                          f"messages per day. Back on the air tomorrow. 10-4."},
                status=429,
            )
        return JsonResponse(run_turn(graph, thread_id, message, confirm, trip_id))
    except NothingToConfirm:
        return JsonResponse({"error": "There's no trip waiting for approval. Ask me to plan it again."}, status=409)
    except Exception:
        logger.exception("Rig turn failed")
        return JsonResponse({"error": "Rig hit a snag. Try that again."}, status=500)
    finally:
        close()


class NothingToConfirm(Exception):
    pass


def run_turn(graph, thread_id: str, message: str, confirm: bool, trip_id: str = "") -> dict:
    """Advance one conversation by one user action and collect what the UI needs."""
    from langchain_core.messages import AIMessage, HumanMessage, ToolMessage
    from langgraph.types import Command

    from .graph import tool_error

    config = {
        "configurable": {"thread_id": thread_id, "on_screen_trip": _describe_trip(trip_id)},
        "recursion_limit": MAX_GRAPH_STEPS,
    }
    state = graph.get_state(config)
    awaiting_approval = any(task.interrupts for task in state.tasks)

    if confirm:
        if not awaiting_approval:
            raise NothingToConfirm()
        inputs = Command(resume=True)
    else:
        history = state.values.get("messages", [])
        unanswered = getattr(history[-1], "tool_calls", None) if history else None
        if unanswered:
            # The driver moved on without approving. Gemini rejects a history
            # with unanswered tool calls, so close them out first.
            graph.update_state(config, {"messages": [
                tool_error(call, "The driver did not approve this.") for call in unanswered
            ]}, as_node="execute_tools")
        inputs = {"messages": [HumanMessage(content=message)]}

    reply, citations, ui_actions, needs_confirmation = "", {}, [], None
    for chunk in graph.stream(inputs, config, stream_mode="updates"):
        for node, update in chunk.items():
            if node == "__interrupt__":
                needs_confirmation = update[0].value
                continue
            for msg in (update or {}).get("messages", []):
                if isinstance(msg, ToolMessage):
                    if action := _ui_action(msg):
                        ui_actions.append(action)
                    for c in _citations(msg):
                        citations.setdefault((c.get("source"), c.get("page_range"), c.get("title")), c)
                elif isinstance(msg, AIMessage) and _text(msg):
                    reply = _text(msg)

    return {
        "reply": reply,
        "citations": list(citations.values()),
        "ui_actions": ui_actions,
        "needs_confirmation": needs_confirmation,
    }


_ACTIONS = {
    "plan_trip": "RENDER_TRIP",
    "get_trip_logs": "SHOW_LOG_SHEET",
    "export_logs_pdf": "DOWNLOAD_LOGS",
}


def _ui_action(msg):
    if msg.name in _ACTIONS and msg.artifact:
        return {"type": _ACTIONS[msg.name], "payload": msg.artifact}
    return None


def _citations(msg) -> list:
    if msg.name not in ("search_hos_docs", "web_search"):
        return []
    try:
        return json.loads(msg.content).get("citations") or []
    except (TypeError, ValueError):
        return []


def _text(msg) -> str:
    """Gemini returns either a string or a list of content blocks."""
    if isinstance(msg.content, str):
        return msg.content
    return "".join(
        block if isinstance(block, str) else block.get("text", "") for block in msg.content
    )


def _describe_trip(trip_id: str) -> str:
    if not trip_id:
        return ""
    from .tools import _saved_plan, summarize_plan
    plan = _saved_plan(trip_id)
    return json.dumps(summarize_plan(plan)) if plan else ""
