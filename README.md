<div align="center">

# HAULR

**"The open road, planned to the minute."**

[![React](https://img.shields.io/badge/React-19-blue?style=flat-square&logo=react)](https://react.dev/)
[![Django](https://img.shields.io/badge/Django-6-092E20?style=flat-square&logo=django)](https://www.djangoproject.com/)
[![Supabase](https://img.shields.io/badge/Supabase-DB-3ECF8E?style=flat-square&logo=supabase)](https://supabase.com/)
[![Gemini](https://img.shields.io/badge/AI-Gemini_2.5_Flash-orange?style=flat-square&logo=google)](https://ai.google.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-blue?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org)

[![CI](https://github.com/Xoxomayieh/hannah-project/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/Xoxomayieh/hannah-project/actions/workflows/ci.yml)

An **AI-Powered HOS Trip Planner & ELD Log Generator** for U.S. truck drivers

### [Try the live app →](https://hannah-project-seven.vercel.app/)

[Overview](#overview) • [Screenshots](#screenshots) • [Features](#features) • [Architecture](#architecture) • [Getting Started](#getting-started)

</div>

## Overview

**HAULR** is a specialized single-page web app built to solve a critical compliance challenge for property-carrying truck drivers. Navigating multi-day trips requires simultaneously satisfying four interlocking federal limits (49 CFR Part 395). 

With HAULR, a driver (or dispatcher) simply inputs their current location, pickup, dropoff, and current cycle hours used. The system instantly returns:
1. **An interactive route map**, fully annotated with precise stops for rests, 30-min breaks, and fuel.
2. **Turn-by-turn directions** for each leg.
3. **Auto-drawn daily log sheets**, one per day, that follow the paper log grid.
4. **A compliance check** showing how close the trip comes to each limit.
5. An **AI Copilot ("Rig")** that guides the user, answers compliance questions via RAG, and can even operate the app itself via text commands.

The look is called "Night Haul": a black canvas, clear type, and green accents, like a dashboard at night.

## Screenshots

**A planned trip, with every stop on the map and the timeline**

![A Los Angeles to Phoenix to Dallas trip in HAULR, with a day-by-day duty timeline, a list of stops and a route map](docs/screenshots/trip.jpg)

| Daily log sheet, ready to download as a PDF | Home screen |
|---|---|
| ![A driver's daily log sheet drawn by HAULR, with the 24-hour duty grid filled in](docs/screenshots/logs.jpg) | ![HAULR home screen with the headline The open road, planned to the minute](docs/screenshots/hero.jpg) |

The trip shown is example data.

## Features

- **Interactive Route Mapping**: OpenStreetMap tiles with a night filter, no API key needed. Click a stop in the timeline to find it on the map.
- **HOS Trip Engine**: A deterministic scheduler for the 11-hour driving limit, 14-hour window, 30-minute break and 70-hour/8-day cycle. A separate auditor replays every finished schedule against the same rules, and the tests run both over 2,000 random trips.
- **Scroll-Driven Cinematic Hero**: An immersive video-to-website experience scrubbing seamlessly through a trucking journey as you scroll down to the dispatch form.
- **Auto-Generated Daily Logs**: SVG log sheets with grid, remarks, totals and recap. Add carrier and truck details once, then export the whole trip as a letter-size PDF.
- **Shareable Trips**: Every saved plan has a link (`/?trip=...`) that reopens it.
- **Rig - AI Copilot**: Powered by **Gemini 2.5 Flash** and **LangGraph**, Rig offers dynamic agentic control of the trip planner and RAG-based FMCSA guidance with accurate citations.

## Architecture

The system utilizes a modern, serverless architecture carefully selected for performance and zero-cost hosting.

- **Frontend:** Built with React 19, Vite, and TypeScript. Implements absolute-positioned canvas rendering and GSAP-driven scroll scrubbing. Hosted entirely as a static site on Vercel.
- **Backend:** A Django 6 API using Django Rest Framework (DRF), running in serverless mode on Vercel Python runtimes. The HOS Trip Engine is structured as a pure Python module independent of Django requests.
- **AI & RAG:** Built on LangChain/LangGraph in Python. Uses `gemini-2.5-flash` for tool calling (set `GEMINI_CHAT_MODEL` to change it) and `gemini-embedding-001` (at 768 dimensions) for efficient RAG against the FMCSA handbook.
- **Database:** Supabase Postgres extended with `pgvector` for similarity search, holding trips, chat threads and the document index. PDFs are made in the browser and never uploaded.

> [!TIP]
> The database uses a PostgresSaver LangGraph checkpointer. Threads survive serverless cold starts efficiently without requiring long-lived memory instances!

## Getting Started

### Prerequisites

- [Node.js (LTS)](https://nodejs.org/)
- [Python 3.12+](https://www.python.org/)
- [Supabase CLI](https://supabase.com/docs/guides/cli) (optional, for local DB development)
- A Google Gemini API key

### Installation

1. **Clone the repository**

   ```bash
   git clone https://github.com/Xoxomayieh/hannah-project.git
   cd hannah-project
   ```

2. **Set up the Backend**

   ```bash
   cd backend
   python -m venv .venv
   source .venv/bin/activate  # On Windows: .venv\Scripts\activate
   pip install -r requirements-dev.txt
   cp .env.example .env       # planning works with it empty; Rig needs Gemini and Postgres
   python manage.py migrate
   ```

3. **Set up the Frontend**

   ```bash
   cd ../frontend
   npm install
   ```
   No configuration is needed locally. Optional variables: `VITE_API_URL` (API on another origin), `VITE_MAP_TILE_URL` and `VITE_MAP_ATTRIBUTION` (another tile provider).

### Running the App Locally

1. **Start the Django Backend**

   ```bash
   cd backend
   python manage.py runserver
   ```

2. **Start the Vite Frontend**

   ```bash
   cd frontend
   npm run dev
   ```

The application will be accessible locally at `http://localhost:5173`. Scroll down from the cinematic hero to begin planning your first haul!

## Tests

```bash
cd backend && python -m pytest hos_engine && python manage.py test
cd frontend && npm test && npm run test:e2e && npm run build   # e2e needs Chrome installed
```

## Deploying

- Set `SECRET_KEY` and `DATABASE_URL`, then run `python manage.py migrate` yourself: Vercel doesn't run it. Without it trips still plan, but aren't saved or shareable. On Postgres it also creates the `documents` table Rig searches (needs pgvector).
- The API accepts same-origin requests only. If the frontend is hosted elsewhere, set `CORS_ALLOWED_ORIGINS`.
- For Rig, run `python manage.py ingest_docs` once with `GEMINI_API_KEY` set. After editing `backend/docs/`, run `python manage.py ingest_docs` so Rig sees the change.
- Photon, OSRM and OpenStreetMap tiles are free public services with fair-use limits. Use paid or self-hosted versions for real traffic.

## Planning Assumptions

Property-carrying driver, 70 hours/8 days, no adverse conditions, fuel at least every 1,000 miles, one hour each for pickup and dropoff, and a 30-minute pre-trip inspection each shift. The driver starts rested, and prior cycle hours don't roll off mid-trip. If under two hours of driving are left on the cycle, the plan takes the 34-hour restart before moving. Rests are lengthened when clocks go forward; when they go back, the 24-hour log can't show the repeated hour, so the app shows a warning instead. Routing uses general road data, not truck restrictions. HAULR is a planning aid, not a certified ELD.

## Credits

Designed and built by [Hannah Mariel Tamayo](https://hmtamayo.vercel.app/).

Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors. Town names from [GeoNames](https://www.geonames.org), CC BY 4.0.
