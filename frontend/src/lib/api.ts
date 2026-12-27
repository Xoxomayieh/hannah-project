import { hoursBetween } from "./time";

export const API_URL =
  import.meta.env.VITE_API_URL || (import.meta.env.PROD ? "" : "http://127.0.0.1:8000");

export type DutyStatus = "Off Duty" | "Sleeper Berth" | "Driving" | "On Duty";

export type EventKind =
  | "pretrip"
  | "driving"
  | "pickup"
  | "dropoff"
  | "fuel"
  | "break"
  | "rest"
  | "restart"
  | "off";

/** Times are naive home-terminal wall-clock; see lib/time.ts. */
export type DutyEvent = {
  kind: EventKind;
  status: DutyStatus;
  start: string;
  end: string;
  duration_hours: number;
  location: string;
  note: string;
  lat: number;
  lng: number;
  miles_start: number;
  miles_end: number;
};

export type GeoJsonLine = { type: "LineString"; coordinates: [number, number][] };

export type PerDay = {
  date: string;
  off_duty_hours: number;
  sleeper_berth_hours: number;
  driving_hours: number;
  on_duty_hours: number;
  total_hours: number;
  total_miles: number;
  /** Hours on the 70-hour clock at the end of the day. */
  cycle_used_hours: number;
};

export type ComplianceCheck = {
  rule: string;
  cfr_section: string;
  limit_hours: number;
  /** Highest value reached while driving, over the whole trip. */
  used_hours: number;
  remaining_hours: number;
  passed: boolean;
  note: string;
  peak_at: string | null;
};

export type Direction = { text: string; type: string; modifier: string; miles: number };

export type TripLeg = {
  from: string;
  to: string;
  distance_miles: number;
  duration_hours: number;
  directions: Direction[];
};

export type TripPlan = {
  trip_id: string | null;
  timezone: string;
  inputs: {
    current_location: string;
    pickup_location: string;
    dropoff_location: string;
    cycle_used_hrs: number;
  };
  route_geometry: GeoJsonLine[];
  legs: TripLeg[];
  /** Split at midnight and padded to whole days, for the log sheets. */
  events: DutyEvent[];
  /** Every non-driving event, unsplit. */
  stops: DutyEvent[];
  per_day: PerDay[];
  compliance: { all_passed: boolean; has_34hr_restart: boolean; clocks_go_back?: boolean; checks: ComplianceCheck[] };
  totals: {
    driving_hours: number;
    on_duty_hours: number;
    distance_miles: number;
    days: number;
    departure: string;
    arrival: string;
    finish: string;
  };
};

export type Coords = { lat: number; lng: number };

export type TripInput = {
  current_location: string;
  pickup_location: string;
  dropoff_location: string;
  /** Set when the user picked a suggestion, so the server doesn't re-guess. */
  current_coords?: Coords;
  pickup_coords?: Coords;
  dropoff_coords?: Coords;
  cycle_used_hrs: number;
  /** Local departure, "YYYY-MM-DDTHH:MM". Omitted means now. */
  start_time?: string;
};

/** An error the server tied to one form field. */
export class PlanError extends Error {
  field: string | null;
  constructor(message: string, field: string | null = null) {
    super(message);
    this.field = field;
  }
}

export type LocationSuggestion = {
  label: string;
  lat: number;
  lng: number;
};

// US state name -> USPS abbreviation, for building "City, ST" labels.
const US_STATES: Record<string, string> = {
  Alabama: "AL", Alaska: "AK", Arizona: "AZ", Arkansas: "AR", California: "CA",
  Colorado: "CO", Connecticut: "CT", Delaware: "DE", Florida: "FL", Georgia: "GA",
  Hawaii: "HI", Idaho: "ID", Illinois: "IL", Indiana: "IN", Iowa: "IA",
  Kansas: "KS", Kentucky: "KY", Louisiana: "LA", Maine: "ME", Maryland: "MD",
  Massachusetts: "MA", Michigan: "MI", Minnesota: "MN", Mississippi: "MS",
  Missouri: "MO", Montana: "MT", Nebraska: "NE", Nevada: "NV",
  "New Hampshire": "NH", "New Jersey": "NJ", "New Mexico": "NM", "New York": "NY",
  "North Carolina": "NC", "North Dakota": "ND", Ohio: "OH", Oklahoma: "OK",
  Oregon: "OR", Pennsylvania: "PA", "Rhode Island": "RI", "South Carolina": "SC",
  "South Dakota": "SD", Tennessee: "TN", Texas: "TX", Utah: "UT", Vermont: "VT",
  Virginia: "VA", Washington: "WA", "West Virginia": "WV", Wisconsin: "WI",
  Wyoming: "WY", "District of Columbia": "DC",
};

type PhotonProps = {
  name?: string;
  housenumber?: string;
  street?: string;
  city?: string;
  town?: string;
  village?: string;
  county?: string;
  state?: string;
  country?: string;
  countrycode?: string;
};

