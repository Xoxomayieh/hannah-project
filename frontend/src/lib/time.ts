/**
 * Trip times are wall-clock times at the driver's home terminal, sent without
 * an offset ("2026-01-05T08:00:00"). They must never shift to the viewer's time
 * zone, so they are parsed as if UTC and formatted as UTC.
 */
export function wallTime(iso: string): Date {
  return new Date(`${iso.slice(0, 19)}Z`);
}

export function hoursBetween(startIso: string, endIso: string): number {
  return (wallTime(endIso).getTime() - wallTime(startIso).getTime()) / 3_600_000;
}

const dateClock = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
});

/** "Tue, Jan 13, 4:57 PM". Trips can pass a week, where a weekday is ambiguous. */
export function formatDateTime(iso: string): string {
  return dateClock.format(wallTime(iso));
}

const timeOnly = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
});

/** "4:57 PM", for rows already under a date heading. */
export function formatTime(iso: string): string {
  return timeOnly.format(wallTime(iso));
}

const day = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

/** "Tue, Dec 22" from an ISO date or datetime. */
export function formatDay(iso: string): string {
  return day.format(wallTime(`${iso.slice(0, 10)}T00:00:00`));
}

/** "1h 30m", "45 min", "10h" */
export function formatDuration(hours: number): string {
  const total = Math.round(hours * 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

/** "Central Time" for "America/Chicago". */
export function timezoneName(timezone: string): string {
  try {
    const part = new Intl.DateTimeFormat("en-US", { timeZone: timezone, timeZoneName: "longGeneric" })
      .formatToParts(new Date())
      .find((p) => p.type === "timeZoneName");
    return part?.value ?? timezone;
  } catch {
    return timezone;
  }
}
