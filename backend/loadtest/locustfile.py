"""Opens the dashboard the way the frontend does. See README.md."""
import os
import random
import time
from urllib.parse import urlparse

import gevent
from locust import FastHttpUser, between, events, task

from app.services.auth_services import create_access_token
from loadtest.seed import LOCAL_HOSTS, email_for

SEEDED_USERS = int(os.getenv("LOADTEST_USERS", "200"))

# Everything getDashboard() in frontend/src/api/endpoints.ts requests, in parallel.
DASHBOARD = [
    "/analytics/summary",
    "/analytics/weekly?weeks=8",
    "/analytics/records",
    "/analytics/streak",
    "/activities?limit=200",
    "/analytics/load-metrics",
    "/analytics/thresholds",
    "/analytics/race-predictions",
]


@events.test_start.add_listener
def refuse_remote_hosts(environment, **_):
    # Production is one small instance with real users on it.
    if urlparse(environment.host or "").hostname not in LOCAL_HOSTS:
        raise SystemExit("Refusing to run: load tests are for a local server only.")


class Athlete(FastHttpUser):
    wait_time = between(1, 3)

    def on_start(self):
        # Minted here rather than through /login, which is rate limited and
        # would measure bcrypt instead of the dashboard.
        token = create_access_token(email_for(random.randrange(SEEDED_USERS)))
        self.headers = {"Authorization": f"Bearer {token}", "X-Timezone": "Asia/Kolkata"}

    @task
    def open_dashboard(self):
        started = time.perf_counter()
        calls = [gevent.spawn(self.client.get, p, headers=self.headers) for p in DASHBOARD]
        gevent.joinall(calls)
        # The page is only useful once its slowest request is back, so that
        # is the number to compare, not any single endpoint.
        failed = [c for c in calls if c.value is None or c.value.status_code != 200]
        self.environment.events.request.fire(
            request_type="PAGE",
            name="whole dashboard",
            response_time=(time.perf_counter() - started) * 1000,
            response_length=0,
            exception=RuntimeError("a dashboard request failed") if failed else None,
            context={},
        )
