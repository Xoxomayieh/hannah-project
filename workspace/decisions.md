# Decisions

Earlier entries are in git history (`git show 5551ddf:workspace/decisions.md`) and still stand unless noted here.

## 2026-12-23

- **Times are wall-clock at the trip's origin.** The FMCSA guide (p. 16) wants logs in home-terminal time. The API sends times without an offset plus a `timezone` name; the frontend never converts them.
- **Schedule in whole minutes.** Avoids float drift at limit boundaries.
- **Compliance comes from a separate auditor** (`hos_engine/audit.py`) that replays the finished timeline and reports the peak against each limit. The engine doesn't grade its own work.
- **Any 30 minutes not driving satisfies the break**, so pickup and fuel count (guide p. 10).
- **City names resolve offline** from GeoNames. Remarks need a town and state at every duty change, and a public reverse-geocoder took about a second per stop.
- **Photon answers must resemble the question.** It returns a match for any text, including nonsense.
- **OpenStreetMap tiles with a CSS night filter replace CARTO**, whose tiles now read "API KEY REQUIRED".
- **Log sheets never invent details.** Carrier, truck and shipping fields stay blank until the driver fills them in; they live in that browser only.
- **A nearly spent cycle restarts before the truck moves.** Under two hours of usable driving isn't worth a restart down the road.
- **Time off is measured in real hours**, so a spring clock change can't shorten a 10-hour rest. The autumn repeated hour can't be drawn on a 24-hour log; the Compliance tab warns instead.
- **`documents` is created by a migration** (it was a hand-run SQL guide). Skipped off Postgres or without pgvector.
- **Browser tests mock the API**, so they run without a backend or network.
- **Trips are shared by random `public_id`.** Sequential ids would let anyone browse trips.
- **Rig confirms with LangGraph `interrupt()`** and returns plans as tool artifacts, keeping route geometry out of the prompt.
- **CORS is same-origin in production** unless `CORS_ALLOWED_ORIGINS` is set.
