"""
HOS (Hours of Service) trip planning engine, FMCSA Part 395.

Pure Python, no Django imports. Reverse geocoding is injected as a callable.

Rules modeled (property-carrying driver, 70 h / 8 days, no adverse conditions):
  - 11 hours of driving per shift
  - no driving after the 14th hour since coming on duty
  - 30 consecutive minutes off the wheel after 8 cumulative hours of driving;
    on-duty stops (loading, fueling) count (FMCSA guide p. 10)
  - no driving once 70 on-duty hours are used in the cycle
  - 10 consecutive hours off resets the shift; 34 resets the cycle

Trip assumptions:
  - the driver starts rested, with `current_cycle_used` hours on the cycle
  - none of those prior hours roll off mid-trip. Which day they were worked is
    unknown, so the plan takes the conservative reading.
  - fuel at least every 1,000 miles; 1 hour each for pickup and dropoff
  - 30-minute pre-trip inspection at the start of every shift

All clocks are whole minutes, which is also ELD resolution. That keeps every
day's total at exactly 24 hours and leaves no float tolerances to tune.
"""

from __future__ import annotations

import math
from bisect import bisect_left
from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta, tzinfo
from typing import Callable, Dict, List, Optional, Tuple

from .audit import ComplianceLimitCheck, ComplianceReport, audit_timeline

__all__ = [
    "HOSEngine", "RouteLeg", "DutyEvent", "DaySummary", "TripPlan",
    "ComplianceLimitCheck", "ComplianceReport", "build_plan",
    "interpolate_along_polyline",
]

OFF = "Off Duty"
SLEEPER = "Sleeper Berth"
DRIVING = "Driving"
ON_DUTY = "On Duty"


# ---------------------------------------------------------------------------
# Data classes
# ---------------------------------------------------------------------------

@dataclass
class RouteLeg:
    """A single leg of a route (current→pickup or pickup→dropoff)."""
    distance_miles: float
    duration_hours: float
    start_location: str
    end_location: str
    start_lat: float = 0.0
    start_lng: float = 0.0
    end_lat: float = 0.0
    end_lng: float = 0.0
    geometry: Optional[dict] = None  # GeoJSON LineString, [lng, lat] pairs


@dataclass
class DutyEvent:
    """One duty-status record. Position and location are where it *begins*."""
    status: str
    start: datetime
    end: datetime
    duration_hours: float
    location: str
    lat: float
    lng: float
    note: str
    miles_start: float = 0.0
    miles_end: float = 0.0
    kind: str = ""  # pretrip, driving, pickup, dropoff, fuel, break, rest, restart, off


@dataclass
class DaySummary:
    """Per-calendar-day rollup. The four duty totals always sum to 24."""
    date: str
    off_duty_hours: float = 0.0
    sleeper_berth_hours: float = 0.0
    driving_hours: float = 0.0
    on_duty_hours: float = 0.0
    total_miles: float = 0.0
    cycle_used_hours: float = 0.0  # on the 70-hour clock at the end of the day
    events: List[DutyEvent] = field(default_factory=list)

    @property
    def total_hours(self) -> float:
        return round(self.off_duty_hours + self.sleeper_berth_hours +
                     self.driving_hours + self.on_duty_hours, 4)


@dataclass
class TripPlan:
    events: List[DutyEvent] = field(default_factory=list)  # midnight-split, padded to full days
    stops: List[DutyEvent] = field(default_factory=list)   # every non-driving event, unsplit
    per_day: List[DaySummary] = field(default_factory=list)
    compliance: Optional[ComplianceReport] = None
    total_driving_hours: float = 0.0
    total_on_duty_hours: float = 0.0
    total_distance_miles: float = 0.0
    total_days: int = 0
    start: Optional[datetime] = None
    end: Optional[datetime] = None


# ---------------------------------------------------------------------------
# Geometry
# ---------------------------------------------------------------------------

