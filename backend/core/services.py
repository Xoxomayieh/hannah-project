"""Outside-world lookups: geocoding (Photon) and truck routing (OSRM)."""

import difflib
import logging
import math
import re
import time
from functools import lru_cache
from typing import List, Optional, Sequence

import httpx

from .places import US_STATES, find_city, find_misspelled_city, nearest_place

logger = logging.getLogger(__name__)

PHOTON_URL = "https://photon.komoot.io/api/"
OSRM_URL = "https://router.project-osrm.org/route/v1/driving/"
HEADERS = {"User-Agent": "HAULR-TripPlanner/1.0"}

MILES_PER_METER = 0.000621371
# OSRM snaps every point to the closest road, however far away. Beyond this the
# "route" would start somewhere the driver never asked for.
MAX_SNAP_METERS = 25_000


class ServiceUnavailable(Exception):
    """An upstream provider failed; retrying later may work."""


class NoRoute(Exception):
    """The provider answered, but there is no drivable route."""


# ---------------------------------------------------------------------------
# Geocoding
# ---------------------------------------------------------------------------

def geocode(query: str) -> Optional[dict]:
    """
    Resolve free text to {"label", "lat", "lng"}, or None if nothing matches.

    Cities are answered from the offline gazetteer; street addresses and
    everything else go to Photon. Photon always returns *something*, so its
    answer only counts if it resembles the question.
    """
    query = (query or "").strip()
    if not query:
        return None
    city = find_city(query)
    if city:
        return _city_result(city)
    results = [r for r in _photon_search(query, 5) if _resembles(query, r)]
    # A small town the gazetteer lacks beats a spelling guess; the guess beats
    # a street address that merely contains the typo.
    asked = query.split(",")[0].strip().lower()
    exact = next((r for r in results if r["label"].split(",")[0].lower() == asked), None)
    if not exact and (city := find_misspelled_city(query)):
        return _city_result(city)
    best = exact or (results[0] if results else None)
    return best and {k: best[k] for k in ("label", "lat", "lng")}


def _city_result(city) -> dict:
    return {"label": city.label, "lat": city.lat, "lng": city.lng}


def _words(text: str) -> List[str]:
    return re.findall(r"[^\W_]{3,}", text.lower().replace("'", ""))


def _resembles(query: str, result: dict) -> bool:
    """At least half the words asked for appear, give or take a typo."""
    asked, found = _words(query), _words(result["text"])
    hits = sum(bool(difflib.get_close_matches(w, found, n=1, cutoff=0.8)) for w in asked)
    return hits * 2 >= len(asked)


def geocode_suggest(query: str, limit: int = 5) -> List[dict]:
    """Autocomplete suggestions. Never raises: no suggestions beats an error."""
    query = (query or "").strip()
    if len(query) < 2:
        return []
    city = find_city(query)
    results = [_city_result(city)] if city else []
    try:
        results += [{k: r[k] for k in ("label", "lat", "lng")} for r in _photon_search(query, limit)]
    except ServiceUnavailable:
        pass
    return list({r["label"]: r for r in reversed(results)}.values())[::-1][:limit]


def reverse_geocode(lat: float, lng: float) -> str:
    """Nearest "City, ST" for a log-sheet remark."""
    place = nearest_place(lat, lng)
    return place.label if place else f"{lat:.4f}, {lng:.4f}"


def timezone_at(lat: float, lng: float, default: str = "America/Chicago") -> str:
    place = nearest_place(lat, lng)
    return place.timezone if place else default


def _photon_label(props: dict) -> str:
    """Human-readable "Street, City, ST" label from a Photon feature."""
    housenumber, street, name = props.get('housenumber'), props.get('street'), props.get('name')
    # County is a last resort for streets and never used for places: a city
    # result shouldn't read "Chicago, Cook County".
    city = props.get('city') or props.get('town') or props.get('village')
    state, country = props.get('state'), props.get('country')

    if street:
        primary = f"{housenumber} {street}" if housenumber else street
        locality = city or props.get('county')
    else:
        primary, locality = name, city

    tail = US_STATES.get(state, state) or (country if country != 'United States' else None)
    parts = [p for p in (primary, locality, tail) if p] or [p for p in (name, country) if p]
    return ", ".join(dict.fromkeys(parts))


