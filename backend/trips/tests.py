from unittest.mock import patch

from django.db import DatabaseError
from django.test import TestCase
from django.urls import reverse

from core.services import NoRoute, ServiceUnavailable
from trips import services
from trips.models import Trip


def fake_route(points):
    """Straight lines at 55 mph: 260 miles, then 690."""
    return [
        {
            "distance_miles": miles, "duration_hours": miles / 55,
            "geometry": {"type": "LineString",
                         "coordinates": [[a[1], a[0]], [b[1], b[0]]]},
            "directions": [{"text": "Start driving", "type": "depart", "modifier": "", "miles": miles}],
        }
        for miles, a, b in zip((260, 690), points, points[1:])
    ]


VALID = {
    "current_location": "Dallas, TX", "pickup_location": "Tulsa, OK",
    "dropoff_location": "Chicago, IL", "cycle_used_hrs": 22,
    "start_time": "2026-01-05T08:00",
}


class PlanTripTests(TestCase):
    def setUp(self):
        patcher = patch.object(services, "get_route", side_effect=fake_route)
        self.route = patcher.start()
        self.addCleanup(patcher.stop)

    def plan(self, **changes):
        body = {k: v for k, v in {**VALID, **changes}.items() if v is not ...}
        return self.client.post(reverse("plan-trip"), body, content_type="application/json")

    def test_plan(self):
        data = self.plan().json()
        self.assertEqual(data["timezone"], "America/Chicago")
        self.assertEqual(data["totals"]["departure"], "2026-01-05T08:00:00")
        self.assertEqual(data["totals"]["distance_miles"], 950)
        self.assertTrue(data["compliance"]["all_passed"])
        self.assertTrue(all(d["total_hours"] == 24 for d in data["per_day"]))
        self.assertEqual(len(data["legs"]), 2)
        self.assertEqual([s["kind"] for s in data["stops"]][-1], "dropoff")

    def test_times_are_local_to_the_origin(self):
        """A UTC instant is shown on the driver's clock, not the server's."""
        data = self.plan(current_location="Denver, CO", start_time="2026-01-05T15:00:00Z").json()
        self.assertEqual(data["timezone"], "America/Denver")
        self.assertEqual(data["totals"]["departure"], "2026-01-05T08:00:00")

    def test_default_departure_is_a_quarter_hour(self):
        departure = self.plan(start_time=...).json()["totals"]["departure"]
        self.assertIn(departure[14:], {"00:00", "15:00", "30:00", "45:00"})

    def test_picked_coordinates_win_over_the_label(self):
        self.plan(pickup_location="My yard", pickup_coords={"lat": 36.1, "lng": -95.9})
        self.assertEqual(self.route.call_args.args[0][1], (36.1, -95.9))

    def test_saved_plan_round_trips(self):
        planned = self.plan().json()
        fetched = self.client.get(reverse("trip-detail", args=[planned["trip_id"]]))
        self.assertEqual(fetched.json(), planned)
        pk = Trip.objects.get().pk
        self.assertEqual(self.client.get(f"/api/trips/{pk}/").status_code, 404)

    def test_database_outage_still_returns_the_plan(self):
        with patch.object(Trip.objects, "create", side_effect=DatabaseError), self.assertLogs("trips"):
            response = self.plan()
        self.assertEqual(response.status_code, 200)
        self.assertIsNone(response.json()["trip_id"])

    def test_bad_input(self):
        for changes, field in [
            ({"cycle_used_hrs": "abc"}, "cycle_used_hrs"),
            ({"cycle_used_hrs": -1}, "cycle_used_hrs"),
            ({"cycle_used_hrs": 71}, "cycle_used_hrs"),
            ({"pickup_location": ""}, "pickup_location"),
            ({"dropoff_location": ...}, "dropoff_location"),
            ({"start_time": "tomorrow"}, "start_time"),
            ({"start_time": "2026-13-45T99:00"}, "start_time"),
            ({"current_coords": {"lat": 200, "lng": 0}}, "current_coords"),
        ]:
            with self.subTest(changes):
                response = self.plan(**changes)
                self.assertEqual(response.status_code, 400)
                self.assertEqual(response.json()["field"], field)
                self.assertTrue(response.json()["error"])

    def test_unknown_place_names_the_field(self):
        with patch.object(services, "geocode",
                          side_effect=lambda q: None if q == "Xyzzy" else {"label": q, "lat": 40, "lng": -90}):
            response = self.plan(dropoff_location="Xyzzy")
        self.assertEqual((response.status_code, response.json()["field"]), (400, "dropoff_location"))

    def test_upstream_failures(self):
        for error, code in [(NoRoute(), 400), (ServiceUnavailable("Routing is down."), 503)]:
            with self.subTest(code):
                self.route.side_effect = error
                self.assertEqual(self.plan().status_code, code)

    def test_unexpected_errors_do_not_leak(self):
        self.route.side_effect = RuntimeError("postgres://user:secret@host")
        with self.assertLogs("trips"):
            response = self.plan()
        self.assertEqual(response.status_code, 500)
        self.assertNotIn("secret", response.content.decode())
