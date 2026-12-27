import { describe, expect, it } from "vitest";
import { tripSegments, type TripPlan } from "@/lib/api";
import { buildDaySheets, GRID, xForMinute, yForStatus } from "@/features/logs/logSheet";
import { formatDateTime, formatDuration, hoursBetween, timezoneName } from "@/lib/time";
import fixture from "./plan.json";

// A real engine response: LA to Phoenix to Dallas with 48 cycle hours used.
const plan = fixture as unknown as TripPlan;
const sheets = buildDaySheets(plan);

describe("wall-clock time", () => {
  it("ignores the viewer's time zone", () => {
    expect(formatDateTime("2026-01-05T06:30:00")).toBe("Mon, Jan 5, 6:30 AM");
    // 2 AM doesn't exist in New York on this date; a trip still spans 2 hours.
    expect(hoursBetween("2026-03-08T01:00:00", "2026-03-08T03:00:00")).toBe(2);
  });

  it("formats durations and zones", () => {
    expect([0.5, 1, 10.75].map(formatDuration)).toEqual(["30 min", "1h", "10h 45m"]);
    expect(timezoneName("America/Los_Angeles")).toBe("Pacific Time");
  });
});

describe("log sheets", () => {
  it("draws one balanced sheet per day", () => {
    expect(sheets.map((s) => s.date)).toEqual(plan.per_day.map((d) => d.date));
    for (const s of sheets) {
      const { off, sleeper, driving, onDuty, total } = s.totals;
      expect(total).toBe(24);
      expect(off + sleeper + driving + onDuty).toBeCloseTo(24, 1);
    }
  });

  it("draws the duty line across the full 24 hours without gaps", () => {
    for (const s of sheets) {
      const points = [...s.dutyPath.matchAll(/[ML] ([\d.]+) ([\d.]+)/g)].map((m) => [+m[1], +m[2]]);
      expect(points[0][0]).toBe(GRID.x);
      expect(points[points.length - 1][0]).toBe(GRID.right);
      points.slice(1).forEach(([x], i) => expect(x).toBeGreaterThanOrEqual(points[i][0]));
    }
  });

  it("puts the first pre-trip on the on-duty line at departure", () => {
    expect(sheets[0].dutyPath).toContain(`L ${xForMinute(390)} ${yForStatus("On Duty")}`);
  });

  it("keeps remark labels apart and on the page", () => {
    for (const { remarks } of sheets) {
      remarks.forEach((r, i) => {
        expect(r.labelX).toBeGreaterThanOrEqual(GRID.x - 1);
        expect(r.labelX).toBeLessThanOrEqual(GRID.right);
        if (i) expect(r.labelX - remarks[i - 1].labelX).toBeGreaterThanOrEqual(16.9);
      });
    }
    expect(sheets[0].remarks[0].text).toBe("Los Angeles, CA · Pre-trip inspection");
  });

  it("starts each day where the last one ended", () => {
    sheets.slice(1).forEach((s, i) => expect(s.from).toBe(sheets[i].to));
  });

  it("clears the recap after a 34-hour restart", () => {
    expect(plan.compliance.has_34hr_restart).toBe(true);
    const cycle = sheets.map((s) => s.recap.cycleUsed);
    expect(Math.min(...cycle.slice(1))).toBeLessThan(cycle[0]);
    sheets.forEach((s) => expect(s.recap.availableTomorrow).toBeCloseTo(Math.max(0, 70 - s.recap.cycleUsed)));
  });
});

describe("timeline", () => {
  it("rejoins events cut at midnight and drops filler", () => {
    const segments = tripSegments(plan);
    expect(segments.some((s) => s.kind === "off")).toBe(false);
    expect(segments.filter((s) => s.kind !== "driving").map((s) => [s.kind, s.duration_hours])).toEqual(
      plan.stops.map((s) => [s.kind, s.duration_hours])
    );
  });
});