def _photon_search(query: str, limit: int) -> List[dict]:
    """Photon lookup, US results first, de-duplicated by label. One retry."""
    # Over-fetch so re-ranking and de-duplication still leave `limit` results.
    params = {"q": query, "limit": max(limit * 2, 8), "lang": "en"}
    for attempt in range(2):
        try:
            response = httpx.get(PHOTON_URL, params=params, headers=HEADERS, timeout=6.0)
            response.raise_for_status()
            features = response.json().get('features', [])
            break
        except (httpx.HTTPError, ValueError) as exc:
            if attempt:
                logger.warning("Photon lookup failed: %s", exc)
                raise ServiceUnavailable("Location search isn't responding.") from exc
            time.sleep(0.3)

    # Stable sort keeps Photon's own ranking within each group.
    features.sort(key=lambda f: f.get('properties', {}).get('countrycode') != 'US')
    results = {}
    for feature in features:
        props = feature.get('properties', {})
        label = _photon_label(props)
        lng, lat = feature['geometry']['coordinates'][:2]
        if label:
            results.setdefault(label, {
                "label": label, "lat": lat, "lng": lng,
                "text": " ".join(str(v) for v in props.values()),
            })
    return list(results.values())[:limit]


# ---------------------------------------------------------------------------
# Routing
# ---------------------------------------------------------------------------

def get_route(points: Sequence[tuple]) -> List[dict]:
    """
    Route through `points` [(lat, lng), ...] in one request.

    Returns one dict per leg: distance_miles, duration_hours, geometry (full
    resolution GeoJSON) and directions.
    """
    return _route_cached(tuple((round(lat, 5), round(lng, 5)) for lat, lng in points))


@lru_cache(maxsize=32)
def _route_cached(points: tuple) -> List[dict]:
    path = ";".join(f"{lng},{lat}" for lat, lng in points)
    params = {"overview": "false", "geometries": "polyline6", "steps": "true"}
    data = None
    for attempt in range(2):
        try:
            response = httpx.get(OSRM_URL + path, params=params, headers=HEADERS, timeout=25.0)
            # OSRM reports NoRoute as HTTP 400 with a JSON body.
            if response.status_code != 400:
                response.raise_for_status()
            data = response.json()
            break
        except (httpx.HTTPError, ValueError) as exc:
            if attempt:
                logger.warning("OSRM request failed: %s", exc)
                raise ServiceUnavailable("The routing service isn't responding.") from exc
            time.sleep(0.5)

    if data.get('code') != 'Ok':
        raise NoRoute()
    if any(w.get('distance', 0) > MAX_SNAP_METERS for w in data['waypoints']):
        raise NoRoute()

    return [
        {
            "distance_miles": leg['distance'] * MILES_PER_METER,
            "duration_hours": leg['duration'] / 3600.0,
            "geometry": {"type": "LineString", "coordinates": _join_steps(leg['steps'])},
            "directions": build_directions(leg['steps']),
        }
        for leg in data['routes'][0]['legs']
    ]


def _join_steps(steps: list) -> list:
    coords = []
    for step in steps:
        for point in _decode_polyline(step['geometry']):
            if not coords or coords[-1] != point:
                coords.append(point)
    return coords


def _decode_polyline(encoded: str) -> list:
    """polyline6 text to [lng, lat] pairs. A fraction of the size of GeoJSON."""
    deltas, value, shift = [], 0, 0
    for char in encoded:
        chunk = ord(char) - 63
        value |= (chunk & 0x1F) << shift
        shift += 5
        if chunk < 0x20:
            deltas.append(~(value >> 1) if value & 1 else value >> 1)
            value = shift = 0
    points, lat, lng = [], 0, 0
    for d_lat, d_lng in zip(deltas[::2], deltas[1::2]):
        lat, lng = lat + d_lat, lng + d_lng
        points.append([lng / 1e6, lat / 1e6])
    return points


