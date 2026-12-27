"""
Tools Rig can call.

Tools that put something on screen return (content, artifact): the model reads
the short `content`, and the view forwards `artifact` to the browser. The full
plan stays out of the prompt; its route line alone is thousands of points.
"""

import json
import logging
import os
from datetime import datetime

from langchain_core.tools import tool

from core.services import ServiceUnavailable, geocode
from trips.models import Trip
from trips.services import PlanningError, run_trip_planning

from .rag import search_documents

logger = logging.getLogger(__name__)

# Lazy Gemini (google-genai) client for web-search grounding. Reuses the same
# GEMINI_API_KEY, so no extra provider or key is required.
_genai_client = None


def _get_genai_client():
    global _genai_client
    if _genai_client is None:
        key = os.environ.get("GEMINI_API_KEY")
        if not key:
            return None
        try:
            from google import genai
            _genai_client = genai.Client(api_key=key)
        except Exception:
            logger.exception("Could not create the Gemini client")
            return None
    return _genai_client


def _error(message: str) -> str:
    return json.dumps({"status": "error", "message": message})


def _saved_plan(trip_id: str):
    trip = Trip.objects.filter(public_id=str(trip_id), plan__isnull=False).first()
    return trip.plan if trip else None


def summarize_plan(plan: dict) -> dict:
    """What the model needs to talk about a trip, without the map geometry."""
    return {
        "trip_id": plan["trip_id"],
        "timezone": plan["timezone"],
        "inputs": plan["inputs"],
        "totals": plan["totals"],
        "stops": [
            {k: stop[k] for k in ("kind", "start", "end", "location")}
            for stop in plan["stops"]
        ],
        "compliance": {
            "all_passed": plan["compliance"]["all_passed"],
            "checks": [
                {k: c[k] for k in ("rule", "cfr_section", "limit_hours", "used_hours", "passed")}
                for c in plan["compliance"]["checks"]
            ],
        },
    }


@tool(response_format="content_and_artifact")
def plan_trip(current_location: str, pickup_location: str, dropoff_location: str,
              cycle_used_hrs: float, start_time: str = ""):
    """
    Plan a compliant trucking route and generate daily logs based on Hours of Service (HOS) rules.

    Args:
        current_location: Starting location (e.g. "Dallas, TX").
        pickup_location: Pickup location (e.g. "Tulsa, OK").
        dropoff_location: Dropoff destination (e.g. "Chicago, IL").
        cycle_used_hrs: Accumulated hours used on the 70-hour rolling cycle (0-70).
        start_time: Optional departure in local time, "YYYY-MM-DDTHH:MM". Leave empty to leave now.
    """
    try:
        departure = datetime.fromisoformat(start_time) if start_time else None
    except ValueError:
        return _error("start_time must look like 2026-01-31T08:00."), None
    try:
        plan = run_trip_planning(current_location, pickup_location, dropoff_location,
                                 float(cycle_used_hrs), start_time=departure)
    except (PlanningError, ServiceUnavailable) as e:
        return _error(str(e)), None
    return json.dumps({"status": "success", **summarize_plan(plan)}), {"plan": plan}


@tool
def geocode_location(query: str) -> str:
    """
    Geocode a location query to its latitude and longitude coordinates.

    Args:
        query: The place name (e.g. "Chicago, IL").
    """
    try:
        found = geocode(query)
    except ServiceUnavailable as e:
        return _error(str(e))
    if not found:
        return _error(f"Could not find '{query}'.")
    return json.dumps({"status": "success", **found})


@tool(response_format="content_and_artifact")
def get_trip_logs(trip_id: str, day: int = 0):
    """
    Read the daily logs of a planned trip and open them on the driver's screen.

    Args:
        trip_id: The trip_id returned by plan_trip or given in the on-screen trip context.
        day: 1-indexed day of the trip, or 0 for every day.
    """
    plan = _saved_plan(trip_id)
    if not plan:
        return _error(f"Trip {trip_id} not found."), None
    days = plan["per_day"]
    if day and not 1 <= day <= len(days):
        return _error(f"This trip has {len(days)} log days."), None
    wanted = [days[day - 1]] if day else days
    dates = {d["date"] for d in wanted}
    content = {
        "status": "success",
        "days": [{"day": days.index(d) + 1, **d} for d in wanted],
        "events": [
            {k: e[k] for k in ("status", "start", "end", "location", "note")}
            for e in plan["events"] if e["start"][:10] in dates
        ],
    }
    return json.dumps(content), {"plan": plan, "day": day or 1}


@tool(response_format="content_and_artifact")
def export_logs_pdf(trip_id: str):
    """
    Download a planned trip's daily logs as a PDF in the driver's browser.

    Args:
        trip_id: The trip_id returned by plan_trip or given in the on-screen trip context.
    """
    plan = _saved_plan(trip_id)
    if not plan:
        return _error(f"Trip {trip_id} not found."), None
    return json.dumps({
        "status": "success",
        "message": "The PDF is downloading in the driver's browser now. There is no link to share.",
    }), {"plan": plan}


@tool
def get_compliance_report(trip_id: str) -> str:
    """
    Get the Hours of Service (HOS) compliance audit (11-hour, 14-hour, 30-min break, 70-hour rules) for a trip.

    Args:
        trip_id: The trip_id returned by plan_trip or given in the on-screen trip context.
    """
    plan = _saved_plan(trip_id)
    if not plan:
        return _error(f"Trip {trip_id} not found.")
    return json.dumps({"status": "success", "compliance": plan["compliance"]})


