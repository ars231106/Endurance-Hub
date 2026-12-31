# Runbook

What to do when something is wrong. Written to be followed at 2am by
someone who did not write the code.

**Live:** https://endurancehub-dyq3.onrender.com
**Host:** Render (`srv-d9l11c37uimc738bcc70`, Oregon) · **DB:** Neon · **Cache:** Render Key Value (`red-dcr4eeugekts738plhl0`)

---

## First response, any incident

```
1. curl https://endurancehub-dyq3.onrender.com/ready
2. Render → endurancehub → Logs      (filter level=error)
3. Sentry → unresolved issues
```

`/ready` answers most questions on its own:

| Response | Meaning | Go to |
|---|---|---|
| `{"ready":true,"checks":{"database":"ok","cache":"ok"}}` | healthy | the problem is elsewhere — check Sentry |
| `"database":"error: ..."` | cannot reach Neon | §1 |
| `"cache":"unavailable (degraded)"` | Redis down — **app still works** | §2 |
| connection refused / 502 | process is not running | §3 |
| 50s delay then OK | free-tier cold start, not an incident | — |

---

## 1. Database unreachable

Degraded behaviour: every endpoint 500s. The app is up but useless.

1. Neon console → is the project active, or over its limits?
2. If Neon is fine, the connection string may have rotated. Render →
   Environment → `DATABASE_URL`.
3. Must be the **pooled** endpoint (`-pooler` in the host) and must start
   `postgresql://` or `postgresql+psycopg2://`.

**Known trap:** the pooler rejects libpq startup parameters. If you see
`unsupported startup parameter in options`, something is sending
`statement_timeout` on connect — see `_connect_args()` in
`app/databases/database.py`.

---

## 2. Redis unreachable

**This is not an outage.** The app degrades by design:

| Lost | Effect |
|---|---|
| Token revocation | `/logout` returns `"immediate": false`; that access token lasts until it expires (30 min). Refresh tokens, "log out all devices" and password changes are in Postgres and unaffected |
| Distributed rate limiting | falls back to per-process counters — approximate across workers, still enforced |
| Analytics cache | every request recomputes; slower, correct |
| Idempotency keys | retries can duplicate an activity |

Fix at leisure: Render → `endurancehub-cache` → is it available?
`REDIS_URL` on the web service must be its **internal** URL
(`redis://red-...:6379`); external access is switched off.

`Name or service not known` in the logs means the host is gone, not down.
That is how the previous Upstash database was found to have been deleted.

**The free plan keeps nothing on disk.** After a restart, an access token
that was logged out works again for what is left of its 30 minutes.

---

## 3. Process will not start

Render → Logs. The app logs its failure before exiting.

| Log line | Cause | Fix |
|---|---|---|
| `SECRET_KEY must be set...` | missing or <32 chars in production | set it in Render (invalidates all sessions) |
| `DATABASE_URL still points at a local...` | dev URL in production | set the Neon URL |
| `ModuleNotFoundError: psycopg` | SQLAlchemy chose the v3 driver | URL must say `postgresql+psycopg2://` |
| `unsupported startup parameter` | §1 trap | see above |
| `migration failed` | app starts on the old schema; `/ready` returns 503 if the code needs newer columns | roll back (§4), then fix the migration |

---

## 4. Rolling back

Render → Deploys → find the last `live` deploy → **Rollback**.
Takes about a minute. Do this first and investigate afterwards.

**Caution:** rollback reverts *code*, not the *database*. If the bad
deploy ran a migration, rolling back code leaves a newer schema in place.
Additive migrations (new columns, new tables) are safe to leave. A
migration that dropped or renamed anything needs
`alembic downgrade -1` run against the database as well — check
`backend/alembic/versions/` for what the deploy applied.

---

## 5. Restoring the database

Backups: GitHub → Actions → **Database backup** → newest run → `db-backup`
artifact. Daily, 30-day retention, custom-format `.dump`, encrypted with
gpg because anyone signed in to GitHub can download a public repository's
artifacts. The passphrase is the `BACKUP_PASSPHRASE` secret. GitHub never
shows a secret again, so **keep a copy in a password manager**: without it
the backups are unreadable.

```bash
# 0. Decrypt; prompts for the passphrase.
gpg --output endurancehub-<stamp>.dump --decrypt endurancehub-<stamp>.dump.gpg

# 1. Restore into a NEW Neon branch first. Never straight over production.
pg_restore --no-owner --no-privileges -d "<new-branch-url>" endurancehub-<stamp>.dump

# 2. Verify
psql "<new-branch-url>" -c "select count(*) from users;"
psql "<new-branch-url>" -c "select max(date) from activities;"

# 3. Only once it looks right, point DATABASE_URL at the branch in Render.
```

**Recovery point:** up to 24 hours of data loss. The free tier has no
point-in-time recovery. If that becomes unacceptable, that is the moment
to pay for Neon's paid tier, not to write more scripts.

---

### Staging

`render.staging.yaml` creates a second free service with its own database of
1,000 made-up athletes. Render → New → Blueprint → this repository, and give
that file as the path. Two things to know first: free services share one
monthly allowance of hours, and Render deletes a free database after 30 days.

---

## 6. Suspected credential leak

In order, fastest first:

1. **Rotate `SECRET_KEY`** in Render — invalidates every JWT immediately;
   everyone is logged out.
2. **Rotate `DATABASE_URL`** — Neon → Roles → reset password.
3. `REDIS_URL` holds no password: the cache is reachable only from inside
   Render. If that changes, turn on its internal authentication.
4. **Rotate `BREVO_API_KEY`**.
5. Check GitHub → Actions → the gitleaks step in the Security job for
   what was committed, and when.

Note that rewriting git history does **not** un-leak a pushed secret.
Assume anything that reached GitHub is public and rotate it.

---

## 7. Abuse / traffic spike

Rate limits are already enforced per IP and per account (see
`app/services/rate_limit.py`). If something is still getting through:

- `/metrics` (answers 404 until `METRICS_TOKEN` is set) shows request totals and error rates
- Render logs are structured JSON — filter on `ip` to find the source
- Tighten the relevant bucket in `LIMITS` and deploy; it takes effect at
  the next boot

---

## Routine checks

| When | What |
|---|---|
| Weekly | Dependabot PRs — merge the green ones |
| Weekly | Backup workflow ran and the artifact is non-empty |
| Monthly | Practise §5 by hand. The workflow restores every dump, but not into Neon and not by a person in a hurry |
| Monthly | `pip-audit` output in the Security job |
| On every deploy | the smoke test in the deploy job does this for you |
