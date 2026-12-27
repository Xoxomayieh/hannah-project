from unittest.mock import patch

import httpx
from django.test import SimpleTestCase

from core import services
from core.places import find_city, nearest_place


class PlacesTests(SimpleTestCase):
    def test_nearest_town_and_timezone(self):
        self.assertEqual(nearest_place(41.878, -87.63).label, "Chicago, IL")
        self.assertEqual(services.timezone_at(39.74, -104.99), "America/Denver")
        self.assertIsNone(nearest_place(0, 0))

    def test_find_city(self):
        for query, label in [
            ("Dallas, TX", "Dallas, TX"), ("dallas, texas", "Dallas, TX"),
            ("St. Louis, MO", "St. Louis, MO"), ("Saint Louis, MO, USA", "St. Louis, MO"),
            ("New York, NY", "New York City, NY"), ("Springfield, IL", "Springfield, IL"),
        ]:
            with self.subTest(query):
                self.assertEqual(find_city(query).label, label)
        for query, label in [("Dallas", "Dallas, TX"), ("nyc", "New York City, NY")]:
            with self.subTest(query):
                self.assertEqual(find_city(query).label, label)
        for query in ("Springfield", "100 Main St, Dallas, TX", "Nowhereville, TX", ""):
            with self.subTest(query):
                self.assertIsNone(find_city(query))


class GeocodeTests(SimpleTestCase):
    def test_city_needs_no_network(self):
        with patch.object(httpx, "get", side_effect=AssertionError("network used")):
            self.assertEqual(services.geocode("Tulsa, OK")["label"], "Tulsa, OK")

    def test_photon_answers_must_resemble_the_question(self):
        def photon(*features):
            body = {"features": [
                {"properties": {"countrycode": "US", **p}, "geometry": {"coordinates": [-96.8, 32.8]}}
                for p in features
            ]}
            request = httpx.Request("GET", services.PHOTON_URL)
            return patch.object(httpx, "get", return_value=httpx.Response(200, json=body, request=request))

        with photon({"name": "Bleu Sage Noshery", "city": "Anchorage", "state": "Alaska"}):
            self.assertIsNone(services.geocode("zzqxv nowhere 99"))
        with photon({"name": "6624 Cantata Court, Dalas, TX", "housenumber": "6624",
                     "street": "Cantata Court", "city": "Dallas", "state": "Texas"}):
            self.assertEqual(services.geocode("Dalas, TX")["label"], "Dallas, TX")
        with photon({"housenumber": "100", "street": "Main Street", "city": "Dallas", "state": "Texas"}):
            self.assertEqual(services.geocode("100 Main St, Dallas")["label"], "100 Main Street, Dallas, TX")

    @patch.object(services.time, "sleep")
    def test_outage_is_not_reported_as_not_found(self, _sleep):
        with patch.object(httpx, "get", side_effect=httpx.ConnectError("down")):
            with self.assertRaises(services.ServiceUnavailable):
                services.geocode("100 Main St, Dallas")
            self.assertEqual(services.geocode_suggest("Dal"), [])


def step(kind, modifier="", name="", ref=None, miles=1.0, **extra):
    maneuver = {"type": kind, "modifier": modifier, **extra.pop("maneuver", {})}
    return {"maneuver": maneuver, "name": name, "ref": ref,
            "distance": miles / services.MILES_PER_METER, **extra}


class DirectionsTests(SimpleTestCase):
    def test_folds_name_changes_and_keeps_mileage(self):
        steps = [
            step("depart", name="Main St", miles=0.5),
            step("on ramp", "slight right", miles=0.4),
            step("new name", "straight", ref="US 75", miles=45),
            step("new name", "straight", ref="US 69; US 75", miles=26.5),
            step("off ramp", "slight right", exits="4C", destinations="Downtown", miles=0.3),
            step("turn", "left", name="Houston Ave", miles=0.2),
            step("fork", "slight right", name="Houston Ave", miles=0.2),
            step("turn", "right", miles=0.02),
            step("arrive", miles=0),
        ]
        result = services.build_directions(steps)
        self.assertEqual([d["text"] for d in result], [
            "Start on Main St",
            "Take the ramp on the right onto US 75",
            "Take exit 4C on the right toward Downtown",
            "Turn left onto Houston Ave",
            "Keep right to stay on Houston Ave",
            "Arrive",
        ])
        self.assertEqual(result[1]["miles"], 71.9)

    def test_simplify_keeps_ends_and_corners(self):
        line = [[0, 0], [1, 0.00001], [2, 0], [2, 1], [2, 2]]
        self.assertEqual(services.simplify_line(line), [[0, 0], [2, 0], [2, 2]])
