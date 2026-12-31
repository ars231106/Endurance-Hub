""""Today" is the user's day, not the server's.

Frozen at 20:30 UTC on 10 March: already 02:00 on the 11th in India, still
the 10th in New York.
"""
from dataclasses import replace
from datetime import datetime, timezone

import pytest

from app import clock
from app.api import analytics
from app.services import cache

UTC_DAY, INDIA_DAY = "2026-03-10", "2026-03-11"
# Chrome still reports the old name for India, so aliases have to resolve.
INDIA = {"X-Timezone": "Asia/Calcutta"}


@pytest.fixture(autouse=True)
def frozen_clock(monkeypatch, verified_user):
    # After verified_user, or its sign-up code is issued already expired.
    now = datetime(2026, 3, 10, 20, 30, tzinfo=timezone.utc)
    monkeypatch.setattr(clock, "utcnow", lambda: now)


def _log(client, headers, **over):
    body = {"activity_type": "run", "distance_km": 5, "duration_min": 30, "rpe": 5, **over}
    resp = client.post("/activities", json=body, headers=headers)
    assert resp.status_code == 201, resp.text
    return resp.json()


@pytest.mark.parametrize("zone, expected", [
    ("Asia/Kolkata", INDIA_DAY),
    ("Asia/Calcutta", INDIA_DAY),
    ("America/New_York", UTC_DAY),
    (None, UTC_DAY),
    # Client input that also reaches a file lookup: never an error.
    ("", UTC_DAY),
    ("Not/AZone", UTC_DAY),
    ("America", UTC_DAY),
    ("../../etc/passwd", UTC_DAY),
    pytest.param("A" * 5000, UTC_DAY, id="too-long"),
])
def test_default_activity_date_is_the_users_day(client, verified_user, zone, expected):
    headers = dict(verified_user["headers"])
    if zone is not None:
        headers["X-Timezone"] = zone
    assert _log(client, headers)["date"] == expected


def test_an_explicit_date_is_never_shifted(client, verified_user):
    headers = {**verified_user["headers"], **INDIA}
    assert _log(client, headers, date="2026-03-01")["date"] == "2026-03-01"


def test_streak_counts_from_the_users_day(client, verified_user):
    h = verified_user["headers"]
    _log(client, h, date="2026-03-09")
    # Yesterday in UTC, so alive; two days ago in India, so broken.
    assert client.get("/analytics/streak", headers=h).json()["current_streak"] == 1
    assert client.get("/analytics/streak", headers={**h, **INDIA}).json()["current_streak"] == 0


def test_load_window_includes_the_users_today(client, verified_user):
    h = verified_user["headers"]
    _log(client, h, date=INDIA_DAY)
    assert client.get("/analytics/load-metrics", headers={**h, **INDIA}).json()["daily_load"][-1] == 150
    assert client.get("/analytics/load-metrics", headers=h).json()["daily_load"][-1] == 0


def test_week_rolls_over_on_the_users_monday(client, verified_user, monkeypatch):
    # Sunday evening in UTC, Monday morning in India.
    sunday = datetime(2026, 3, 15, 20, 30, tzinfo=timezone.utc)
    monkeypatch.setattr(clock, "utcnow", lambda: sunday)
    h = verified_user["headers"]
    assert client.get("/analytics/weekly", headers=h).json()[-1]["week_start"] == "2026-03-09"
    in_india = client.get("/analytics/weekly", headers={**h, **INDIA}).json()
    assert in_india[-1]["week_start"] == "2026-03-16"


def test_threshold_window_ends_on_the_users_day(client, verified_user):
    h = verified_user["headers"]
    # Exactly on the 90-day cutoff in UTC, one day past it in India.
    _log(client, h, date="2025-12-10", distance_km=10, duration_min=50)
    assert client.get("/analytics/thresholds", headers=h).json()["run"]["source"] == "personal"
    in_india = client.get("/analytics/thresholds", headers={**h, **INDIA}).json()
    assert in_india["run"]["source"] == "default"


def test_cached_answers_are_kept_apart_by_day(client, verified_user, monkeypatch):
    """Otherwise one zone's streak is served to another, and yesterday's
    answer survives midnight."""
    h = verified_user["headers"]
    _log(client, h, date="2026-03-09")
    store = {}
    monkeypatch.setattr(cache, "generation", lambda group: "g")
    monkeypatch.setattr(cache, "cache_get", store.get)
    monkeypatch.setattr(cache, "cache_set", lambda k, v, ttl: store.__setitem__(k, v))
    monkeypatch.setattr(
        analytics, "settings", replace(analytics.settings, analytics_cache_seconds=60)
    )
    for path in ("streak", "weekly", "load-metrics", "thresholds"):
        client.get(f"/analytics/{path}", headers=h)
        client.get(f"/analytics/{path}", headers={**h, **INDIA})
        keys = [k for k in store if f":{path}" in k]
        assert len(keys) == 2, keys
    assert client.get("/analytics/streak", headers={**h, **INDIA}).json()["current_streak"] == 0
