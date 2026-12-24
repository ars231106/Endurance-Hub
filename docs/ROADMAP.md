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
| Replace `schema_sync.py` with Alembic; drop startup schema changes | ✅ migrations `0001`–`0003`. `schema_sync` survives as a fallback only — removing it is still open |
| Swap python-jose → PyJWT, passlib → bcrypt/Argon2 directly (pwdlib) | ❌ do this *after* the `TokenService`/`PasswordHasher` interfaces below; then it's a one-class change |
| Short-lived access tokens + rotating refresh | ✅ |
| Rate limiting on login, register, resend-OTP | ✅ custom limiter, Redis-backed with in-process fallback |
| Index `(user_id, date)` on activities | ✅ |

## 2. Concurrency, caching and measurement

**Highest value — these count twice.** Each one answers an interview
question *and* fixes something real.

- [ ] **Atomic OTP attempt counter** — `UPDATE ... WHERE attempts < max`.
      Currently read-modify-write, so two concurrent attempts can both pass
      the limit check. A live bug.
- [ ] **Row lock or compare-and-set on the personal-record race** — two
      activities finishing together can both claim a PR.
- [ ] **Per-user time zone** so streaks use the user's local day. Streaks
      are computed in UTC today, so anyone outside UTC gets a wrong answer
      around midnight. A live bug.
- [ ] **Precomputed weekly aggregates**, written on activity write or
      cached in Redis.
- [ ] **Unique `(source, external_id)`** so an import retry can't
      duplicate.
- [ ] **Locust load test**: p95 before the caching change, and after.

The last one matters more than it looks. "I added caching" is a claim;
"p95 went from X to Y at N concurrent users, measured" is evidence — and
it's the number the resume bullet is currently missing.

## 3. Design refactor

One commit per pattern, so each is reviewable and explicable on its own.

- [ ] **Repository + Unit of Work** — services never touch SQLAlchemy;
      tests use in-memory repositories
- [ ] **Pure-Python domain layer**, no FastAPI or SQLAlchemy imports
- [ ] **Sport registry** with `DistanceActivity` / `DurationActivity`
      subclasses, replacing the `if` chains
- [ ] **`Metric` interface + registry** for ACWR, monotony, strain,
      mileage; `/analytics/{name}` resolves through it
- [ ] **RPE estimation as Strategy + Chain of Responsibility** — heart-rate
      reserve first, pace threshold as fallback (this logic already exists
      in the frontend and belongs in the domain layer)
- [ ] **Observers on activity logged / updated / deleted** — personal
      records, goals, streaks, cache invalidation
- [ ] **Account lifecycle as a State machine** — Unverified → Active →
      PendingDeletion → Purged
- [ ] **`Notifier` strategy** (SMTP, HTTPS API, console) and an
      **`OtpPolicy`** object for expiry, attempts, cooldown
- [ ] **`TokenService` / `PasswordHasher` interfaces** — do this one first;
      it makes the library swap in §1 trivial

Honest framing: these improve testability and make the system explicable.
They do not make it handle more traffic. Don't file them under hardening.

## 4. Product surface

- [ ] **GPX / FIT upload** parsed in a background job (RQ or arq), behind
      an `ActivityImporter` adapter + factory
- [ ] **Strava OAuth import with webhooks**
- [ ] Optional ML: race-time prediction with Riegel as the baseline, or an
      injury-risk flag when ACWR holds above ~1.5

## 5. Operations

Nothing here is interesting, all of it is the honest answer when someone
asks what's missing.

- [ ] **Tested restore** — a `pg_dump` nobody has restored is a hope, not a
      backup. Restore into a Neon branch monthly
- [ ] **Staging environment** — second Render free service + a Neon branch
- [ ] **Branch protection** on `main` with required status checks; right
      now the CI gate is convention, not enforcement
- [ ] **Prometheus-format `/metrics`** — the current endpoint is custom
      JSON, which no standard scraper reads
- [ ] `DATABASE_URL` as a GitHub secret, so the backup workflow can run

## 6. Frontend

Its own branch and its own session — see `CLAUDE.md`.

- [ ] **React + TypeScript**, Vite, Vitest, replacing the single 168 KB
      vanilla-JS file
- [ ] Drop CSP `unsafe-inline` once the inline script is gone
- [ ] Replace the regex-based CI frontend checks with real tests

The scalability argument here is about the **team**, not the traffic — the
frontend is static files either way, and a React bundle is larger than what
ships today. The real costs of the current approach are no tests, no
modules, no types.

---

## Numbers to collect

The resume bullet is built around measurements that don't exist yet:

- p95 analytics latency, before and after precomputed aggregates
- test count and coverage
- CI duration
- records/second the upload pipeline handles
- endpoint count

## Known gaps carried deliberately

- No point-in-time recovery (Neon free tier); nightly `pg_dump` instead
- No staging environment
- CSP `unsafe-inline` — defence-in-depth only, output is escaped everywhere
- `/thresholds` materialises rows in Python, bounded to one sport family
  inside a 90-day window
- Migrations run on every instance boot — correct at one instance, wrong at
  scale
