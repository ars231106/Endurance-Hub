# EnduranceHub

[![CI](https://github.com/ars231106/Endurance-Hub/actions/workflows/ci.yml/badge.svg)](https://github.com/ars231106/Endurance-Hub/actions/workflows/ci.yml)

**Live demo:** [endurancehub-dyq3.onrender.com](https://endurancehub-dyq3.onrender.com) · **Design and trade-offs:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)

> Hosted on a free tier that sleeps when idle — the first request may take up to a minute to wake.

An endurance training analytics platform for runners, cyclists and endurance athletes. Log workouts, track weekly training load, monitor streaks and break personal records — inspired by Strava and Runna, built from scratch.

## Features

- **JWT authentication** — register/login with bcrypt-hashed passwords and signed, expiring tokens
- **Email OTP verification** — 6-digit codes with expiry, attempt limits and resend cooldown; SMTP-ready, console fallback in dev
- **Account deletion with grace period** — password-confirmed soft delete, 5-day cancellation window, automatic purge of all user data
- **28 sports across 4 categories** — distance sports (run, ride, swim, row, hike, walk) record kilometres; strength work, team/racket sports and classes are logged with duration and effort only
- **Activity logging** — full CRUD for workouts (type, distance, duration, RPE, date, notes), strictly scoped to the logged-in user
- **GPX and FIT import** — upload the file a watch recorded; it is read in the background, and the same session uploaded twice, even as GPX and then FIT, is saved once
- **Per-sport weekly goals** — a target per sport, in km for distance sports and minutes for everything else
- **Analytics engine** — weekly mileage, session-RPE training load, average pace, personal records, streak tracking
- **Training status** — acute:chronic workload ratio, Foster monotony and strain, computed from logged load with no sensors required
- **Race predictions** — expected 5K, 10K, half-marathon and marathon times
- **Estimated RPE** — suggests an effort score two ways: from average heart rate (Karvonen heart-rate reserve, for any sport) or from pace against an estimated threshold pace (all six distance sports)
- **Wearable-friendly** — optional heart-rate profile (birth year, resting HR, max HR) and per-session average HR
- **Dashboard** — responsive React app with live stats, a 4, 8 or 12-week training chart, inline editing and dark mode

## Tech stack

| Layer | Technology |
|---|---|
| API | FastAPI (Python) |
| Database | PostgreSQL |
| Cache | Redis: analytics cache, rate limits, token revocation. Optional — the app runs without it |
| ORM | SQLAlchemy 2, with Alembic migrations |
| Validation | Pydantic v2 |
| Auth | JWT (PyJWT) + bcrypt |
| Frontend | React + TypeScript + Chart.js, built with Vite |
| Hosting | Docker on Render, PostgreSQL on Neon |

## Architecture

```
Client (frontend/, React + TypeScript)
   ↓ HTTP + JWT
FastAPI routers        (app/api)              endpoints only
   ↓ validated by Pydantic schemas (app/schemas)
Services               (app/services)         one use case each: log a session, import a file
   ↓                          ↘
Unit of Work           (app/unit_of_work.py)   Domain  (app/domain)
   commits once, then announces                sports, load metrics, pacing, RPE, streaks:
   what changed                                plain Python, no framework or database
   ↓                          ↘
Repositories           (app/repositories)      Observers (app/services/observers.py)
   every query on activities                   clear the cached analytics
   and import jobs                             ↓
   ↓                                           Redis (optional)
SQLAlchemy models      (app/models)
   ↓
PostgreSQL             (app/databases)        engine, sessions, Alembic migrations
```

Authentication is dependency-injected: any endpoint adds `Depends(get_current_user)` and receives the verified `User` object, or the request is rejected with 401 before the endpoint body runs.

## Getting started

### 1. Database

Install PostgreSQL and create a database named `endurancehub`.

### 2. Backend

```bash
cd backend
python -m venv venv
venv\Scripts\activate        # Windows
pip install -r requirements.txt

# No manual migrations needed - the app applies pending Alembic
# migrations itself at startup (see app/databases/migrations.py).

uvicorn app.main:app --reload
```

API runs at `http://localhost:8000` — interactive docs at `http://localhost:8000/docs` (local only; switched off in production).

Configuration is via environment variables (sensible dev defaults are built in):

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string |
| `SECRET_KEY` | JWT signing key — **always override in production** |
| `REDIS_URL` | Optional. Unset = no cache, rate limits kept per process, and a logged-out access token works until it expires |
| `SMTP_HOST` / `SMTP_USER` / `SMTP_PASS` / `SMTP_PORT` | Optional. Set all three (e.g. Gmail + app password) to send real OTP emails; unset = codes print to the server console, except in production |

The easiest way to set these: copy `backend/.env.example` to `backend/.env` and fill it in — it loads automatically at startup and is gitignored.

### 3. Frontend

Needs Node (version in `frontend/.nvmrc`).

```bash
cd frontend
npm ci
npm run build        # writes frontend/dist
```

Start the API after building, then open **http://localhost:8000** — FastAPI serves the built frontend itself. While working on the frontend, `npm run dev` gives live reload on `http://localhost:5173` and passes API calls to port 8000.

Don't open the HTML as a file. A `file://` page has no real origin, so the browser's password manager won't offer to save credentials and OAuth redirects are rejected. Served over `http://localhost` the app is a proper origin, and frontend and API are same-origin (no CORS at all).

### 4. Tests

```bash
cd backend
pip install -r requirements-dev.txt
pytest -v          # full suite against a throwaway database
ruff check .       # linting

cd ../frontend
npm run typecheck
npm run lint
npm test
```

The suite covers registration and OTP verification, login and token auth, activity CRUD, the sport taxonomy's validation rules, every analytics endpoint, account deletion, and — most importantly — that one user can neither read nor modify another's activities.

`smoke_test.py` still exists for hitting a *running* server end to end, but `pytest` is the suite CI runs.

## CI/CD

Every push and pull request runs [GitHub Actions](.github/workflows/ci.yml): linting, the test suite on both SQLite and PostgreSQL 16, frontend type check, lint, tests and build, and a Docker build that must answer `/health` and serve the frontend before the job passes.

Merging to `main` deploys automatically. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## API reference

| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/register` | — | Create an account (unverified) + send OTP |
| POST | `/verify-email` | — | Submit OTP; returns a JWT on success |
| POST | `/resend-otp` | — | Re-send the code (60s cooldown) |
| POST | `/login` | — | Exchange credentials for a JWT (verified accounts only) |
| POST | `/refresh` | — | Exchange a refresh token for a new pair |
| POST | `/logout` | ✓ | End this session |
| POST | `/logout-all` | ✓ | End every session on the account |
| POST | `/forgot-password` | — | Start a password reset by email |
| POST | `/reset-password` | — | Finish it with a new password |
| POST | `/me/change-password` | ✓ | Change password while signed in |
| GET | `/me/export` | ✓ | Download everything stored about the account |
| GET | `/me` | ✓ | Current user profile |
| PUT | `/me/profile` | ✓ | Update heart-rate profile (birth year, resting HR, max HR) |
| POST | `/me/delete` | ✓ | Schedule account deletion (password confirm, 5-day grace) |
| POST | `/me/cancel-deletion` | ✓ | Cancel a scheduled deletion |
| POST | `/activities` | ✓ | Log a workout |
| POST | `/activities/import` | ✓ | Upload a GPX or FIT file; answers with a job |
| GET | `/activities/import/{id}` | ✓ | How that import went |
| POST | `/activities/suggest-rpe` | ✓ | Suggest an effort score from heart rate or pace |
| GET | `/activities` | ✓ | List workouts (paginated, newest first) |
| GET | `/activities/{id}` | ✓ | Single workout |
| PUT | `/activities/{id}` | ✓ | Partial update |
| DELETE | `/activities/{id}` | ✓ | Delete |
| GET | `/analytics/summary` | ✓ | Totals, average pace, average RPE |
| GET | `/analytics/weekly` | ✓ | Per-week distance + training load |
| GET | `/analytics/records` | ✓ | Personal records |
| GET | `/analytics/streak` | ✓ | Current + longest daily streak |
| GET | `/analytics/by-sport` | ✓ | Totals grouped by sport |
| GET | `/analytics/load-metrics` | ✓ | ACWR, Foster monotony, strain, 28-day load series |
| GET | `/analytics/thresholds` | ✓ | Estimated threshold pace per distance sport |
| GET | `/analytics/race-predictions` | ✓ | Expected 5K to marathon times |
| GET | `/health` | — | Liveness probe |

## Roadmap

What is done, what is left and why: [docs/ROADMAP.md](docs/ROADMAP.md).
