# EnduranceHub — working notes

Endurance training analytics. FastAPI + PostgreSQL (Neon) + Redis (Upstash),
React + TypeScript frontend (Vite) served by the same app, Docker on Render.

**Live:** https://endurancehub-dyq3.onrender.com
**Read first:** `docs/ARCHITECTURE.md` (design and trade-offs),
`docs/ROADMAP.md` (what's left and why), `docs/RUNBOOK.md` (operations)

## Commands

```bash
cd backend
pytest -q                      # full suite
pytest -q --tb=short -x        # stop at first failure
ruff check .                   # lint (pinned 0.17.1 - do not float it)
alembic upgrade head           # apply migrations
alembic check                  # models and migrations agree

# Against real Postgres + Redis, as CI does:
TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/eh_test pytest -q
```

```bash
cd frontend                    # Node version is in .nvmrc
npm ci
npm run build                  # writes dist/, which FastAPI serves
npm run dev                    # or: live reload on :5173, proxying the API to :8000
npm run typecheck && npm run lint && npm test
```

`run-tests.bat` in the repo root does all of the above and writes
`test-output.txt`. It exists because an earlier assistant couldn't execute
tests; if you can run pytest directly, just do that.

## State of play

Everything through migration `0003` is committed; there is no outstanding
change set. The full suite passes on SQLite and Postgres, and
`alembic check` reports no drift.

An index or constraint created in a migration must also be declared on the
model, or `alembic check` reads it as one to drop and CI fails.

## Conventions that matter

- **Comments explain *why*, never *what*.** Every non-obvious decision in
  this codebase has a comment giving the reason, usually naming the failure
  it prevents. Match that. Two or three lines, no more.
- **Ownership is enforced in the query**, never checked after fetching:
  `filter(Activity.id == x, Activity.user_id == user.id)`. A wrong owner
  returns 404, not 403 — 403 confirms the row exists.
- **Redis is optional.** Every cache call degrades to a neutral value and
  never raises. A supporting service must not be able to take down the core
  one. Tests that need it use `@needs_redis` and skip otherwise.
- **Email is normalised to lowercase** at the schema boundary, plus a
  `lower(email)` unique index.
- **All timestamps are timezone-aware.** Use `app/clock.utcnow()`, never
  `datetime.utcnow()`.
- One change per commit, imperative subject line, body explains why.

## Traps that have already cost time

- **SQLAlchemy 2.1** changed the default Postgres driver to psycopg v3. We
  ship psycopg2, so `app/config.normalize_database_url` pins
  `postgresql+psycopg2://`. Don't remove it.
- **Neon's pooler rejects libpq startup parameters.** `statement_timeout`
  is only sent on direct connections — see `_connect_args()` in
  `app/databases/database.py`. CI's plain Postgres accepts it, so CI cannot
  catch this; only a real pooled deploy will.
- **`create_all()` never adds columns.** Alembic owns the schema.
  `schema_sync.py` survives only as a fallback.
- **The fallback can block migrations.** It once created `password_resets`
  while the version stayed at `0001`, so `0002` failed on every boot,
  unlogged, until code needing `0003` took logins down. CI
  migrates an empty database and cannot catch this; `test_migrations.py`
  rebuilds that state.
- **Pin your tools.** ruff 0.17 changed what it flags and turned a green
  build red with no code change. Everything in `requirements*.txt` is pinned
  deliberately; Dependabot proposes upgrades, CI proves them.
- **The repo lives in OneDrive**, which holds file handles open and causes
  `.git/index.lock` and `unable to unlink` errors. Moving it out of OneDrive
  would end this; GitHub is already the backup.

- **The CSP blocks inline scripts and styles silently.** No `<script>` body,
  `onclick=` or `style=` in any HTML file, including `public/learn.html`;
  the page just stops working. `src/test/csp.test.ts` guards this.

## Testing

`conftest.py` configures the environment *before* importing the app, because
`app.config` reads it at import time. Fixtures: `client`, `unique_email`,
`verified_user`, and an autouse fixture that resets rate limiters between
tests (without it the suite becomes order-dependent).

**Fixture trap:** a fixture returns the *same* value to every consumer within
one test. `verified_user` already consumed `unique_email`, so a test needing
a second account must generate its own address. This has caused a failure
twice.

## Known gaps, deliberately

- No point-in-time recovery — nightly `pg_dump` to a GitHub artifact is the
  backup. No staging environment.
- `/thresholds` still materialises rows in Python; the query is bounded to
  one sport family in a 90-day window, which is the deliberate trade.

## Next up

Follow `docs/ROADMAP.md` in order. Section 2 (concurrency, caching,
measurement) first - what remains there improves the running service *and*
carries the most weight in a design discussion, so it pays twice. Its two
live bugs, the OTP attempt counter and UTC streaks, are fixed.
