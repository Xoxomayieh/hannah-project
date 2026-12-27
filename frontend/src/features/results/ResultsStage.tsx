import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp, Check, CornerUpLeft, CornerUpRight, FileText, Flag, Link2, MessageSquare,
  MoveUp, ShieldAlert, ShieldCheck, Split, TriangleAlert,
} from "lucide-react";
import { RouteMap, pinnedStops, type MapFocus } from "@/features/map/RouteMap";
import { EventIcon, KIND_LABEL, STATUS_COLOR } from "@/lib/eventVisuals";
import { tripSegments, type ComplianceCheck, type Direction, type DutyEvent, type DutyStatus, type TripPlan } from "@/lib/api";
import { formatDateTime, formatDay, formatDuration, formatTime, hoursBetween, timezoneName } from "@/lib/time";
import { useAppStore } from "@/lib/store";

const TABS = ["Timeline", "Directions", "Compliance"] as const;
type Tab = (typeof TABS)[number];

const miles = (n: number) => Math.round(n).toLocaleString("en-US");
/** "Chicago" from "1200 W Main St, Chicago, IL". */
const cityOf = (label: string) => {
  const parts = label.split(", ");
  return parts.length > 2 ? parts[parts.length - 2] : parts[0];
};

export default function ResultsStage({ plan, onEdit, fit }: {
  plan: TripPlan;
  onEdit?: () => void;
  /** Fill the parent's height; only the side panel scrolls. */
  fit?: boolean;
}) {
  const { openLogs, setRigOpen } = useAppStore();
  const [tab, setTab] = useState<Tab>("Timeline");
  const [focus, setFocus] = useState<MapFocus>(null);
  const { totals, inputs, compliance } = plan;
  const passed = compliance.all_passed;
  // With the cycle nearly spent, the trip opens with a restart, not a departure.
  const restartFirst = plan.stops[0]?.kind === "restart";
  const leaving = restartFirst ? plan.stops[0].end : totals.departure;

  // In the scrolling (reduced-motion) layout nothing else announces the result.
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (fit) return;
    heading.current?.closest("section")?.scrollIntoView();
    heading.current?.focus({ preventScroll: true });
  }, [plan, fit]);

  return (
    <section
      id="results"
      aria-label="Trip plan"
      className={
        fit
          ? "mx-auto flex w-full max-w-7xl flex-col gap-3 px-4 pb-24 pt-20 sm:px-6 lg:h-full lg:pb-5"
          : "mx-auto flex w-full max-w-7xl scroll-mt-6 flex-col gap-3 px-6 py-16"
      }
    >
      <div className="flex shrink-0 flex-wrap items-end justify-between gap-x-6 gap-y-3 lg:flex-nowrap">
        <div className="min-w-0">
          <h2 ref={heading} tabIndex={-1} className="flex flex-wrap text-2xl font-extrabold tracking-tight text-white sm:text-3xl">
            {[inputs.current_location, inputs.pickup_location, inputs.dropoff_location].map((place, i) => (
              <span key={i}>
                {i > 0 && <span aria-label="to" className="px-2 font-normal text-green">→</span>}
                {cityOf(place)}
              </span>
            ))}
          </h2>
          <p className="mt-1 text-sm text-gray">
            {restartFirst && "Your cycle is nearly spent, so take a 34-hour restart first. "}
            Leave <strong className="font-semibold text-white">{formatDateTime(leaving)}</strong>, arrive{" "}
            <strong className="font-semibold text-white">{formatDateTime(totals.arrival)}</strong>. Times are {timezoneName(plan.timezone)}.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 lg:shrink-0 lg:flex-nowrap">
          <button type="button" onClick={() => openLogs()} className="btn-primary">
            <FileText size={15} /> Log sheets
          </button>
          <button type="button" onClick={() => setRigOpen(true)} className="btn-quiet">
            <MessageSquare size={15} /> Ask Rig
          </button>
          {plan.trip_id && <ShareButton tripId={plan.trip_id} />}
          {onEdit && (
            <button type="button" onClick={onEdit} className="btn-quiet">
              <ArrowUp size={15} /> Edit
            </button>
          )}
        </div>
      </div>

      <dl className="panel grid shrink-0 grid-cols-2 gap-px overflow-hidden bg-hairline sm:grid-cols-5">
        <Stat label="Distance" value={miles(totals.distance_miles)} unit="mi" />
        <Stat label="Driving" value={formatDuration(totals.driving_hours)} />
        <Stat label="Total on duty" value={formatDuration(totals.on_duty_hours)} />
        <Stat label="Start to finish" value={formatDuration(hoursBetween(totals.departure, totals.finish))} />
        <button
          type="button"
          onClick={() => setTab("Compliance")}
          className="col-span-2 flex items-center gap-3 bg-panel px-4 py-2.5 text-left transition-colors hover:bg-panel-raised sm:col-span-1"
        >
          {passed ? <ShieldCheck size={24} className="shrink-0 text-green" /> : <ShieldAlert size={24} className="shrink-0 text-danger" />}
          <span>
            <span className="block font-semibold leading-tight text-white">{passed ? "Within all limits" : "Over a limit"}</span>
            <span className="text-xs text-gray">See the HOS check</span>
          </span>
        </button>
      </dl>

      <DutyRibbon plan={plan} />

      <div className={`grid gap-3 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] ${fit ? "lg:min-h-[340px] lg:flex-1" : ""}`}>
        <div className="panel order-2 flex min-h-0 flex-col lg:order-1">
          <Tabs tab={tab} setTab={setTab} />
          <div
            id="results-panel"
            role="tabpanel"
            aria-labelledby={`tab-${tab}`}
            tabIndex={0}
            className={`min-h-0 overflow-y-auto p-3 ${fit ? "lg:flex-1" : "max-h-[480px]"}`}
          >
            {tab === "Timeline" && <Timeline plan={plan} onPick={(key) => setFocus({ key })} />}
            {tab === "Directions" && <Directions plan={plan} />}
            {tab === "Compliance" && <Compliance plan={plan} />}
          </div>
        </div>
        <div className={`panel relative z-0 order-1 min-h-0 overflow-hidden lg:order-2 ${fit ? "h-[320px] lg:h-auto" : "h-[480px]"}`}>
          <RouteMap plan={plan} focus={focus} />
        </div>
      </div>
    </section>
  );
}