// Build a human-readable "Street, City, ST" label from a Photon feature.
// Mirrors backend core/services.py `_photon_label` so both paths match.
function photonLabel(props: PhotonProps): string {
  const { housenumber, street, name, state, country } = props;
  // Enclosing city/town for an address. County is only a last resort and is
  // NOT used for place features (a city result shouldn't read "Chicago, Cook County").
  const city = props.city || props.town || props.village;
  const stateAbbr = state ? US_STATES[state] ?? state : undefined;

  let primary: string | undefined;
  let locality: string | undefined;
  if (housenumber && street) {
    primary = `${housenumber} ${street}`;
    locality = city || props.county;
  } else if (street) {
    primary = street;
    locality = city || props.county;
  } else {
    // The feature IS a place (city/town/village/POI): its name stands alone.
    primary = name;
    locality = city && city !== name ? city : undefined;
  }

  const tail = stateAbbr || (country && country !== "United States" ? country : undefined);
  let parts = [primary, locality, tail].filter(Boolean) as string[];
  if (parts.length === 0) parts = [name, country].filter(Boolean) as string[];

  const seen = new Set<string>();
  return parts.filter((p) => (seen.has(p) ? false : (seen.add(p), true))).join(", ");
}

async function suggestFromPhoton(
  query: string,
  signal?: AbortSignal
): Promise<LocationSuggestion[]> {
  // No lat/lon bias: Photon's default importance ranking surfaces prominent
  // cities (Chicago, Dallas) far better than a coordinate bias, which drags in
  // tiny nearby streets/streams. We instead keep US results ahead of foreign
  // ones with a stable re-rank below.
  const url =
    `https://photon.komoot.io/api/?q=${encodeURIComponent(query)}&limit=8&lang=en`;
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`photon ${res.status}`);
  const data = await res.json();

  // Stable-partition US results first, preserving Photon's order within each
  // group, so e.g. "Springs, ZA" can't outrank "Spring, TX".
  const feats = [...(data.features ?? [])].sort((a, b) => {
    const aus = a.properties?.countrycode === "US" ? 0 : 1;
    const bus = b.properties?.countrycode === "US" ? 0 : 1;
    return aus - bus;
  });

  const out: LocationSuggestion[] = [];
  const seen = new Set<string>();
  for (const f of feats) {
    const label = photonLabel(f.properties ?? {});
    const [lng, lat] = f.geometry?.coordinates ?? [];
    if (label && !seen.has(label) && typeof lat === "number") {
      seen.add(label);
      out.push({ label, lat, lng });
      if (out.length >= 6) break;
    }
  }
  return out;
}

async function suggestFromBackend(
  query: string,
  signal?: AbortSignal
): Promise<LocationSuggestion[]> {
  const res = await fetch(
    `${API_URL}/api/trips/suggest/?q=${encodeURIComponent(query)}`,
    { signal }
  );
  if (!res.ok) return [];
  const data = await res.json();
  return data.results ?? [];
}

/**
 * Location autocomplete. Queries the Photon geocoder directly from the browser
 * (no backend cold-start hop, US-biased ranking). Falls back to our own Django
 * endpoint if the direct call fails for any reason other than an abort.
 */
export async function suggestLocations(
  query: string,
  signal?: AbortSignal
): Promise<LocationSuggestion[]> {
  if (query.trim().length < 2) return [];
  try {
    return await suggestFromPhoton(query, signal);
  } catch (err) {
    if (signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) {
      throw err; // superseded by a newer keystroke — let the caller ignore it
    }
    return suggestFromBackend(query, signal);
  }
}

/** Turn a GPS fix into a labelled place. */
export async function locationAt({ lat, lng }: Coords): Promise<LocationSuggestion> {
  const res = await fetch(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lng}&lang=en`);
  if (!res.ok) throw new Error(`photon ${res.status}`);
  const props = (await res.json()).features?.[0]?.properties;
  return { label: (props && photonLabel(props)) || `${lat.toFixed(4)}, ${lng.toFixed(4)}`, lat, lng };
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, init);
  } catch {
    throw new PlanError("Can't reach the HAULR server. Check your connection and try again.");
  }
  const body = await res.json().catch(() => null);
  if (!res.ok || body === null) {
    throw new PlanError(
      body?.error ?? `The server had a problem (${res.status}). Try again in a moment.`,
      body?.field ?? null
    );
  }
  return body as T;
}

export function planTrip(input: TripInput): Promise<TripPlan> {
  return request("/api/trips/plan/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function fetchTrip(id: string): Promise<TripPlan> {
  try {
    return await request(`/api/trips/${encodeURIComponent(id)}/`);
  } catch {
    throw new PlanError("That shared trip couldn't be opened. Plan a new one below.");
  }
}

/** The trip as a driver experiences it: no filler, and nothing cut at midnight. */
export function tripSegments(plan: TripPlan): DutyEvent[] {
  const segments: DutyEvent[] = [];
  for (const ev of plan.events) {
    if (ev.kind === "off") continue;
    const last = segments[segments.length - 1];
    if (last && last.kind === ev.kind && last.end === ev.start && ev.start.slice(11, 16) === "00:00") {
      last.end = ev.end;
      last.miles_end = ev.miles_end;
      last.duration_hours = hoursBetween(last.start, last.end);
    } else {
      segments.push({ ...ev });
    }
  }
  return segments;
}
