import { useEffect, useRef, useState } from "react";
import { Loader2, LocateFixed, MapPin, Package, Warehouse, X } from "lucide-react";
import { CycleDial } from "./CycleDial";
import {
  locationAt,
  suggestLocations,
  type Coords,
  type LocationSuggestion,
  type PlanError,
  type TripInput,
  type TripPlan,
} from "@/lib/api";

type FieldKey = "current" | "pickup" | "dropoff";

type FieldProps = {
  id: string;
  label: string;
  value: string;
  /** `coords` is set when the text came from a suggestion or GPS. */
  onChange: (v: string, coords?: Coords) => void;
  onBlur: () => void;
  placeholder: string;
  icon: React.ReactNode;
  error?: string;
  inputRef: React.RefObject<HTMLInputElement | null>;
  className?: string;
  /** Offer a "use my location" button while the field is empty. */
  locate?: boolean;
};

function LocationField({
  id,
  label,
  value,
  onChange,
  onBlur,
  placeholder,
  icon,
  error,
  inputRef,
  className = "",
  locate,
}: FieldProps) {
  const [suggestions, setSuggestions] = useState<LocationSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(-1);
  const [fetching, setFetching] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const cancelFetch = () => {
    clearTimeout(debounceRef.current);
    abortRef.current?.abort();
    setFetching(false);
  };
  useEffect(() => () => {
    clearTimeout(debounceRef.current);
    abortRef.current?.abort();
  }, []);

  const fetchSuggestions = (query: string) => {
    cancelFetch();
    // The old list answered a different question; don't leave it clickable.
    setSuggestions([]);
    setHighlighted(-1);
    setOpen(false);
    if (query.length < 2) return;
    debounceRef.current = setTimeout(async () => {
      const controller = new AbortController();
      abortRef.current = controller;
      setFetching(true);
      try {
        const results = await suggestLocations(query, controller.signal);
        setSuggestions(results);
        // They may have moved on while this was loading.
        setOpen(results.length > 0 && document.activeElement === inputRef.current);
      } catch {
        // Superseded by a newer keystroke, or offline. Typing still works.
      } finally {
        if (abortRef.current === controller) setFetching(false);
      }
    }, 250);
  };

  const selectSuggestion = (s: LocationSuggestion) => {
    cancelFetch();
    onChange(s.label, { lat: s.lat, lng: s.lng });
    setOpen(false);
    setSuggestions([]);
    setHighlighted(-1);
  };

  const useMyLocation = () => {
    setFetching(true);
    navigator.geolocation.getCurrentPosition(
      async ({ coords }) => {
        const here = { lat: coords.latitude, lng: coords.longitude };
        try {
          onChange((await locationAt(here)).label, here);
        } catch {
          onChange(`${here.lat.toFixed(4)}, ${here.lng.toFixed(4)}`, here);
        }
        setFetching(false);
      },
      () => {
        // Denied or unavailable: hand them the keyboard instead.
        setFetching(false);
        inputRef.current?.focus();
      },
      { timeout: 10_000 }
    );
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open || suggestions.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlighted((i) => (i + 1) % suggestions.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlighted((i) => (i <= 0 ? suggestions.length - 1 : i - 1));
    } else if (e.key === "Enter") {
      if (highlighted >= 0) {
        e.preventDefault();
        selectSuggestion(suggestions[highlighted]);
      } else {
        setOpen(false);
      }
    } else if (e.key === "Escape") {
      setOpen(false);
    }
  };

  const errorId = `${id}-error`;
  const listboxId = `${id}-listbox`;
  const activeOptionId = highlighted >= 0 ? `${id}-option-${highlighted}` : undefined;

  return (
    <div className={`relative ${className}`}>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-gray">
        {label}
      </label>
      <div className="relative">
        <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-dim">
          {icon}
        </span>
        <input
          ref={inputRef}
          id={id}
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            fetchSuggestions(e.target.value.trim());
          }}
          onFocus={() => suggestions.length > 0 && setOpen(true)}
          onBlur={() => {
            cancelFetch();
            setOpen(false); // picking an option doesn't blur the field
            onBlur();
          }}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          autoComplete="off"
          role="combobox"
          aria-expanded={open}
          aria-autocomplete="list"
          aria-controls={listboxId}
          aria-activedescendant={activeOptionId}
          aria-invalid={!!error}
          aria-describedby={error ? errorId : undefined}
          className={`w-full rounded-lg border bg-black/40 py-2.5 pl-11 pr-9 text-base text-white placeholder:text-gray-dim transition-colors focus:outline-none ${
            error ? "border-danger" : "border-hairline focus:border-green"
          }`}
        />
        {fetching ? (
          <Loader2
            size={14}
            aria-hidden="true"
            className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 animate-spin text-gray-dim"
          />
        ) : value ? (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                onChange("");
                setSuggestions([]);
                setOpen(false);
                inputRef.current?.focus();
              }}
              aria-label={`Clear ${label.toLowerCase()}`}
              className="absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-gray-dim transition-colors hover:bg-white/5 hover:text-white"
            >
              <X size={14} />
            </button>
        ) : (
          locate && (
            <button
              type="button"
              onClick={useMyLocation}
              aria-label="Use my current location"
              title="Use my current location"
              className="absolute right-1 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-green transition-colors hover:bg-white/5"
            >
              <LocateFixed size={15} />
            </button>
          )
        )}
      </div>
      {open && suggestions.length > 0 && (
        <ul
          id={listboxId}
          role="listbox"
          className="absolute z-20 mt-1.5 max-h-56 w-full overflow-y-auto rounded-lg border border-hairline bg-[#0a0a0a] shadow-xl"
        >
          {suggestions.map((s, i) => (
            <li
              key={`${s.label}-${s.lat}-${s.lng}`}
              id={`${id}-option-${i}`}
              role="option"
              aria-selected={i === highlighted}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => selectSuggestion(s)}
              onMouseEnter={() => setHighlighted(i)}
              className={`flex cursor-pointer items-center gap-2.5 px-3.5 py-2.5 text-sm transition-colors ${
                i === highlighted ? "bg-green/10 text-white" : "text-gray hover:bg-white/5"
              }`}
            >
              <MapPin size={14} className="shrink-0 text-gray-dim" />
              <span className="truncate">{s.label}</span>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p id={errorId} role="alert" className="mt-1.5 text-xs text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

type Place = { text: string; coords?: Coords };

const FIELDS: { key: FieldKey; label: string; icon: React.ReactNode; missing: string }[] = [
  { key: "current", label: "Current location", icon: <MapPin size={16} />, missing: "Where are you starting?" },
  { key: "pickup", label: "Pickup", icon: <Package size={16} />, missing: "Add a pickup location." },
  { key: "dropoff", label: "Dropoff", icon: <Warehouse size={16} />, missing: "Add a dropoff location." },
];

/** "YYYY-MM-DDTHH:MM" on this device's clock. */
function localMinute(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 6 AM tomorrow, a sensible first suggestion. */
function tomorrowMorning(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(6, 0);
  return localMinute(d);
}

export function TripForm({
  onSubmit,
  loading,
  error,
  plan,
}: {
  /** The trip on screen; the form follows it, whoever planned it. */
  plan?: TripPlan | null;
  onSubmit: (data: TripInput) => void | Promise<void>;
  loading?: boolean;
  /** Server error; shown on its field when it names one. */
  error?: PlanError | null;
}) {
  const [places, setPlaces] = useState<Record<FieldKey, Place>>({
    current: { text: "Dallas, TX" },
    pickup: { text: "Tulsa, OK" },
    dropoff: { text: "Chicago, IL" },
  });
  const [cycle, setCycle] = useState(22);
  const [pickTime, setPickTime] = useState(false);
  const [departure, setDeparture] = useState(""); // "" while half-typed
  const [departureError, setDepartureError] = useState(false);
  const departureRef = useRef<HTMLInputElement>(null);
  const [slow, setSlow] = useState(false);
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({});

  const refs: Record<FieldKey, React.RefObject<HTMLInputElement | null>> = {
    current: useRef<HTMLInputElement>(null),
    pickup: useRef<HTMLInputElement>(null),
    dropoff: useRef<HTMLInputElement>(null),
  };

  // "Edit" must open the trip on screen, including one from a link or from Rig.
  useEffect(() => {
    if (!plan) return;
    const at = (kind: string): Coords | undefined => {
      const stop = plan.stops.find((s) => s.kind === kind);
      return stop && { lat: stop.lat, lng: stop.lng };
    };
    const [lng, lat] = plan.route_geometry[0].coordinates[0];
    setPlaces({
      current: { text: plan.inputs.current_location, coords: { lat, lng } },
      pickup: { text: plan.inputs.pickup_location, coords: at("pickup") },
      dropoff: { text: plan.inputs.dropoff_location, coords: at("dropoff") },
    });
    setCycle(plan.inputs.cycle_used_hrs);
    setErrors({});
    const start = plan.totals.departure.slice(0, 16);
    const upcoming = start > localMinute(new Date());
    setPickTime(upcoming);
    setDeparture(upcoming ? start : "");
  }, [plan]);

  // The free routing service can take half a minute on coast-to-coast trips.
  useEffect(() => {
    if (!loading) return;
    const timer = setTimeout(() => setSlow(true), 6000);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [loading]);

  const problem = (key: FieldKey): string | undefined => {
    const text = places[key].text.trim().toLowerCase();
    if (!text) return FIELDS.find((f) => f.key === key)!.missing;
    if (key === "dropoff" && text === places.pickup.text.trim().toLowerCase())
      return "Pickup and dropoff can't be the same.";
  };

  useEffect(() => {
    const key = FIELDS.find((f) => error?.field?.startsWith(f.key))?.key;
    if (key && error) {
      setErrors({ [key]: error.message });
      refs[key].current?.focus();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [error]);

  const handleSubmit = (ev: React.FormEvent) => {
    ev.preventDefault();
    if (loading) return;
    const found = Object.fromEntries(
      FIELDS.map((f) => [f.key, problem(f.key)]).filter(([, message]) => message)
    ) as Partial<Record<FieldKey, string>>;
    setErrors(found);
    const first = FIELDS.find((f) => found[f.key]);
    if (first) {
      refs[first.key].current?.focus();
      return;
    }
    if (pickTime && !departure) {
      setDepartureError(true);
      departureRef.current?.focus();
      return;
    }
    onSubmit({
      current_location: places.current.text.trim(),
      pickup_location: places.pickup.text.trim(),
      dropoff_location: places.dropoff.text.trim(),
      current_coords: places.current.coords,
      pickup_coords: places.pickup.coords,
      dropoff_coords: places.dropoff.coords,
      cycle_used_hrs: cycle,
      start_time: pickTime ? departure : undefined,
    });
  };

  const choice = (on: boolean) =>
    `flex-1 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
      on ? "bg-green/15 text-white" : "text-gray hover:text-white"
    }`;

  return (
    <form onSubmit={handleSubmit} noValidate className="panel p-5 sm:p-6" aria-busy={loading}>
      <h2 className="mb-4 text-xl font-bold tracking-tight text-white">Plan a haul</h2>

      <fieldset disabled={loading} className="m-0 min-w-0 border-0 p-0 disabled:opacity-60">
        <legend className="sr-only">Trip details</legend>
        <div className="grid gap-x-4 gap-y-3.5 sm:grid-cols-2">
          {FIELDS.map((f) => (
            <LocationField
              key={f.key}
              id={f.key}
              label={f.label}
              value={places[f.key].text}
              onChange={(text, coords) => {
                setPlaces((prev) => ({ ...prev, [f.key]: { text, coords } }));
                setErrors((prev) => ({ ...prev, [f.key]: undefined }));
              }}
              onBlur={() => setErrors((prev) => ({ ...prev, [f.key]: prev[f.key] ?? problem(f.key) }))}
              placeholder="City, ST or address"
              icon={f.icon}
              error={errors[f.key]}
              inputRef={refs[f.key]}
              className={f.key === "current" ? "sm:col-span-2" : ""}
              locate={f.key === "current" && "geolocation" in navigator}
            />
          ))}

          <div className="sm:col-span-2">
            <span id="departure-label" className="mb-1.5 block text-sm font-medium text-gray">Departure</span>
            <div className="flex flex-wrap gap-2">
              <div role="group" aria-labelledby="departure-label" className="flex min-w-[13rem] flex-1 rounded-lg border border-hairline bg-black/40 p-1">
                <button type="button" aria-pressed={!pickTime} onClick={() => setPickTime(false)} className={choice(!pickTime)}>
                  Now
                </button>
                <button type="button" aria-pressed={pickTime} onClick={() => { setPickTime(true); setDeparture((d) => d || tomorrowMorning()); }} className={choice(pickTime)}>
                  Pick a time
                </button>
              </div>
              {pickTime && (
                <input
                  ref={departureRef}
                  aria-invalid={departureError}
                  aria-describedby={departureError ? "departure-error" : undefined}
                  type="datetime-local"
                  aria-label="Departure time, local to your starting point"
                  value={departure}
                  onChange={(e) => {
                    setDeparture(e.target.value);
                    setDepartureError(false);
                  }}
                  className="min-w-[13rem] flex-1 rounded-lg border border-hairline bg-black/40 px-3 py-2 text-sm text-white [color-scheme:dark] focus:border-green focus:outline-none"
                />
              )}
            </div>
            {pickTime && departureError && (
              <p id="departure-error" role="alert" className="mt-1.5 text-xs text-danger">
                Enter a full date and time, or choose Now.
              </p>
            )}
          </div>

          <div className="rounded-lg border border-hairline bg-black/30 px-4 py-3 sm:col-span-2">
            <CycleDial value={cycle} onChange={setCycle} />
          </div>
        </div>

        <button type="submit" className="btn-primary group mt-5 w-full py-3 text-base">
          {loading ? (
            <>
              <Loader2 size={18} className="animate-spin" aria-hidden="true" />
              {slow ? "Still routing. Long trips can take half a minute…" : "Plotting your route…"}
            </>
          ) : (
            <>
              Plan My Haul
              <span aria-hidden="true" className="transition-transform duration-300 ease-haul group-hover:translate-x-1">→</span>
            </>
          )}
        </button>
      </fieldset>

      <div role="status" aria-live="polite" className="sr-only">
        {loading ? (slow ? "Still routing. Long trips can take half a minute." : "Plotting your route, please wait.") : ""}
      </div>
    </form>
  );
}