@tool
def hos_quick_calc(cycle_used_hrs: float, drive_today_hrs: float = 0.0, hours_since_break: float = 0.0) -> str:
    """
    Perform a quick Hours of Service (HOS) calculation based on current clock values.
    
    Args:
        cycle_used_hrs: Accumulated hours on the 70-hour rolling cycle (0-70).
        drive_today_hrs: Driving hours spent today so far (0-11).
        hours_since_break: Hours of driving since the last 30 consecutive minutes not driving (0-8).
    """
    cycle_limit = 70.0
    drive_limit = 11.0
    break_limit = 8.0
    
    cycle_remain = max(0.0, cycle_limit - float(cycle_used_hrs))
    drive_remain = max(0.0, drive_limit - float(drive_today_hrs))
    break_remain = max(0.0, break_limit - float(hours_since_break))
    
    return json.dumps({
        "status": "success",
        "limits": {
            "cycle_used": cycle_used_hrs,
            "cycle_remaining": cycle_remain,
            "drive_used": drive_today_hrs,
            "drive_remaining": drive_remain,
            "hours_since_break": hours_since_break,
            "hours_to_break": break_remain
        },
        "guidance": (
            f"You have {drive_remain:.2f} driving hours left today, and need 30 minutes off the wheel after "
            f"{break_remain:.2f} more hours of driving. You have {cycle_remain:.2f} hours remaining on your 70-hour cycle."
        )
    })


@tool
def search_hos_docs(query: str) -> str:
    """
    Search the FMCSA Hours-of-Service guide and the HAULR app FAQ. This is the
    PRIMARY SOURCE OF TRUTH and MUST be consulted first for any question about
    HOS rules, driving/on-duty limits, breaks, the 70-hour cycle, 34-hour restart,
    daily log requirements, or how to use the HAULR application.

    Returns passages with page/source metadata so you can cite them as [Page X]
    or [App FAQ]. Answer ONLY from the returned chunks; do not invent rules.

    Args:
        query: A focused natural-language question about HOS rules or the app.
    """
    try:
        docs = search_documents(query)
    except Exception:
        logger.exception("Guide search failed")
        return json.dumps({"status": "error", "message": "Guide search is unavailable right now.",
                           "chunks": [], "citations": []})

    if not docs:
        return json.dumps({
            "status": "empty",
            "message": "No matching passages found in the FMCSA guide or app FAQ.",
            "chunks": [],
            "citations": [],
        })

    chunks = []
    citations = []
    for d in docs:
        src = d.metadata.get("source", "fmcsa-hos-guide")
        page_range = d.metadata.get("page_range", "N/A")
        title = d.metadata.get("title", "")
        chunks.append({
            "source": src,
            "page_range": page_range,
            "title": title,
            "content": d.page_content,
        })
        citations.append({
            "source": src,
            "page_range": page_range,
            "title": title,
            "snippet": d.page_content[:200] + "...",
        })

    return json.dumps({"status": "success", "chunks": chunks, "citations": citations})


@tool
def web_search(query: str) -> str:
    """
    Search the live public web for current, real-world info that is NOT in the
    FMCSA guide — e.g. current fuel/diesel prices, weather, road/weigh-station
    closures, state-specific idling or chain laws, recent regulation changes, or
    general trucking questions the guide doesn't cover.

    IMPORTANT: The FMCSA guide (search_hos_docs) is the source of truth for HOS
    rules — only use web_search for things outside it, or to fill a gap after
    search_hos_docs returned nothing. Always tell the driver when an answer comes
    from the web rather than the official guide.

    Args:
        query: A focused, self-contained web search question.
    """
    client = _get_genai_client()
    if not client:
        return json.dumps({"status": "error", "message": "Web search is unavailable right now.", "citations": []})

    try:
        from google.genai import types
        model = os.environ.get("GEMINI_CHAT_MODEL", "gemini-2.5-flash").replace("models/", "")
        resp = client.models.generate_content(
            model=model,
            contents=(
                "You are helping a truck driver. Answer this concisely and factually "
                f"using up-to-date web results. Question: {query}"
            ),
            config=types.GenerateContentConfig(
                tools=[types.Tool(google_search=types.GoogleSearch())],
                temperature=0.2,
            ),
        )

        text = (getattr(resp, "text", None) or "").strip()

        citations = []
        seen = set()
        candidates = getattr(resp, "candidates", None) or []
        if candidates:
            gm = getattr(candidates[0], "grounding_metadata", None)
            for ch in (getattr(gm, "grounding_chunks", None) or []):
                web = getattr(ch, "web", None)
                if not web:
                    continue
                uri = getattr(web, "uri", None)
                if not uri or uri in seen:
                    continue
                seen.add(uri)
                citations.append({
                    "source": uri,
                    "page_range": "web",
                    "title": getattr(web, "title", "") or uri,
                    "snippet": getattr(web, "title", "") or uri,
                })

        if not text:
            return json.dumps({"status": "empty", "message": "No useful web results found.", "citations": []})

        return json.dumps({"status": "success", "answer": text, "citations": citations})
    except Exception:
        logger.exception("Web search failed")
        return json.dumps({"status": "error", "message": "Web search is unavailable right now.", "citations": []})
