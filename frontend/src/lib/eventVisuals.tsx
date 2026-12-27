import type { ComponentType } from "react";
import {
  Fuel,
  Coffee,
  BedDouble,
  RotateCcw,
  Package,
  Warehouse,
  Flag,
  Truck,
  Navigation,
  Moon,
} from "lucide-react";
import type { DutyStatus, EventKind } from "./api";

/**
 * Single source of truth for duty-status color and per-event icon, shared by
 * the timeline (ResultsStage) and the map (RouteMap) so the same event always
 * looks the same everywhere.
 */
export const STATUS_COLOR: Record<DutyStatus, string> = {
  "Off Duty": "#6B7280",
  "Sleeper Berth": "#3B82F6",
  Driving: "#22C55E",
  "On Duty": "#F59E0B",
};

/** Map pins add the starting point, which isn't a duty event. */
export type PinKind = EventKind | "current";

export const KIND_LABEL: Record<PinKind, string> = {
  current: "Trip start",
  pickup: "Pickup",
  dropoff: "Dropoff",
  fuel: "Fuel stop",
  break: "30-minute break",
  restart: "34-hour restart",
  rest: "10-hour rest",
  pretrip: "Pre-trip inspection",
  driving: "Driving",
  off: "Off duty",
};

const KIND_ICON: Record<PinKind, ComponentType<{ size?: number }>> = {
  current: Navigation,
  fuel: Fuel,
  break: Coffee,
  restart: RotateCcw,
  rest: BedDouble,
  pickup: Package,
  dropoff: Warehouse,
  pretrip: Flag,
  driving: Truck,
  off: Moon,
};

export function EventIcon({ kind, size = 15 }: { kind: PinKind; size?: number }) {
  const Icon = KIND_ICON[kind];
  return <Icon size={size} />;
}
