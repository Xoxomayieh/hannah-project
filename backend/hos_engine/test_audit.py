"""The auditor has to catch illegal timelines, not just approve legal ones."""

from datetime import datetime

import pytest

from hos_engine.audit import audit_timeline
from hos_engine.test_engine import make_day

START = datetime(2026, 1, 5, 6, 0)


def failed(*blocks, cycle_used=0.0):
    report = audit_timeline(make_day(START, *[(s, h, "") for s, h in blocks]), cycle_used)
    assert report.all_passed == all(c.passed for c in report.checks)
    return {c.rule.split("-")[0] for c in report.checks if not c.passed}


D, W, O, S = "Driving", "On Duty", "Off Duty", "Sleeper Berth"


@pytest.mark.parametrize("blocks, cycle, expected", [
    ([(D, 8), (O, 0.5), (D, 3)], 0, set()),
    ([(D, 8), (O, 0.5), (D, 3.25)], 0, {"11"}),
    ([(D, 8.25)], 0, {"30"}),
    # Any mix of off-duty and on-duty time counts if it is consecutive (p. 10)...
    ([(D, 5), (W, 0.25), (O, 0.25), (D, 5)], 0, set()),
    # ...but separate short stops don't add up.
    ([(D, 4), (O, 0.25), (D, 3), (O, 0.25), (D, 2)], 0, {"30"}),
    ([(W, 10), (D, 4)], 0, set()),
    ([(W, 10), (D, 4.25)], 0, {"14"}),
    # Breaks don't stop the 14-hour clock.
    ([(W, 8), (O, 3), (D, 3.25)], 0, {"14"}),
    # Working past 14 hours is fine without driving (p. 18).
    ([(D, 4), (W, 12)], 0, set()),
    # 10 consecutive hours resets the shift, in any off-duty/sleeper mix.
    ([(D, 8), (S, 6), (O, 4), (D, 8)], 0, set()),
    ([(D, 8), (S, 9.75), (D, 8)], 0, {"11", "14"}),
    ([(D, 2)], 68, set()),
    ([(D, 2.25)], 68, {"70"}),
    ([(W, 5)], 68, set()),
    ([(O, 34), (D, 5)], 70, set()),
    ([(O, 33.5), (D, 5)], 70, {"70"}),
])
def test_limits(blocks, cycle, expected):
    assert failed(*blocks, cycle_used=cycle) == expected


def test_reports_the_worst_moment_not_the_last():
    events = make_day(START, (D, 8, ""), (O, 0.5, ""), (D, 3, ""), (S, 10, ""), (D, 1, ""))
    drive = audit_timeline(events, 0).checks[0]
    assert drive.used_hours == 11.0
    assert drive.peak_at == events[2].end
