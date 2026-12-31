# Load test

Opens the dashboard as many users at once and reports how long it takes.
Compare the `whole dashboard` row before and after a change: it is the time
until the slowest of the page's eight parallel requests is back.

Local only. Both scripts refuse a remote host, because production is one
small instance with real users on it. The numbers are for comparing two
versions on the same machine; they do not predict Render's speed.

## In CI

The **Load test** workflow does all of this on a GitHub machine: Actions →
Load test → Run workflow. It fills a database with 5,000 athletes and prints
a table with the cache off and on. It also runs when this folder changes.

## Setup

Use a separate virtual environment, so Locust stays out of the app's own:

```bash
cd backend
python -m venv ~/eh-loadvenv
source ~/eh-loadvenv/bin/activate      # Windows Git Bash: Scripts/activate
pip install -r requirements-load.txt
```

Set these in every terminal. `REDIS_URL` is empty so responses are computed
rather than served from cache, and the pool matches `render.yaml`:

```bash
export DATABASE_URL=postgresql://postgres:postgres@localhost:5432/eh_load
export SECRET_KEY=load-test-only REDIS_URL= SMTP_HOST=
export DB_POOL_SIZE=3 DB_MAX_OVERFLOW=2 PYTHONPATH=.
```

The database name must contain `load`. Create it empty, then fill it (about
a minute):

```bash
createdb eh_load
alembic upgrade head
python -m loadtest.seed --users 200 --years 3
```

Dates are relative to today, so recreate the database if it is weeks old.

## Run

```bash
uvicorn app.main:app --port 8000 --workers 2 --no-access-log

# in a second terminal, one run per load level
locust -f loadtest/locustfile.py --headless --reset-stats --only-summary \
  --host http://localhost:8000 -u 20 -r 20 -t 40s
```

`-u` is the number of simultaneous users. Each opens the dashboard, waits
one to three seconds, and opens it again.
