import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MapContainer, TileLayer, Polyline, Marker, Popup, useMap } from "react-leaflet";
import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { Maximize2, ListFilter } from "lucide-react";
import type { GeoJsonLine, TripPlan } from "@/lib/api";
import { EventIcon, KIND_LABEL, STATUS_COLOR, type PinKind } from "@/lib/eventVisuals";
import { formatDateTime, formatDuration } from "@/lib/time";

type Pin = {
  key: string;
  kind: PinKind;
  lat: number;
  lng: number;
  location: string;
  start: string;
  hours: number | null;
  color: string;
  seq: number | null;
};

// Standard OpenStreetMap tiles need no key; index.css darkens them. Point this
// at a commercial provider for heavy traffic (OSM's servers are donated).
const TILE_URL = import.meta.env.VITE_MAP_TILE_URL || "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const TILE_ATTRIBUTION =
  import.meta.env.VITE_MAP_ATTRIBUTION ||
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';

const CURRENT_COLOR = "#22C55E";

/** Stops worth a pin. Pre-trips happen where the truck is already parked. */
export function pinnedStops(plan: TripPlan) {
  return plan.stops.filter((s) => s.kind !== "pretrip");
}

function buildPins(plan: TripPlan): Pin[] {
  const [lng, lat] = plan.route_geometry[0].coordinates[0];
  return [
    {
      key: "start",
      kind: "current",
      lat,
      lng,
      location: plan.inputs.current_location,
      start: plan.totals.departure,
      hours: null,
      color: CURRENT_COLOR,
      seq: null,
    },
    ...pinnedStops(plan).map((s, i): Pin => ({
      key: s.start,
      kind: s.kind,
      lat: s.lat,
      lng: s.lng,
      location: s.location,
      start: s.start,
      hours: s.duration_hours,
      color: STATUS_COLOR[s.status],
      seq: i + 1,
    })),
  ];
}

/** Builds a themed Leaflet divIcon once per (kind, color, seq) combo. */
function useMarkerIcons(pins: Pin[]) {
  const cache = useRef(new Map<string, L.DivIcon>());

  return useMemo(() => {
    const icons = new Map<string, L.DivIcon>();
    for (const pin of pins) {
      const cacheKey = `${pin.kind}-${pin.color}-${pin.seq ?? "x"}`;
      let icon = cache.current.get(cacheKey);
      if (!icon) {
        const svg = renderToStaticMarkup(<EventIcon kind={pin.kind} />);
        const seqBadge =
          pin.seq != null ? `<span class="haulr-pin__seq">${pin.seq}</span>` : "";
        const ring = pin.kind === "current" ? `<span class="haulr-pin__ring"></span>` : "";
        icon = L.divIcon({
          html: `<div class="haulr-pin">${ring}<span class="haulr-pin__badge" style="--pin-color:${pin.color}">${svg}</span>${seqBadge}</div>`,
          className: "haulr-pin-wrapper",
          iconSize: [30, 30],
          iconAnchor: [15, 15],
          popupAnchor: [0, -16],
        });
        cache.current.set(cacheKey, icon);
      }
      icons.set(pin.key, icon);
    }
    return icons;
  }, [pins]);
}

/** Fit with room for the pins, but not so much that a short map zooms way out. */
function fitTo(map: L.Map, bounds: L.LatLngBounds) {
  const pad = Math.min(44, map.getSize().y * 0.1);
  map.fitBounds(bounds, { padding: [44, pad] });
}

function MapBounds({ routeGeometry, pins }: { routeGeometry: GeoJsonLine[]; pins: Pin[] }) {
  const map = useMap();

  useEffect(() => {
    const bounds = computeBounds(routeGeometry, pins);
    if (bounds) fitTo(map, bounds);
  }, [map, routeGeometry, pins]);

  return null;
}

function computeBounds(routeGeometry: GeoJsonLine[], pins: Pin[]): L.LatLngBounds | null {
  const bounds = L.latLngBounds([]);
  routeGeometry.forEach((line) =>
    line.coordinates.forEach((c) => bounds.extend([c[1], c[0]]))
  );
  pins.forEach((p) => bounds.extend([p.lat, p.lng]));
  return bounds.isValid() ? bounds : null;
}

function FitRouteControl({ routeGeometry, pins }: { routeGeometry: GeoJsonLine[]; pins: Pin[] }) {
  const map = useMap();
  const onClick = useCallback(() => {
    const bounds = computeBounds(routeGeometry, pins);
    if (bounds) fitTo(map, bounds);
  }, [map, routeGeometry, pins]);

  useEffect(() => {
    const ctrl = new L.Control({ position: "topright" });
    ctrl.onAdd = () => {
      const btn = L.DomUtil.create("button", "haulr-map-btn");
      btn.type = "button";
      btn.title = "Fit route to view";
      btn.setAttribute("aria-label", "Fit route to view");
      btn.innerHTML = renderToStaticMarkup(<Maximize2 size={15} />);
      L.DomEvent.disableClickPropagation(btn);
      L.DomEvent.on(btn, "click", onClick);
      return btn;
    };
    ctrl.addTo(map);
    return () => {
      ctrl.remove();
    };
  }, [map, onClick]);

  return null;
}