function Stat({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div className="flex flex-col-reverse justify-end bg-panel px-4 py-2.5">
      <dt className="text-xs text-gray">{label}</dt>
      <dd className="font-mono text-xl font-bold tabular-nums text-white">
        {value}
        {unit && <span className="ml-1 text-sm font-medium text-gray">{unit}</span>}
      </dd>
    </div>
  );
}

function ShareButton({ tripId }: { tripId: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const share = async () => {
    const url = `${window.location.origin}/?trip=${tripId}`;
    try {
      await navigator.clipboard.writeText(url);
      setState("copied");
    } catch {
      setState("failed"); // the address bar already holds the same link
    }
    window.setTimeout(() => setState("idle"), 2500);
  };
  return (
    <button type="button" onClick={share} className="btn-quiet" aria-live="polite">
      {state === "copied" ? <Check size={15} className="text-green" /> : <Link2 size={15} />}
      {state === "copied" ? "Link copied" : state === "failed" ? "Copy the address bar" : "Share"}
    </button>
  );
}

function Tabs({ tab, setTab }: { tab: Tab; setTab: (t: Tab) => void }) {
  const onKeyDown = (e: React.KeyboardEvent) => {
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const next = TABS[(TABS.indexOf(tab) + step + TABS.length) % TABS.length];
    setTab(next);
    document.getElementById(`tab-${next}`)?.focus();
  };
  return (
    <div role="tablist" aria-label="Trip details" onKeyDown={onKeyDown} className="flex shrink-0 border-b border-hairline px-2">
      {TABS.map((t) => (
        <button
          key={t}
          id={`tab-${t}`}
          type="button"
          role="tab"
          aria-selected={t === tab}
          aria-controls="results-panel"
          tabIndex={t === tab ? 0 : -1}
          onClick={() => setTab(t)}
          className={`-mb-px border-b-2 px-3 py-2.5 text-sm font-medium transition-colors ${
            t === tab ? "border-green text-white" : "border-transparent text-gray hover:text-white"
          }`}
        >
          {t}
        </button>
      ))}
    </div>
  );
}

function DutyRibbon({ plan }: { plan: TripPlan }) {
  // "Tue, Jan 13" doesn't fit a narrow column; the day of the month does.
  const manyDays = plan.per_day.length > 3;
  return (
    <div className="panel shrink-0 px-4 py-3">
      <div className="flex gap-1">
        {plan.per_day.map((day) => (
          <div key={day.date} className="min-w-0 flex-1">
            <div className="mb-1 truncate text-xs text-gray" title={formatDay(day.date)}>
              <span className={manyDays ? "hidden xl:inline" : ""}>{formatDay(day.date)}</span>
              {manyDays && <span className="xl:hidden">{Number(day.date.slice(8))}</span>}
            </div>
            <div className="flex h-5 overflow-hidden rounded-sm">
              {plan.events
                .filter((e) => e.start.slice(0, 10) === day.date)
                .map((e) => (
                  <div
                    key={e.start}
                    style={{ width: `${(e.duration_hours / 24) * 100}%`, background: STATUS_COLOR[e.status] }}
                    title={`${KIND_LABEL[e.kind]}, ${formatDateTime(e.start)}, ${formatDuration(e.duration_hours)}`}
                  />
                ))}
            </div>
          </div>
        ))}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
        {(Object.keys(STATUS_COLOR) as DutyStatus[]).map((s) => (
          <li key={s} className="flex items-center gap-1.5 text-xs text-gray">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: STATUS_COLOR[s] }} />
            {s}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Timeline({ plan, onPick }: { plan: TripPlan; onPick: (key: string) => void }) {
  const segments = useMemo(() => tripSegments(plan), [plan]);
  const pinned = useMemo(() => new Set(pinnedStops(plan).map((s) => s.start)), [plan]);

  return (
    <ol className="space-y-0.5">
      {segments.map((e, i) => {
        const row = <TimelineRow event={e} />;
        const date = e.start.slice(0, 10);
        return (
          <Fragment key={e.start}>
          {date !== segments[i - 1]?.start.slice(0, 10) && (
            <li className="px-2 pb-1 pt-3 text-xs font-semibold text-gray first:pt-0">{formatDay(date)}</li>
          )}
          <li>
            {pinned.has(e.start) ? (
              <button type="button" onClick={() => onPick(e.start)} title="Show on map" className="w-full rounded-lg text-left transition-colors hover:bg-white/5">
                {row}
              </button>
            ) : (
              row
            )}
          </li>
          </Fragment>
        );
      })}
    </ol>
  );
}

function TimelineRow({ event: e }: { event: DutyEvent }) {
  const driving = e.kind === "driving";
  return (
    <span className="flex items-center gap-3 px-2 py-1.5">
      <span
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md"
        style={{ background: `${STATUS_COLOR[e.status]}22`, color: STATUS_COLOR[e.status] }}
      >
        <EventIcon kind={e.kind} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-white">
          {driving ? `Drive ${miles(e.miles_end - e.miles_start)} mi` : KIND_LABEL[e.kind]}
        </span>
        <span className="block truncate text-xs text-gray">{driving ? `From ${e.location}` : e.location}</span>
      </span>
      <span className="shrink-0 text-right font-mono text-xs">
        <span className="block text-white">{formatTime(e.start)}</span>
        <span className="block text-gray">{formatDuration(e.duration_hours)}</span>
      </span>
    </span>
  );
}

function Directions({ plan }: { plan: TripPlan }) {
  return (
    <div className="space-y-5">
      <p className="flex gap-2 rounded-lg border border-warn/30 bg-warn/10 px-3 py-2 text-xs leading-relaxed text-amber-200">
        <TriangleAlert size={14} className="mt-0.5 shrink-0" />
        Routed on general road data. Check bridge heights, weight limits and truck restrictions before you roll.
      </p>
      {plan.legs.map((leg, i) => (
        <div key={i}>
          <h3 className="px-2 text-sm font-semibold text-white">
            {leg.from} to {leg.to}
          </h3>
          <p className="mb-1 px-2 text-xs text-gray">
            {miles(leg.distance_miles)} mi, {formatDuration(leg.duration_hours)} of driving
          </p>
          <ol>
            {leg.directions.map((d, j) => (
              <li key={j} className="flex items-start gap-3 rounded-lg px-2 py-1.5">
                <span className="mt-0.5 text-green"><TurnIcon step={d} /></span>
                <span className="min-w-0 flex-1 text-sm leading-snug text-gray-200">{d.text}</span>
                {d.miles > 0 && <span className="shrink-0 font-mono text-xs leading-5 text-gray">{d.miles} mi</span>}
              </li>
            ))}
          </ol>
        </div>
      ))}
    </div>
  );
}

function TurnIcon({ step }: { step: Direction }) {
  if (step.type === "arrive") return <Flag size={15} />;
  if (step.type === "depart") return <MoveUp size={15} />;
  if (step.type === "fork") return <Split size={15} />;
  if (step.modifier.includes("left")) return <CornerUpLeft size={15} />;
  if (step.modifier.includes("right")) return <CornerUpRight size={15} />;
  return <MoveUp size={15} />;
}

function Compliance({ plan }: { plan: TripPlan }) {
  const { checks, has_34hr_restart, clocks_go_back } = plan.compliance;
  return (
    <div className="space-y-4 px-2 py-1">
      <p className="text-sm leading-relaxed text-gray">
        The finished schedule is replayed against each limit. These are the closest you come to it at any point in the trip.
      </p>
      <ul className="space-y-4">
        {checks.map((c) => <Limit key={c.rule} check={c} />)}
      </ul>
      {clocks_go_back && (
        <p className="flex gap-2 rounded-lg border border-warn/30 bg-warn/10 px-3 py-2 text-xs leading-relaxed text-amber-200">
          <TriangleAlert size={14} className="mt-0.5 shrink-0" />
          Clocks go back an hour during this trip. A 24-hour log can&apos;t show the repeated hour, so if you&apos;re
          driving through it, stop an hour earlier than this plan says.
        </p>
      )}
      <p className="border-t border-hairline pt-3 text-xs leading-relaxed text-gray">
        {has_34hr_restart && "This trip includes a 34-hour restart, which returns the 70-hour cycle to zero. "}
        Assumes you start rested, and that none of your {plan.inputs.cycle_used_hrs} prior cycle hours roll off during the trip.
        A planning aid, not a substitute for your ELD.
      </p>
    </div>
  );
}

function Limit({ check: c }: { check: ComplianceCheck }) {
  const color = !c.passed ? "#EF4444" : c.remaining_hours < 1 ? "#F59E0B" : "#22C55E";
  return (
    <li>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm font-medium text-white">{c.rule}</span>
        <span className="shrink-0 font-mono text-sm tabular-nums text-white">
          {formatDuration(c.used_hours)} <span className="text-gray">of {c.limit_hours}h</span>
        </span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-hairline">
        <div className="h-full rounded-full" style={{ width: `${Math.min(100, (c.used_hours / c.limit_hours) * 100)}%`, background: color }} />
      </div>
      <p className="mt-1 text-xs text-gray">
        {c.passed ? (c.remaining_hours === 0 ? "Right at the limit" : `${formatDuration(c.remaining_hours)} to spare`) : c.note}
        {c.peak_at && `, ${formatDateTime(c.peak_at)}`} · {c.cfr_section}
      </p>
    </li>
  );
}
