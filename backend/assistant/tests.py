"""Rig's conversation flow, with a scripted model and in-memory threads."""

import json
from unittest.mock import patch

from django.core.cache import cache
from django.test import TestCase
from langchain_core.messages import AIMessage, SystemMessage, ToolMessage
from langgraph.checkpoint.memory import InMemorySaver

from assistant import graph as rig
from assistant import views
from trips import services
from trips.tests import fake_route

TRIP = {"current_location": "Dallas, TX", "pickup_location": "Tulsa, OK",
        "dropoff_location": "Chicago, IL", "cycle_used_hrs": 22}


def call(name, args, id="call-1"):
    return AIMessage(content="", tool_calls=[{"name": name, "args": args, "id": id}])


class ScriptedModel:
    def __init__(self, *replies):
        self.replies, self.prompts = list(replies), []

    def bind_tools(self, tools):
        return self

    def invoke(self, messages):
        self.prompts.append(messages)
        return self.replies.pop(0)


class RigTests(TestCase):
    def setUp(self):
        cache.clear()
        self.closed = 0
        graph = rig.workflow.compile(checkpointer=InMemorySaver())
        for patcher in (
            patch.object(views, "_open_graph", return_value=(graph, self._close)),
            patch.object(services, "get_route", side_effect=fake_route),
        ):
            patcher.start()
            self.addCleanup(patcher.stop)

    def _close(self):
        self.closed += 1

    def model(self, *replies):
        model = ScriptedModel(*replies)
        patcher = patch.object(rig, "model_main", model)
        patcher.start()
        self.addCleanup(patcher.stop)
        return model

    def chat(self, message="", **extra):
        return self.client.post("/api/assistant/chat/", {
            "message": message, "thread_id": "thread-test", **extra,
        }, content_type="application/json")

    def test_plan_needs_approval_then_renders(self):
        model = self.model(call("plan_trip", TRIP), AIMessage(content="Rolling, 10-4."))
        first = self.chat("Plan it").json()
        self.assertEqual(first["needs_confirmation"]["pickup_location"], "Tulsa, OK")
        self.assertEqual(first["ui_actions"], [])

        done = self.chat(confirm=True).json()
        self.assertEqual(done["reply"], "Rolling, 10-4.")
        self.assertEqual(done["ui_actions"][0]["type"], "RENDER_TRIP")
        self.assertIn("route_geometry", done["ui_actions"][0]["payload"]["plan"])
        # The route line must never reach the model.
        seen = next(m for m in model.prompts[-1] if isinstance(m, ToolMessage))
        self.assertNotIn("route_geometry", seen.content)
        self.assertLess(len(seen.content), 6000)
        self.assertEqual(self.closed, 2)

    def test_ignoring_the_card_leaves_a_valid_history(self):
        model = self.model(call("plan_trip", TRIP), AIMessage(content="Copy."))
        self.chat("Plan it")
        self.assertEqual(self.chat("Never mind").json()["reply"], "Copy.")
        answered = {m.tool_call_id for m in model.prompts[-1] if isinstance(m, ToolMessage)}
        self.assertEqual(answered, {"call-1"})
        self.assertEqual(self.chat(confirm=True).status_code, 409)

    def test_logs_and_pdf_open_the_saved_trip(self):
        trip_id = services.run_trip_planning("Dallas, TX", "Tulsa, OK", "Chicago, IL", 22)["trip_id"]
        model = self.model(
            call("get_trip_logs", {"trip_id": trip_id, "day": 2}),
            call("export_logs_pdf", {"trip_id": trip_id}, "call-2"),
            AIMessage(content="There you go."),
        )
        actions = self.chat("Show day 2 and download", trip_id=trip_id).json()["ui_actions"]
        self.assertEqual([a["type"] for a in actions], ["SHOW_LOG_SHEET", "DOWNLOAD_LOGS"])
        self.assertEqual(actions[0]["payload"]["day"], 2)
        system = model.prompts[0][0]
        self.assertIsInstance(system, SystemMessage)
        self.assertIn(trip_id, system.content)

    def test_failed_planning_is_reported_to_the_model(self):
        model = self.model(call("plan_trip", {**TRIP, "cycle_used_hrs": 90}), AIMessage(content="No can do."))
        self.chat("Plan it")
        self.assertEqual(self.chat(confirm=True).json()["ui_actions"], [])
        result = json.loads(next(m for m in model.prompts[-1] if isinstance(m, ToolMessage)).content)
        self.assertEqual(result["status"], "error")

    def test_daily_limit_does_not_charge_for_confirming(self):
        with patch.object(views, "DAILY_CHAT_LIMIT", 1):
            self.model(call("plan_trip", TRIP), AIMessage(content="Done."))
            self.assertEqual(self.chat("Plan it").status_code, 200)
            self.assertEqual(self.chat(confirm=True).status_code, 200)
            self.assertEqual(self.chat("Again").status_code, 429)

    def test_errors_do_not_leak(self):
        self.model()  # pops from an empty script
        with patch.object(ScriptedModel, "invoke", side_effect=RuntimeError("key=secret")), self.assertLogs("assistant"):
            response = self.chat("Hi")
        self.assertEqual(response.status_code, 500)
        self.assertNotIn("secret", response.content.decode())

    def test_bad_requests(self):
        self.assertEqual(self.client.get("/api/assistant/chat/").status_code, 405)
        for body in ("nope", "[]", '{"message": ""}', '{"message": "hi"}'):
            with self.subTest(body):
                response = self.client.post("/api/assistant/chat/", body, content_type="application/json")
                self.assertEqual(response.status_code, 400)
