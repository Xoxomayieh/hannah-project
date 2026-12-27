"""Plan a trip end to end: geocode, route, schedule, audit, save."""

import logging
from datetime import datetime, timedelta
from typing import Optional, Union
from zoneinfo import ZoneInfo

from django.db import DatabaseError

from core.services import (
    NoRoute, ServiceUnavailable, geocode, get_route, reverse_geocode,
    simplify_line, timezone_at,
)
from hos_engine.engine import HOSEngine, RouteLeg, TripPlan

from .models import Trip, new_public_id

logger = logging.getLogger(__name__)

__all__ = ["PlanningError", "ServiceUnavailable", "run_trip_planning"]

Location = Union[str, dict]  # free text, or {"label", "lat", "lng"} from autocomplete


class PlanningError(ValueError):
    """The request can't be planned as given. The message is safe to show."""

    def __init__(self, message: str, field: Optional[str] = None):
        super().__init__(message)
        self.field = field


def run_trip_planning(
    current: Location,
    pickup: Location,
    dropoff: Location,
    cycle_used: float,
    start_time: Optional[datetime] = None,
) -> dict:
    """
    Returns the plan as a JSON-ready dict.

    Every timestamp in it is naive wall-clock time at the starting point, which
    stands in for the driver's home terminal; `timezone` names the zone.
    Raises PlanningError or ServiceUnavailable.
    """
    if not 0 <= cycle_used <= 70:
        raise PlanningError("Cycle hours must be between 0 and 70.", "cycle_used_hrs")

    stops = [
        _resolve(current, "current_location"),
        _resolve(pickup, "pickup_location"),
        _resolve(dropoff, "dropoff_location"),
    ]
    try:
        legs = get_route([(s["lat"], s["lng"]) for s in stops])
    except NoRoute:
        raise PlanningError("There's no drivable route between those locations.") from None

    tz_name = timezone_at(stops[0]["lat"], stops[0]["lng"])
    start = _local_start(start_time, tz_name)

    engine = HOSEngine(start, cycle_used, geocoder=reverse_geocode,
                       tz=ZoneInfo(tz_name))
    engine.set_position(stops[0]["lat"], stops[0]["lng"], stops[0]["label"])
    for i, leg in enumerate(legs):
        origin, destination = stops[i], stops[i + 1]
        engine.process_leg(
            RouteLeg(
                distance_miles=leg["distance_miles"],
                duration_hours=leg["duration_hours"],
                start_location=origin["label"], end_location=destination["label"],
                start_lat=origin["lat"], start_lng=origin["lng"],
                end_lat=destination["lat"], end_lng=destination["lng"],
                geometry=leg["geometry"],
            ),
            is_pickup=i == 0,
            is_dropoff=i == len(legs) - 1,
        )
    plan = engine.generate_plan()
    if not plan.compliance.all_passed:
        # The auditor disagrees with the scheduler. The UI shows the failed
        # check; this makes sure we hear about it too.
        logger.error("Planned trip failed its own HOS audit: %s", [
            c.note for c in plan.compliance.checks if not c.passed])

    result = _serialize(plan, legs, stops, cycle_used, tz_name)
    result["trip_id"] = _save(result, stops, cycle_used)
    return result


def _resolve(location: Location, field: str) -> dict:
    if isinstance(location, dict):
        return location
    text = (location or "").strip()
    if not text:
        raise PlanningError("Enter a location.", field)
    found = geocode(text)
    if not found:
        raise PlanningError(f"Couldn't find “{text}”. Try “City, ST”.", field)
    return found


def _local_start(start_time: Optional[datetime], tz_name: str) -> datetime:
    """Naive local departure; defaults to the next quarter hour from now."""
    if start_time is not None:
        if start_time.tzinfo is not None:
            start_time = start_time.astimezone(ZoneInfo(tz_name))
        return start_time.replace(tzinfo=None, second=0, microsecond=0)
    now = datetime.now(ZoneInfo(tz_name)).replace(tzinfo=None, second=0, microsecond=0)
    return now + timedelta(minutes=-now.minute % 15)


