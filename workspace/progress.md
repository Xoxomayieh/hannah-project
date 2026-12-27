# Progress

## 2026-12-23

Done
- HOS engine, auditor, planning API, saved and shareable trips
- Results screen: timeline, directions, compliance, map focus
- Log sheets: details form, multi-page PDF
- Rig: confirm, plan, open a log day, download logs
- Fixes from an independent review: dates, Edit, gestures, reduced motion, log-sheet details prompt, clock changes
- Tests for engine, API, assistant and log sheets; CI workflow

To do
- Run `python manage.py migrate` and `python manage.py ingest_docs` against production
- Rig's daily message cap is counted per server instance; move it to a shared cache before opening Rig to the public
- Try Rig with real Gemini and Supabase credentials; so far it has only run against a scripted model
