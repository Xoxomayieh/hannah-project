"""
Offline gazetteer of ~20k US and Canadian towns.

Log-sheet remarks need "the name of the city, town, or village, and State
abbreviation" at every duty change (FMCSA guide p. 17). Looking those up
against a local index is instant and deterministic, where a public
reverse-geocoder costs about a second per stop and can fail mid-plan.

Data: GeoNames cities1000 (https://www.geonames.org), CC BY 4.0. Columns:
name, state, lat, lng, population, IANA time zone.
"""

import difflib
import gzip
import math
from collections import defaultdict
from functools import lru_cache
from pathlib import Path
from typing import NamedTuple, Optional

DATA_FILE = Path(__file__).resolve().parent / "data" / "places.tsv.gz"

US_STATES = {
    'Alabama': 'AL', 'Alaska': 'AK', 'Arizona': 'AZ', 'Arkansas': 'AR',
    'California': 'CA', 'Colorado': 'CO', 'Connecticut': 'CT', 'Delaware': 'DE',
    'Florida': 'FL', 'Georgia': 'GA', 'Hawaii': 'HI', 'Idaho': 'ID',
    'Illinois': 'IL', 'Indiana': 'IN', 'Iowa': 'IA', 'Kansas': 'KS',
    'Kentucky': 'KY', 'Louisiana': 'LA', 'Maine': 'ME', 'Maryland': 'MD',
    'Massachusetts': 'MA', 'Michigan': 'MI', 'Minnesota': 'MN', 'Mississippi': 'MS',
    'Missouri': 'MO', 'Montana': 'MT', 'Nebraska': 'NE', 'Nevada': 'NV',
    'New Hampshire': 'NH', 'New Jersey': 'NJ', 'New Mexico': 'NM', 'New York': 'NY',
    'North Carolina': 'NC', 'North Dakota': 'ND', 'Ohio': 'OH', 'Oklahoma': 'OK',
    'Oregon': 'OR', 'Pennsylvania': 'PA', 'Rhode Island': 'RI', 'South Carolina': 'SC',
    'South Dakota': 'SD', 'Tennessee': 'TN', 'Texas': 'TX', 'Utah': 'UT',
    'Vermont': 'VT', 'Virginia': 'VA', 'Washington': 'WA', 'West Virginia': 'WV',
    'Wisconsin': 'WI', 'Wyoming': 'WY', 'District of Columbia': 'DC',
}
_STATE_BY_NAME = {name.lower(): abbr for name, abbr in US_STATES.items()}


class Place(NamedTuple):
    name: str
    state: str
    lat: float
    lng: float
    population: int
    timezone: str

    @property
    def label(self) -> str:
        return f"{self.name}, {self.state}"


@lru_cache(maxsize=1)
def _index():
    """Load once per process: a 1-degree grid plus a (name, state) lookup."""
    grid = defaultdict(list)
    by_name = {}
    with gzip.open(DATA_FILE, "rt", encoding="utf-8") as fh:
        for line in fh:
            name, state, lat, lng, pop, tz = line.rstrip("\n").split("\t")
            place = Place(name, state, float(lat), float(lng), int(pop or 0), tz)
            grid[(math.floor(place.lat), math.floor(place.lng))].append(place)
            key = (_normalize(name), state)
            if key not in by_name or by_name[key].population < place.population:
                by_name[key] = place
    return grid, by_name


def _normalize(name: str) -> str:
    name = " ".join(name.lower().replace(".", "").split())
    if name.startswith("saint "):
        name = "st " + name[6:]
    return name


def nearest_place(lat: float, lng: float) -> Optional[Place]:
    """Closest town within roughly a degree or two, or None (open ocean, abroad)."""
    grid, _ = _index()
    row, col = math.floor(lat), math.floor(lng)
    lng_scale = math.cos(math.radians(lat))
    for radius in (1, 2):
        candidates = [
            place
            for r in range(row - radius, row + radius + 1)
            for c in range(col - radius, col + radius + 1)
            for place in grid.get((r, c), ())
        ]
        if candidates:
            return min(
                candidates,
                key=lambda p: (p.lat - lat) ** 2 + ((p.lng - lng) * lng_scale) ** 2,
            )
    return None


_NICKNAMES = {
    "nyc": "New York, NY", "la": "Los Angeles, CA", "sf": "San Francisco, CA",
    "dc": "Washington, DC", "washington dc": "Washington, DC",
    "vegas": "Las Vegas, NV", "philly": "Philadelphia, PA",
}


def _split_city_state(query: str) -> Optional[tuple]:
    parts = [p.strip() for p in query.split(",")]
    if len(parts) == 3 and parts[2].lower() in {"us", "usa", "united states"}:
        parts.pop()
    if len(parts) != 2 or not all(parts):
        return None
    return _normalize(parts[0]), _STATE_BY_NAME.get(parts[1].lower(), parts[1].upper())


def find_city(query: str) -> Optional[Place]:
    """
    Resolve "City, ST", "City, State", a nickname, or a city name on its own
    when one city clearly owns it ("Chicago", but not "Springfield").
    """
    query = _NICKNAMES.get(_normalize(query), query)
    _, by_name = _index()
    city_state = _split_city_state(query)
    if city_state:
        name, state = city_state
        return by_name.get((name, state)) or by_name.get((f"{name} city", state))

    name = _normalize(query)
    matches = sorted(
        (p for (n, _), p in by_name.items() if n in (name, f"{name} city")),
        key=lambda p: -p.population,
    )
    if not matches or matches[0].population < 100_000:
        return None
    if len(matches) > 1 and matches[1].population * 4 > matches[0].population:
        return None
    return matches[0]


def find_misspelled_city(query: str) -> Optional[Place]:
    """Closest town for a "City, ST" typo such as "Dalas, TX"."""
    city_state = _split_city_state(query)
    if not city_state:
        return None
    name, state = city_state
    _, by_name = _index()
    names = [n for n, s in by_name if s == state and n[0] == name[0]]
    close = difflib.get_close_matches(name, names, n=1, cutoff=0.88)
    return by_name[(close[0], state)] if close else None