def simplify_line(coords: list, tolerance: float = 0.0004) -> list:
    """
    Douglas-Peucker, iterative. The default tolerance (~40 m) is invisible on
    the trip map and shrinks a cross-country route by roughly 90%.
    """
    if len(coords) < 3:
        return coords
    keep = {0, len(coords) - 1}
    stack = [(0, len(coords) - 1)]
    while stack:
        first, last = stack.pop()
        (x1, y1), (x2, y2) = coords[first], coords[last]
        dx, dy = x2 - x1, y2 - y1
        length_sq = dx * dx + dy * dy
        worst, worst_i = 0.0, None
        for i in range(first + 1, last):
            px, py = coords[i][0] - x1, coords[i][1] - y1
            t = max(0.0, min(1.0, (px * dx + py * dy) / length_sq)) if length_sq else 0.0
            dist = math.hypot(px - t * dx, py - t * dy)
            if dist > worst:
                worst, worst_i = dist, i
        if worst > tolerance:
            keep.add(worst_i)
            stack += [(first, worst_i), (worst_i, last)]
    return [coords[i] for i in sorted(keep)]


# ---------------------------------------------------------------------------
# Turn-by-turn directions
# ---------------------------------------------------------------------------

def build_directions(steps: list) -> List[dict]:
    """
    Condense OSRM steps into the turns a driver acts on.

    OSRM emits a step whenever a highway's *name* changes, even with nothing to
    do. Those are folded into the previous instruction's mileage.
    """
    result: List[dict] = []
    for step in steps:
        maneuver = step['maneuver']
        kind, modifier = maneuver['type'], maneuver.get('modifier', '')
        miles = step['distance'] * MILES_PER_METER
        going_straight = modifier in ('', 'straight', 'slight left', 'slight right')
        silent = (
            kind == 'notification'
            or (kind in ('new name', 'continue') and going_straight)
            # Driveway-scale wiggles at the very end of a leg.
            or (kind == 'turn' and not _road(step) and miles < 0.1)
        )
        if silent and result:
            result[-1]['miles'] += miles
            # Unnamed ramps take the name of the road they lead onto.
            if result[-1]['road'] is None and _road(step):
                result[-1]['road'] = _road(step)
                result[-1]['text'] += f" onto {_road(step)}"
            continue
        text = _instruction(kind, modifier, step)
        if kind == 'fork' and result and _road(step) and result[-1]['road'] == _road(step):
            text = text.replace(' at the fork onto ', ' to stay on ')
        result.append({
            "text": text,
            "type": kind,
            "modifier": modifier,
            "road": _road(step),
            "miles": miles,
        })
    return [
        {"text": d["text"], "type": d["type"], "modifier": d["modifier"],
         "miles": round(d["miles"], 1)}
        for d in result
    ]


def _road(step: dict) -> Optional[str]:
    """Route number first ("I 44"), because that is what the signs say."""
    ref = (step.get('ref') or '').replace(';', ' /').strip()
    return ref or step.get('name') or None


def _instruction(kind: str, modifier: str, step: dict) -> str:
    road = _road(step)
    onto = f" onto {road}" if road else ""
    toward = f" toward {step['destinations']}" if step.get('destinations') else ""
    side = 'left' if 'left' in modifier else 'right' if 'right' in modifier else ''

    if kind == 'depart':
        return f"Start on {road}" if road else "Start driving"
    if kind == 'arrive':
        return f"Arrive; destination on the {side}" if side else "Arrive"
    if kind == 'off ramp':
        exit_no = f" {step['exits'].replace(';', ' / ')}" if step.get('exits') else ""
        return f"Take exit{exit_no}{f' on the {side}' if side else ''}{toward or onto}"
    if kind == 'on ramp':
        return f"Take the ramp{f' on the {side}' if side else ''}{toward or onto}"
    if kind == 'merge':
        return f"Merge{f' {side}' if side else ''}{onto}{toward}"
    if kind == 'fork':
        return f"Keep {side or 'straight'} at the fork{onto or toward}"
    if kind in ('roundabout', 'rotary', 'roundabout turn'):
        number = step['maneuver'].get('exit')
        return f"At the roundabout, take exit {number}{onto}" if number else f"Go through the roundabout{onto}"
    if kind in ('exit roundabout', 'exit rotary'):
        return f"Leave the roundabout{onto}"
    if modifier == 'uturn':
        return f"Make a U-turn{onto}"
    if modifier in ('', 'straight'):
        return f"Continue{onto}"
    return f"Turn {modifier}{onto}"
