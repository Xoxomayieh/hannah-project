/**
 * Daily log geometry and data. Pure and framework-free.
 *
 * Turns a TripPlan into one sheet per calendar day, laid out like the FMCSA
 * paper "Driver's Daily Log" (tasks/blank-paper-log.png). The screen and the
 * PDF render from the same numbers.
 *
 * The server has already split events at midnight, so a sheet reads clock times
 * straight from the ISO strings.
 */

import type { DutyEvent, DutyStatus, PerDay, TripPlan } from "@/lib/api";
import { KIND_LABEL } from "@/lib/eventVisuals";

// ---------------------------------------------------------------------------
// Grid geometry (SVG user units)
// ---------------------------------------------------------------------------

export const SHEET = { w: 1200, h: 800, margin: 40 } as const;

const HOUR_W = 40;
const ROW_H = 36;

export const GRID = {
  x: 136,
  y: 250,
  hourW: HOUR_W,
  rowH: ROW_H,
  width: HOUR_W * 24,
  right: 136 + HOUR_W * 24,
  bottom: 250 + ROW_H * 4,
  totalW: 64,
} as const;

/** Row order top to bottom, as on the paper log. */
export const ROWS: { status: DutyStatus; label: string; sub?: string; total: keyof DaySheet["totals"] }[] = [
  { status: "Off Duty", label: "1. Off Duty", total: "off" },
  { status: "Sleeper Berth", label: "2. Sleeper", sub: "Berth", total: "sleeper" },
  { status: "Driving", label: "3. Driving", total: "driving" },
  { status: "On Duty", label: "4. On Duty", sub: "(not driving)", total: "onDuty" },
];

export function xForMinute(minute: number): number {
  return GRID.x + (minute / 1440) * GRID.width;
}

export function yForStatus(status: DutyStatus): number {
  return GRID.y + (ROWS.findIndex((r) => r.status === status) + 0.5) * GRID.rowH;
}

function minuteOfDay(iso: string): number {
  return Number(iso.slice(11, 13)) * 60 + Number(iso.slice(14, 16));
}

// ---------------------------------------------------------------------------
// Day-sheet model
// ---------------------------------------------------------------------------

export type Remark = {
  minute: number;
  text: string;
  /** Where the label sits, nudged so neighbours don't overlap. */
  labelX: number;
};

export type DaySheet = {
  date: string; // "YYYY-MM-DD"
  dayIndex: number; // 1-based
  dutyPath: string;
  remarks: Remark[];
  totals: { off: number; sleeper: number; driving: number; onDuty: number; total: number };
  miles: number;
  from: string;
  to: string;
  recap: {
    onDutyToday: number;
    /** A: on the 70-hour clock at the end of today. */
    cycleUsed: number;
    /** B: 70 minus A. */
    availableTomorrow: number;
  };
};

type Span = { event: DutyEvent; start: number; end: number };

function dutyPath(spans: Span[]): string {
  return spans
    .map(({ event, start, end }, i) => {
      const y = yForStatus(event.status);
      return `${i === 0 ? "M" : "L"} ${xForMinute(start)} ${y} L ${xForMinute(end)} ${y}`;
    })
    .join(" ");
}

const LABEL_GAP = 17;

/** One remark per change of duty status: the place, then what happened. */
function buildRemarks(spans: Span[], isFirstDay: boolean): Remark[] {
  const remarks: Remark[] = [];
  let previous: DutyStatus | null = null;
  for (const { event, start } of spans) {
    // Consecutive on-duty tasks (pre-trip, then loading) are each worth a note
    // even though the line on the grid doesn't move.
    const changed = event.status !== previous || event.status === "On Duty";
    previous = event.status;
    // Midnight isn't a change of status unless something really starts then.
    const carriedOver = start === 0 && (!isFirstDay || event.kind === "off");
    if (!changed || carriedOver) continue;
    const what = event.kind === "off" ? "Off duty" : KIND_LABEL[event.kind];
    remarks.push({ minute: start, text: `${event.location} · ${what}`, labelX: xForMinute(start) });
  }

  // Push crowded labels right, then pull back any that ran off the grid.
  for (let i = 1; i < remarks.length; i++) {
    remarks[i].labelX = Math.max(remarks[i].labelX, remarks[i - 1].labelX + LABEL_GAP);
  }
  let limit = GRID.right - 4;
  for (let i = remarks.length - 1; i >= 0; i--) {
    remarks[i].labelX = Math.min(remarks[i].labelX, limit);
    limit = remarks[i].labelX - LABEL_GAP;
  }
  return remarks;
}

function buildSheet(day: PerDay, index: number, plan: TripPlan): DaySheet {
  const spans: Span[] = plan.events
    .filter((e) => e.start.slice(0, 10) === day.date)
    .map((event) => ({
      event,
      start: minuteOfDay(event.start),
      end: event.end.slice(0, 10) > day.date ? 1440 : minuteOfDay(event.end),
    }));
  const next = plan.events.find((e) => e.start.slice(0, 10) > day.date);

  return {
    date: day.date,
    dayIndex: index + 1,
    dutyPath: dutyPath(spans),
    remarks: buildRemarks(spans, index === 0),
    totals: {
      off: day.off_duty_hours,
      sleeper: day.sleeper_berth_hours,
      driving: day.driving_hours,
      onDuty: day.on_duty_hours,
      total: day.total_hours,
    },
    miles: day.total_miles,
    from: spans[0]?.event.location ?? "",
    // Where the truck is at midnight: the next day opens there.
    to: next?.location ?? spans[spans.length - 1]?.event.location ?? "",
    recap: {
      onDutyToday: day.driving_hours + day.on_duty_hours,
      cycleUsed: day.cycle_used_hours,
      availableTomorrow: Math.max(0, 70 - day.cycle_used_hours),
    },
  };
}

export function buildDaySheets(plan: TripPlan): DaySheet[] {
  return plan.per_day.map((day, i) => buildSheet(day, i, plan));
}

// ---------------------------------------------------------------------------
// Header details only the driver knows
// ---------------------------------------------------------------------------

export type LogDetails = {
  driver: string;
  coDriver: string;
  carrier: string;
  mainOffice: string;
  homeTerminal: string;
  vehicle: string;
  shippingDoc: string;
  shipper: string;
};

export const EMPTY_DETAILS: LogDetails = {
  driver: "",
  coDriver: "",
  carrier: "",
  mainOffice: "",
  homeTerminal: "",
  vehicle: "",
  shippingDoc: "",
  shipper: "",
};

export const DETAIL_FIELDS: { key: keyof LogDetails; label: string; placeholder: string }[] = [
  { key: "driver", label: "Driver name", placeholder: "Full legal name" },
  { key: "coDriver", label: "Co-driver", placeholder: "If you have one" },
  { key: "carrier", label: "Carrier", placeholder: "Motor carrier name" },
  { key: "mainOffice", label: "Main office", placeholder: "City, ST" },
  { key: "homeTerminal", label: "Home terminal", placeholder: "City, ST" },
  { key: "vehicle", label: "Truck / trailer no.", placeholder: "Unit numbers or plates" },
  { key: "shippingDoc", label: "Shipping document no.", placeholder: "BOL or manifest" },
  { key: "shipper", label: "Shipper and commodity", placeholder: "Who and what you're hauling" },
];

const STORAGE_KEY = "haulr.logDetails";

export function loadDetails(): LogDetails {
  try {
    return { ...EMPTY_DETAILS, ...JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") };
  } catch {
    return EMPTY_DETAILS;
  }
}

export function saveDetails(details: LogDetails): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(details));
  } catch {
    /* private browsing: details last for this visit only */
  }
}
