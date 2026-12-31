# Roadmap

What's left to build, why, and in what order. Status reflects `main`.

Two different goals run through this list and they are **not** the same:

| | Means | Example |
|---|---|---|
| **Design maturity** | the codebase can be reasoned about and extended; patterns have names | Repository + Unit of Work, Strategy for RPE |
| **Production readiness** | it survives real load and can be operated when it doesn't | backups, restore drills, alerting, staging |

They overlap heavily on scale, caching and concurrency — the work that
answers "what happens at 100k users?" is the same work that keeps the
service up. They do **not** overlap on patterns (design-only) or on
operations (production-only). Both matter; neither substitutes.

---

## 1. Fix first

| Item | Status |
|---|---|
| Replace `schema_sync.py` with Alembic; drop startup schema changes | ✅ migrations `0001`–`0005`. `schema_sync` and the startup `create_all` are gone |
| Swap python-jose → PyJWT, passlib → bcrypt directly | ✅ existing tokens and password hashes keep working |
| Short-lived access tokens + rotating refresh | ✅ |
| Rate limiting on login, register, resend-OTP | ✅ custom limiter, Redis-backed with in-process fallback |
| Index `(user_id, date)` on activities | ✅ |

## 2. Concurrency, caching and measurement

**Highest value — these count twice.** Each one answers an interview
question *and* fixes something real.

- [x] **Atomic OTP attempt counter** — `UPDATE ... WHERE attempts < max`
      claims an attempt before the code is compared, so concurrent guesses
      cannot pass the limit. Covered by a Postgres concurrency test.
- [x] **Local day from the browser's time zone** — sent as `X-Timezone`
      and used for streaks, weekly totals, load, thresholds and the default
      activity date. A missing or invalid zone falls back to UTC.
- [ ] **Precomputed weekly aggregates**, written on activity write or
      cached in Redis. Not worth doing yet: under load Postgres sits almost
      idle, and the typical dashboard queries take under 2 ms each.
- [x] **Unique `(user_id, source, external_id)`** so an import retry can't
      duplicate. The id is the start time, so the same run exported as GPX
      and as FIT is recognised too.
- [x] **Locust load test** — `backend/loadtest`. It found requests locking
      up while waiting for database connections; with that fixed, dashboard
      p95 at 20 users went from 13.0 s to 3.2 s. Both were measured on the
      same development PC on 28 December, so compare them only with each
      other; the table under Numbers is from a different machine.

The last one matters more than it looks. "I added caching" is a claim;
"p95 went from X to Y at N concurrent users, measured" is evidence.

## 3. Design refactor

One commit per pattern, so each is reviewable and explicable on its own.

- [x] **Repository + Unit of Work** for activities and imports — those
      services never touch SQLAlchemy and are tested on a dictionary.
      Sign-in still queries directly
- [x] **Pure-Python domain layer**, no FastAPI or SQLAlchemy imports; a
      test fails if one appears
- [x] **Sport registry** with `DistanceActivity` / `DurationActivity`
      subclasses, replacing the `if` chains
- [x] **`Metric` interface + registry** for ACWR, monotony, strain,
      mileage; `/analytics/{name}` resolves through it
- [x] **RPE estimation as Strategy + Chain of Responsibility** — heart-rate
      reserve first, pace threshold as fallback (moved out
      of the frontend, which now asks `/activities/suggest-rpe`)
- [x] **Observers on activity logged / updated / deleted** — they clear
      the cache and count events. Records and streaks need none, because
      they are computed when read
- [x] **Account lifecycle as a State machine** — Unverified → Active →
      PendingDeletion → Purged
- [x] **`Notifier` strategy** (SMTP, HTTPS API, console) and an
      **`OtpPolicy`** object for expiry, attempts, cooldown
- [x] **`TokenService` / `PasswordHasher` interfaces** — each library now
      sits behind one class, so the swap in §1 is unblocked

Honest framing: these improve testability and make the system explicable.
They do not make it handle more traffic. Don't file them under hardening.

## 4. Product surface

- [x] **GPX / FIT upload** parsed in a background job, behind an
      `ActivityImporter` adapter + factory. In-process rather than RQ or
      arq: a queue needs a worker, a second service to pay for. A restart
      loses the file in hand, the job says so, and uploading again is safe
- [ ] **Strava OAuth import with webhooks** — needs a Strava API
      application, which only the owner can register
- [x] Race-time prediction with Riegel, and the injury-risk flag when ACWR
      is above 1.5. No model was trained: there is no data to train one on

## 5. Operations

Nothing here is interesting, all of it is the honest answer when someone
asks what's missing.

- [x] **Tested restore** — the backup workflow restores every dump into an
      empty Postgres and runs the schema check on it, real data included
- [ ] **Staging environment** — described in `render.staging.yaml`, not
      created yet
- [x] **Branch protection** on `main`: all seven CI checks must pass
- [x] **Prometheus-format `/metrics`** with latency histograms per route
- [x] `DATABASE_URL` and `BACKUP_PASSPHRASE` as GitHub secrets; the
      backup runs nightly

## 6. Frontend

- [x] **React + TypeScript**, Vite, Vitest, replacing the single 168 KB
      vanilla-JS file
- [x] Drop CSP `unsafe-inline` once the inline script is gone
- [x] Replace the regex-based CI frontend checks with real tests

The scalability argument here is about the **team**, not the traffic — the
frontend is static files either way, and the React bundle is larger than the
file it replaced. What it bought is tests, modules and types.

---

## Numbers

Measured on 31 December 2026 by the **Load test** workflow, on a GitHub
machine with two workers, as in production. One dashboard is eight requests.
5,000 athletes have 1.2 million sessions. Nothing failed in any run; the
200-user rows are two runs each.

These are not comparable with the 13.0 s and 3.2 s in section 2, which are
before and after one fix on a development PC. The load test only compares
two versions on the same machine.

| Athletes in the database | Cache | Using it at once | Median | p95 | Dashboards/s |
|---|---|---|---|---|---|
| 200 | off | 20 | 32 ms | 74 ms | 10.0 |
| 5,000 | off | 20 | 33 ms | 88 ms | 10.0 |
| 5,000 | on | 20 | 29 ms | 69 ms | 10.0 |
| 5,000 | off | 200 | 4.2 s | 4.6–4.7 s | 35.5 |
| 5,000 | on | 200 | 3.0–3.2 s | 3.7–3.9 s | 40.7 |

- **The amount of data does not matter.** 25 times as many athletes change
  the time by a few milliseconds, because every query starts from an index
  on the user.
- **The cache is a modest help:** about 15% more dashboards per second and a
  p95 about 20% lower, once the workers are saturated. Below that it saves
  milliseconds.
- **So precomputed weekly aggregates stay unbuilt.** A cached answer already
  costs less than a precomputed one would, and it gains 15%. The rest is
  Python handling requests, which more workers fix and aggregates do not.

Render's free instance has a fraction of this CPU, so expect its limit far
below 200 people at once.

| | |
|---|---|
| Upload pipeline | about 32 one-hour GPX files a second (115,000 points/s) |
| Tests | 294 backend, 53 frontend; 91% of backend lines covered |
| CI | about 2 minutes from push to verdict |
| API endpoints | 32 |

## Known gaps carried deliberately

- No point-in-time recovery (Neon free tier); nightly `pg_dump` instead
- No staging environment yet
- `/thresholds` and `/race-predictions` materialise rows in Python, bounded to one sport family
  inside a 90-day window
- A restart loses an import that is being read at that moment
- Migrations run on every instance boot — correct at one instance, wrong at
  scale
