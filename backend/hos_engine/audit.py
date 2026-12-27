"""
Independent hours-of-service audit.

The planner in `engine.py` decides when to stop. This module does not trust it:
it replays a finished duty timeline from scratch and measures how close the
driver came to each limit *at the worst moment of the trip*. It shares no state
or helper code with the planner, so a scheduling bug shows up here as a failed
check instead of being repeated.

Each limit restricts driving, not work. A driver may stay on duty past the 14th
hour or the 70th hour as long as they don't drive (FMCSA guide pp. 10 and 18),
so those two clocks are only read while the wheels are turning.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime, tzinfo
from typing import List, Optional, Sequence

DRIVE_LIMIT = 11.0
WINDOW_LIMIT = 14.0
BREAK_LIMIT = 8.0
CYCLE_LIMIT = 70.0

BREAK_HOURS = 0.5
DAILY_RESET_HOURS = 10.0
RESTART_HOURS = 34.0

_EPS = 1e-6


@dataclass
class ComplianceLimitCheck:
    """How one limit held up over the whole trip."""
    rule: str
    cfr_section: str
    limit_hours: float
    used_hours: float        # highest value reached while driving
    remaining_hours: float   # margin at that worst moment
    passed: bool
    note: str = ""
    peak_at: Optional[datetime] = None


@dataclass
class ComplianceReport:
    checks: List[ComplianceLimitCheck] = field(default_factory=list)
    has_34hr_restart: bool = False
    all_passed: bool = True


class _Peak:
    def __init__(self) -> None:
        self.hours = 0.0
        self.at: Optional[datetime] = None

    def see(self, hours: float, at: datetime) -> None:
        if hours > self.hours + _EPS:
            self.hours, self.at = hours, at


def audit_timeline(events: Sequence, cycle_used: float,
                   tz: Optional[tzinfo] = None) -> ComplianceReport:
    """
    Replay `events` (objects with .status, .start, .end) in time order.

    Assumes the driver begins the trip rested (10+ hours off) with `cycle_used`
    hours already on the 70-hour clock. With `tz`, time off is measured in real
    elapsed hours, so a night that loses an hour to daylight saving counts short.
    """
    drive = since_break = 0.0
    cycle = float(cycle_used)
    window_start: Optional[datetime] = None
    not_driving = resting = 0.0   # lengths of the current unbroken runs
    restarted = False
    peaks = {k: _Peak() for k in ("drive", "window", "break", "cycle")}

    for ev in sorted(events, key=lambda e: e.start):
        hours = (ev.end - ev.start).total_seconds() / 3600.0
        if hours <= 0:
            continue
        working = ev.status in ("Driving", "On Duty")
        if tz is not None and not working:
            start, end = ev.start.replace(tzinfo=tz), ev.end.replace(tzinfo=tz)
            hours = min(hours, end.timestamp() / 3600 - start.timestamp() / 3600)

        if working:
            resting = 0.0
            cycle += hours
            if window_start is None:
                window_start = ev.start
        else:
            resting += hours
            if resting >= DAILY_RESET_HOURS - _EPS:
                drive = since_break = 0.0
                window_start = None
            if resting >= RESTART_HOURS - _EPS:
                restarted = restarted or cycle > 0
                cycle = 0.0

        if ev.status == "Driving":
            not_driving = 0.0
            drive += hours
            since_break += hours
            peaks["drive"].see(drive, ev.end)
            peaks["break"].see(since_break, ev.end)
            peaks["cycle"].see(cycle, ev.end)
            peaks["window"].see(
                (ev.end - window_start).total_seconds() / 3600.0, ev.end
            )
        else:
            not_driving += hours
            if not_driving >= BREAK_HOURS - _EPS:
                since_break = 0.0

    def check(key: str, rule: str, cfr: str, limit: float, what: str) -> ComplianceLimitCheck:
        peak = peaks[key]
        passed = peak.hours <= limit + _EPS
        margin = limit - peak.hours
        note = (
            f"Peaked at {peak.hours:.2f} of {limit:g} h {what}"
            if passed
            else f"Exceeded by {-margin:.2f} h {what}"
        )
        return ComplianceLimitCheck(
            rule=rule, cfr_section=cfr, limit_hours=limit,
            used_hours=round(peak.hours, 2),
            remaining_hours=round(max(0.0, margin), 2),
            passed=passed, note=note, peak_at=peak.at,
        )

    checks = [
        check("drive", "11-Hour Driving Limit", "§395.3(a)(3)(i)", DRIVE_LIMIT,
              "driving in one shift"),
        check("window", "14-Hour Driving Window", "§395.3(a)(2)", WINDOW_LIMIT,
              "into a shift while driving"),
        check("break", "30-Minute Break Requirement", "§395.3(a)(3)(ii)", BREAK_LIMIT,
              "driving without a 30-minute break"),
        check("cycle", "70-Hour/8-Day Cycle Limit", "§395.3(b)(2)", CYCLE_LIMIT,
              "on the cycle while driving"),
    ]
    return ComplianceReport(
        checks=checks,
        has_34hr_restart=restarted,
        all_passed=all(c.passed for c in checks),
    )