def _event(e) -> dict:
    return {
        "kind": e.kind,
        "status": e.status,
        "start": e.start.isoformat(),
        "end": e.end.isoformat(),
        "duration_hours": e.duration_hours,
        "location": e.location,
        "note": e.note,
        "lat": round(e.lat, 5),
        "lng": round(e.lng, 5),
        "miles_start": e.miles_start,
        "miles_end": e.miles_end,
    }


def _serialize(plan: TripPlan, legs: list, stops: list, cycle_used: float, tz_name: str) -> dict:
    dropoff = next(e for e in plan.stops if e.kind == "dropoff")
    return {
        "trip_id": None,
        "timezone": tz_name,
        "inputs": {
            "current_location": stops[0]["label"],
            "pickup_location": stops[1]["label"],
            "dropoff_location": stops[2]["label"],
            "cycle_used_hrs": cycle_used,
        },
        "route_geometry": [
            {
                "type": "LineString",
                "coordinates": [
                    [round(lng, 5), round(lat, 5)]
                    for lng, lat in simplify_line(leg["geometry"]["coordinates"])
                ],
            }
            for leg in legs
        ],
        "legs": [
            {
                "from": stops[i]["label"],
                "to": stops[i + 1]["label"],
                "distance_miles": round(leg["distance_miles"], 1),
                "duration_hours": round(leg["duration_hours"], 2),
                "directions": leg["directions"],
            }
            for i, leg in enumerate(legs)
        ],
        "events": [_event(e) for e in plan.events],
        "stops": [_event(e) for e in plan.stops],
        "per_day": [
            {
                "date": d.date,
                "off_duty_hours": round(d.off_duty_hours, 2),
                "sleeper_berth_hours": round(d.sleeper_berth_hours, 2),
                "driving_hours": round(d.driving_hours, 2),
                "on_duty_hours": round(d.on_duty_hours, 2),
                "total_hours": round(d.total_hours, 2),
                "total_miles": round(d.total_miles, 1),
                "cycle_used_hours": d.cycle_used_hours,
            }
            for d in plan.per_day
        ],
        "compliance": {
            "all_passed": plan.compliance.all_passed,
            "has_34hr_restart": plan.compliance.has_34hr_restart,
            "clocks_go_back": _clocks_go_back(plan, tz_name),
            "checks": [
                {
                    "rule": c.rule,
                    "cfr_section": c.cfr_section,
                    "limit_hours": c.limit_hours,
                    "used_hours": c.used_hours,
                    "remaining_hours": c.remaining_hours,
                    "passed": c.passed,
                    "note": c.note,
                    "peak_at": c.peak_at.isoformat() if c.peak_at else None,
                }
                for c in plan.compliance.checks
            ],
        },
        "totals": {
            "driving_hours": plan.total_driving_hours,
            "on_duty_hours": plan.total_on_duty_hours,
            "distance_miles": plan.total_distance_miles,
            "days": plan.total_days,
            "departure": plan.start.isoformat(),
            "arrival": dropoff.start.isoformat(),
            "finish": plan.end.isoformat(),
        },
    }


def _clocks_go_back(plan: TripPlan, tz_name: str) -> bool:
    """A 24-hour log can't show the repeated autumn hour, so the UI warns about it."""
    tz = ZoneInfo(tz_name)
    return any(
        e.end.replace(tzinfo=tz).utcoffset() < e.start.replace(tzinfo=tz).utcoffset()
        for e in plan.events
    )


def _save(result: dict, stops: list, cycle_used: float) -> Optional[str]:
    """Save for sharing and for Rig. A database outage must not cost the driver the plan."""
    public_id = new_public_id()
    try:
        Trip.objects.create(
            public_id=public_id,
            current_location=stops[0]["label"][:255],
            pickup_location=stops[1]["label"][:255],
            dropoff_location=stops[2]["label"][:255],
            cycle_used_hrs=cycle_used,
            plan={**result, "trip_id": public_id},
        )
    except DatabaseError:
        logger.exception("Could not save trip; returning it unsaved")
        return None
    return public_id