def _haversine_miles(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Great-circle distance in miles between two points."""
    dlat = math.radians(lat2 - lat1)
    dlng = math.radians(lng2 - lng1)
    a = (math.sin(dlat / 2) ** 2 +
         math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) *
         math.sin(dlng / 2) ** 2)
    return 3958.8 * 2 * math.atan2(math.sqrt(a), math.sqrt(1 - a))


class Track:
    """A polyline that can be sampled by fraction of its length."""

    def __init__(self, geometry: Optional[dict]):
        self.coords = (geometry or {}).get("coordinates") or []
        self.cumulative = [0.0] if self.coords else []
        for (lng1, lat1, *_), (lng2, lat2, *_) in zip(self.coords, self.coords[1:]):
            self.cumulative.append(
                self.cumulative[-1] + _haversine_miles(lat1, lng1, lat2, lng2)
            )

    def __bool__(self) -> bool:
        return bool(self.coords)

    def at(self, fraction: float) -> Tuple[float, float]:
        """(lat, lng) at `fraction` (0..1) of the way along."""
        total = self.cumulative[-1]
        target = max(0.0, min(1.0, fraction)) * total
        i = bisect_left(self.cumulative, target)
        if i == 0 or total == 0:
            return self.coords[0][1], self.coords[0][0]
        i = min(i, len(self.coords) - 1)
        before, after = self.cumulative[i - 1], self.cumulative[i]
        t = (target - before) / (after - before) if after > before else 0.0
        (lng1, lat1, *_), (lng2, lat2, *_) = self.coords[i - 1], self.coords[i]
        return lat1 + t * (lat2 - lat1), lng1 + t * (lng2 - lng1)


def interpolate_along_polyline(
    geometry: Optional[dict],
    fraction: float,
    fallback_lat: float = 0.0,
    fallback_lng: float = 0.0,
) -> Tuple[float, float]:
    """One-off sample of a GeoJSON LineString; fallback when there is no geometry."""
    track = Track(geometry)
    return track.at(fraction) if track else (fallback_lat, fallback_lng)


# ---------------------------------------------------------------------------
# Engine
# ---------------------------------------------------------------------------

def _coords_label(lat: float, lng: float) -> str:
    return f"{lat:.4f}, {lng:.4f}"


class HOSEngine:
    """
    Usage:
        engine = HOSEngine(start_time, cycle_used, geocoder=reverse_geocode)
        engine.process_leg(to_pickup, is_pickup=True, is_dropoff=False)
        engine.process_leg(to_dropoff, is_pickup=False, is_dropoff=True)
        plan = engine.generate_plan()

    `start_time` is wall-clock time at the driver's home terminal; the log uses
    that clock throughout, even across time zones (FMCSA guide p. 16). Pass its
    zone as `tz` so time off is stretched when the clocks spring forward.
    """

    # Everything below is in minutes unless the name says otherwise.
    DRIVE_LIMIT = 11 * 60
    WINDOW_LIMIT = 14 * 60
    BREAK_LIMIT = 8 * 60
    CYCLE_LIMIT = 70 * 60

    BREAK = 30
    REST = 10 * 60
    RESTART = 34 * 60
    PRETRIP = 30
    FUEL_STOP = 30
    PICKUP = 60
    DROPOFF = 60

    FUEL_INTERVAL_MILES = 1000.0
    # With less driving than this left on the cycle, a stopped truck stays put
    # and takes the 34-hour restart now, not a few miles down the road.
    MIN_USEFUL_DRIVE = 2 * 60

    def __init__(
        self,
        start_time: datetime,
        current_cycle_used: float,
        geocoder: Optional[Callable[[float, float], str]] = None,
        tz: Optional[tzinfo] = None,
    ):
        self.tz = tz
        self.now = start_time.replace(second=0, microsecond=0)
        self.initial_cycle_hours = float(current_cycle_used)
        self._geocoder = geocoder or _coords_label

        # Clocks. The cycle rounds up so a fractional input is never understated.
        self.shift_drive = 0
        self.shift_elapsed = 0
        self.since_break = 0
        self.cycle = math.ceil(round(current_cycle_used * 60, 6))
        self._off_run = 0           # current unbroken off-duty/sleeper run
        self._not_driving_run = 0   # current unbroken run away from the wheel
        self._pretrip_done = False

        self.miles_since_fuel = 0.0
        self.odometer = 0.0

        self.lat = 0.0
        self.lng = 0.0
        self.location = "Origin"

        self._events: List[DutyEvent] = []

    def set_position(self, lat: float, lng: float, location: str = "") -> None:
        self.lat, self.lng = lat, lng
        if location:
            self.location = location

    # -- recording ----------------------------------------------------------

    def _describe(self, lat: float, lng: float) -> str:
        try:
            return self._geocoder(lat, lng)
        except Exception:
            return _coords_label(lat, lng)

    def _record(self, status: str, minutes: int, note: str, kind: str,
                miles: float = 0.0) -> None:
        """Append an event at the current position and advance every clock."""
        if status in (OFF, SLEEPER):
            minutes += self._skipped_minutes(minutes)
        end = self.now + timedelta(minutes=minutes)
        self._events.append(DutyEvent(
            status=status, start=self.now, end=end,
            duration_hours=round(minutes / 60, 4),
            location=self.location, lat=self.lat, lng=self.lng,
            note=note, kind=kind,
            miles_start=round(self.odometer, 2),
            miles_end=round(self.odometer + miles, 2),
        ))
        self.now = end
        self.odometer += miles
        self.shift_elapsed += minutes

        if status in (DRIVING, ON_DUTY):
            self.cycle += minutes
            self._off_run = 0
        else:
            self._off_run += minutes

        if status == DRIVING:
            self.shift_drive += minutes
            self.since_break += minutes
            self.miles_since_fuel += miles
            self._not_driving_run = 0
        else:
            self._not_driving_run += minutes
            if self._not_driving_run >= self.BREAK:
                self.since_break = 0

        if self._off_run >= self.REST:
            self.shift_drive = self.shift_elapsed = self.since_break = 0
            self._pretrip_done = False
        if self._off_run >= self.RESTART:
            self.cycle = 0

    def _skipped_minutes(self, minutes: int) -> int:
        """Wall-clock minutes that daylight saving removes from this stretch."""
        if self.tz is None:
            return 0
        before = self.now.replace(tzinfo=self.tz).utcoffset()
        after = (self.now + timedelta(minutes=minutes)).replace(tzinfo=self.tz).utcoffset()
        return max(0, int((after - before).total_seconds() // 60))

    # -- stops --------------------------------------------------------------

    def _pretrip(self) -> None:
        self._record(ON_DUTY, self.PRETRIP, "Pre-trip inspection", "pretrip")
        self._pretrip_done = True

    def _restart(self) -> None:
        self._record(OFF, self.RESTART, "34-hour restart (70h cycle reset)", "restart")

    def _end_shift(self, drive_minutes_left: int) -> None:
        """10-hour rest, or the 34-hour restart if the cycle is nearly spent anyway."""
        cycle_after_pretrip = self.CYCLE_LIMIT - self.cycle - self.PRETRIP
        if cycle_after_pretrip < min(drive_minutes_left, self.MIN_USEFUL_DRIVE):
            self._restart()
        else:
            self._record(SLEEPER, self.REST, "10-hour rest (daily reset)", "rest")

    def _fuel(self) -> None:
        self._record(ON_DUTY, self.FUEL_STOP, "Fuel stop", "fuel")
        self.miles_since_fuel = 0.0

    # -- driving ------------------------------------------------------------

    def process_leg(self, leg: RouteLeg, is_pickup: bool, is_dropoff: bool) -> None:
        """Drive one leg, stopping as the rules demand, then load or unload."""
        if leg.start_lat or leg.start_lng:
            self.lat, self.lng = leg.start_lat, leg.start_lng
        self.location = leg.start_location or self.location

        self._drive(leg)

        if leg.end_lat or leg.end_lng:
            self.lat, self.lng = leg.end_lat, leg.end_lng
        self.location = leg.end_location or self.location

        if is_pickup or is_dropoff:
            if not self._pretrip_done:
                self._pretrip()
        if is_pickup:
            self._record(ON_DUTY, self.PICKUP, f"Pickup at {leg.end_location}", "pickup")
        if is_dropoff:
            self._record(ON_DUTY, self.DROPOFF, f"Dropoff at {leg.end_location}", "dropoff")

    def _drive(self, leg: RouteLeg) -> None:
        remaining = leg.distance_miles
        if remaining <= 0.01:
            return
        minutes = leg.duration_hours * 60 if leg.duration_hours > 0 else remaining / 55 * 60
        miles_per_minute = remaining / minutes
        track = Track(leg.geometry)

        while remaining > 0.01:
            to_finish = math.ceil(round(remaining / miles_per_minute, 6))

            cycle_left = self.CYCLE_LIMIT - self.cycle
            usable = cycle_left - (0 if self._pretrip_done else self.PRETRIP)
            stopped = not self._events or self._events[-1].status != DRIVING
            if usable <= 0 or (stopped and usable < min(to_finish, self.MIN_USEFUL_DRIVE)):
                self._restart()
                continue
            if not self._pretrip_done:
                self._pretrip()
                continue
            shift_left = min(self.DRIVE_LIMIT - self.shift_drive,
                             self.WINDOW_LIMIT - self.shift_elapsed)
            if shift_left <= 0:
                self._end_shift(to_finish)
                continue
            fuel_left = math.floor(round(
                (self.FUEL_INTERVAL_MILES - self.miles_since_fuel) / miles_per_minute, 6))
            if fuel_left <= 0:
                self._fuel()
                continue
            break_left = self.BREAK_LIMIT - self.since_break
            if break_left <= 0:
                self._record(OFF, self.BREAK, "30-minute break", "break")
                continue

            # Splitting at midnight here means each log day starts at the
            # truck's real position rather than where the segment began.
            next_day = (self.now + timedelta(days=1)).replace(hour=0, minute=0)
            to_midnight = int((next_day - self.now).total_seconds() // 60)

            stint = min(to_finish, shift_left, cycle_left, fuel_left, break_left, to_midnight)
            miles = remaining if stint == to_finish else stint * miles_per_minute
            self._record(DRIVING, stint, "Driving", "driving", miles)
            remaining -= miles

            if track and remaining > 0.01:
                self.lat, self.lng = track.at(1 - remaining / leg.distance_miles)
                self.location = self._describe(self.lat, self.lng)

    def generate_plan(self) -> TripPlan:
        return build_plan(self._events, self.initial_cycle_hours, self.tz)


# ---------------------------------------------------------------------------
# Rollup
# ---------------------------------------------------------------------------

def build_plan(events: List[DutyEvent], cycle_used: float = 0.0,
               tz: Optional[tzinfo] = None) -> TripPlan:
    """Turn a contiguous list of duty events into log days, totals and an audit."""
    if not events:
        return TripPlan(compliance=audit_timeline([], cycle_used))

    full_days = _split_at_midnight(_pad_to_full_days(events))
    per_day = _summarize_days(full_days, cycle_used, events[0].start)
    driving = sum(e.duration_hours for e in events if e.status == DRIVING)
    on_duty = sum(e.duration_hours for e in events if e.status == ON_DUTY)

    return TripPlan(
        events=full_days,
        stops=[e for e in events if e.status != DRIVING],
        per_day=per_day,
        compliance=audit_timeline(events, cycle_used, tz),
        total_driving_hours=round(driving, 2),
        total_on_duty_hours=round(driving + on_duty, 2),
        total_distance_miles=round(events[-1].miles_end, 2),
        total_days=len(per_day),
        start=events[0].start,
        end=events[-1].end,
    )


def _midnight(moment: datetime) -> datetime:
    return moment.replace(hour=0, minute=0, second=0, microsecond=0)


def _pad_to_full_days(events: List[DutyEvent]) -> List[DutyEvent]:
    """Off-duty filler before and after the trip so every log sheet covers 24 hours."""
    first, last = events[0], events[-1]
    padded = list(events)

    day_start = _midnight(first.start)
    if first.start > day_start:
        padded.insert(0, replace(
            first, status=OFF, start=day_start, end=first.start, kind="off",
            note="Off Duty (prior to trip start)", miles_end=first.miles_start,
        ))
    if last.end > _midnight(last.end):
        padded.append(replace(
            last, status=OFF, start=last.end, end=_midnight(last.end) + timedelta(days=1),
            kind="off", note="Off Duty (remainder of day)", miles_start=last.miles_end,
        ))
    return padded


def _split_at_midnight(events: List[DutyEvent]) -> List[DutyEvent]:
    """Cut events at midnight so each belongs to one calendar day."""
    result: List[DutyEvent] = []
    for ev in events:
        span = (ev.end - ev.start).total_seconds()
        miles_per_second = (ev.miles_end - ev.miles_start) / span if span else 0.0
        start = ev.start
        while start < ev.end:
            end = min(ev.end, _midnight(start) + timedelta(days=1))

            def odometer(moment: datetime) -> float:
                elapsed = (moment - ev.start).total_seconds()
                return round(ev.miles_start + miles_per_second * elapsed, 2)

            result.append(replace(
                ev, start=start, end=end,
                duration_hours=round((end - start).total_seconds() / 3600, 4),
                miles_start=odometer(start), miles_end=odometer(end),
            ))
            start = end
    return result


_DAY_FIELD = {
    OFF: "off_duty_hours",
    SLEEPER: "sleeper_berth_hours",
    DRIVING: "driving_hours",
    ON_DUTY: "on_duty_hours",
}


def _summarize_days(events: List[DutyEvent], cycle_used: float,
                    trip_start: datetime) -> List[DaySummary]:
    days: Dict[str, DaySummary] = {}
    cycle, off_run = float(cycle_used), 0.0

    for ev in events:
        key = ev.start.date().isoformat()
        day = days.setdefault(key, DaySummary(date=key))
        day.events.append(ev)
        hours = (ev.end - ev.start).total_seconds() / 3600
        name = _DAY_FIELD[ev.status]
        setattr(day, name, getattr(day, name) + hours)
        day.total_miles += ev.miles_end - ev.miles_start

        if ev.status in (DRIVING, ON_DUTY):
            cycle += hours
            off_run = 0.0
        else:
            # Filler before departure isn't known rest, so it earns no restart.
            off_run += 0.0 if ev.end <= trip_start else hours
            if off_run >= HOSEngine.RESTART / 60:
                cycle = 0.0
        day.cycle_used_hours = round(cycle, 2)

    for day in days.values():
        for name in _DAY_FIELD.values():
            setattr(day, name, round(getattr(day, name), 4))
        day.total_miles = round(day.total_miles, 2)
    return list(days.values())