function ScaleControl() {
  const map = useMap();
  useEffect(() => {
    const ctrl = L.control.scale({ position: "bottomright", imperial: true, metric: false });
    ctrl.addTo(map);
    return () => {
      ctrl.remove();
    };
  }, [map]);
  return null;
}

function MapLegend({ pins }: { pins: Pin[] }) {
  const [open, setOpen] = useState(false);
  const present = [...new Map(pins.map((p) => [p.kind, p])).values()];

  return (
    <div className="pointer-events-auto absolute bottom-3 left-3 z-[1000]">
      {open && (
        <ul id="map-legend" className="mb-2 min-w-[168px] space-y-1.5 rounded-lg border border-hairline bg-panel/95 p-2.5 shadow-panel backdrop-blur">
          {present.map(({ kind, color }) => (
            <li key={kind} className="flex items-center gap-2 text-xs text-gray">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border" style={{ borderColor: color, color }}>
                <EventIcon kind={kind} size={13} />
              </span>
              {KIND_LABEL[kind]}
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-controls="map-legend"
        className="flex h-9 items-center gap-1.5 rounded-full border border-hairline bg-panel/95 px-3 text-xs font-medium text-gray shadow-panel backdrop-blur transition-colors duration-300 ease-haul hover:border-green/50 hover:text-white"
      >
        <ListFilter size={13} />
        Legend
      </button>
    </div>
  );
}

/** Moves to a stop picked in the timeline and opens its popup. */
function FocusPin({ focus, markers }: { focus: MapFocus; markers: React.RefObject<Map<string, L.Marker>> }) {
  const map = useMap();
  useEffect(() => {
    const marker = focus && markers.current.get(focus.key);
    if (!marker) return;
    const zoom = Math.max(map.getZoom(), 8);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) map.setView(marker.getLatLng(), zoom);
    else map.flyTo(marker.getLatLng(), zoom, { duration: 0.9 });
    marker.openPopup();
  }, [focus, map, markers]);
  return null;
}

/** A new object each time, so picking the same stop twice refocuses it. */
export type MapFocus = { key: string } | null;

export function RouteMap({ plan, focus }: { plan: TripPlan; focus: MapFocus }) {
  const routeGeometry = plan.route_geometry;
  const polylines = useMemo(
    () => routeGeometry.map((line) => line.coordinates.map(([lng, lat]) => [lat, lng] as [number, number])),
    [routeGeometry]
  );
  const pins = useMemo(() => buildPins(plan), [plan]);
  const icons = useMarkerIcons(pins);
  const markers = useRef(new Map<string, L.Marker>());

  return (
    <div className="relative h-full w-full overflow-hidden rounded-md">
      <MapContainer
        center={[39.8283, -98.5795]}
        zoom={4}
        zoomSnap={0.5}
        style={{ height: "100%", width: "100%" }}
        className="haulr-map"
      >
        <TileLayer attribution={TILE_ATTRIBUTION} url={TILE_URL} maxZoom={19} />

        {polylines.map((positions, i) => (
          <Polyline
            key={`glow-${i}`}
            positions={positions}
            className="route-glow-path"
            pathOptions={{ color: "#22C55E", weight: 5, opacity: 0.85 }}
          />
        ))}
        {polylines.map((positions, i) => (
          <Polyline
            key={`flow-${i}`}
            positions={positions}
            className="route-flow-path"
            pathOptions={{
              color: "#EAFFF0",
              weight: 2,
              opacity: 0.9,
              dashArray: "1 14",
              lineCap: "round",
            }}
          />
        ))}

        {pins.map((pin) => (
          <Marker
            key={pin.key}
            position={[pin.lat, pin.lng]}
            icon={icons.get(pin.key)}
            alt={`${KIND_LABEL[pin.kind]}, ${pin.location}`}
            ref={(marker) => {
              if (marker) markers.current.set(pin.key, marker);
              else markers.current.delete(pin.key);
            }}
          >
            <Popup className="haulr-popup">
              <div className="min-w-[180px]">
                <div className="mb-1 flex items-center gap-2">
                  <span style={{ color: pin.color }}>
                    <EventIcon kind={pin.kind} />
                  </span>
                  <span className="text-sm font-semibold text-white">{KIND_LABEL[pin.kind]}</span>
                </div>
                <div className="text-sm leading-snug text-gray-300">{pin.location}</div>
                <div className="mt-2 font-mono text-xs text-gray">
                  {formatDateTime(pin.start)}
                  {pin.hours != null && ` for ${formatDuration(pin.hours)}`}
                </div>
              </div>
            </Popup>
          </Marker>
        ))}

        <MapBounds routeGeometry={routeGeometry} pins={pins} />
        <FitRouteControl routeGeometry={routeGeometry} pins={pins} />
        <ScaleControl />
        <FocusPin focus={focus} markers={markers} />
      </MapContainer>

      <MapLegend pins={pins} />
    </div>
  );
}
