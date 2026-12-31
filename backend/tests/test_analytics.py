"""Analytics: summary, weekly buckets, records, streaks, load and thresholds."""
import uuid
from datetime import date, timedelta

import pytest

from app.clock import utcnow


@pytest.fixture
def athlete(client, verified_user):
    """A user with a mixed week: two runs, a gym session and a match."""
    h = verified_user["headers"]
    today = utcnow().date()
    sessions = [
        {"activity_type": "run", "distance_km": 10, "duration_min": 55, "rpe": 6,
         "date": str(today - timedelta(days=2))},
        {"activity_type": "run", "distance_km": 5, "duration_min": 30, "rpe": 4,
         "date": str(today - timedelta(days=1))},
        {"activity_type": "strength", "duration_min": 45, "rpe": 8, "date": str(today)},
        {"activity_type": "football", "duration_min": 90, "rpe": 7, "date": str(today)},
    ]
    for s in sessions:
        assert client.post("/activities", json=s, headers=h).status_code == 201
    return h


def test_summary_separates_distance_from_other_sports(client, athlete):
    s = client.get("/analytics/summary", headers=athlete).json()
    assert s["total_activities"] == 4
    assert s["distance_sessions"] == 2 and s["other_sessions"] == 2
    assert s["total_distance_km"] == 15
    # Pace must divide only the time spent covering distance (85 min),
    # not all 220 minutes - otherwise the gym session ruins it.
    assert s["avg_pace_min_per_km"] == pytest.approx(85 / 15, rel=1e-3)


def test_summary_is_empty_for_a_new_user(client, verified_user):
    s = client.get("/analytics/summary", headers=verified_user["headers"]).json()
    assert s["total_activities"] == 0 and s["avg_pace_min_per_km"] is None


def test_weekly_buckets(client, athlete):
    weeks = client.get("/analytics/weekly?weeks=4", headers=athlete).json()
    assert len(weeks) == 4
    # Buckets are Monday-anchored and returned oldest first.
    assert all(date.fromisoformat(w["week_start"]).weekday() == 0 for w in weeks)
    assert weeks[0]["week_start"] < weeks[-1]["week_start"]
    # Load counts every sport, so it exceeds anything distance-only.
    assert sum(w["training_load"] for w in weeks) > 0


def test_weekly_range_is_clamped(client, athlete):
    assert len(client.get("/analytics/weekly?weeks=999", headers=athlete).json()) == 52
    assert len(client.get("/analytics/weekly?weeks=0", headers=athlete).json()) == 1


def test_records_ignore_sports_without_distance(client, athlete):
    r = client.get("/analytics/records", headers=athlete).json()
    assert r["longest_distance"]["distance_km"] == 10
    assert r["best_pace"]["pace_min_per_km"] is not None
    # Longest session spans every sport, so the 90 minute match wins.
    assert r["longest_duration"]["duration_min"] == 90
    assert r["longest_duration"]["activity_type"] == "football"


def test_streak(client, athlete):
    s = client.get("/analytics/streak", headers=athlete).json()
    assert s["current_streak"] == 3 and s["longest_streak"] == 3


def test_load_metrics_shape(client, athlete):
    m = client.get("/analytics/load-metrics", headers=athlete).json()
    assert len(m["daily_load"]) == 28
    assert m["acute_load"] > 0
    assert m["acwr_status"] in {"building baseline", "detraining", "optimal", "elevated", "spike"}
    # Only a few training days this week, so monotony is withheld rather
    # than reported from a meaningless spread.
    assert m["monotony"] is None or m["monotony"] > 0


def test_every_distance_sport_gets_a_threshold(client, athlete):
    t = client.get("/analytics/thresholds", headers=athlete).json()
    assert set(t) == {"run", "ride", "swim", "row", "hike", "walk"}
    # The 10 km run qualifies, so running is personalised...
    assert t["run"]["source"] == "personal"
    assert t["run"]["is_default"] is False        # kept for older clients
    assert t["run"]["qualifying_sessions"] >= 1
    assert t["run"]["based_on"]["distance_km"] == 10
    # ...while untouched sports fall back to a labelled default.
    assert t["swim"]["source"] == "default"
    assert t["swim"]["based_on"] is None
    assert t["swim"]["threshold_pace_min_per_km"] > 0


def test_short_efforts_give_an_estimated_threshold(client, verified_user):
    """A beginner whose longest run is 2 km should still get a personal
    number, adjusted to be slower than their short-effort pace."""
    h = verified_user["headers"]
    client.post("/activities", json={
        "activity_type": "run", "distance_km": 2, "duration_min": 14, "rpe": 7,
    }, headers=h)

    t = client.get("/analytics/thresholds", headers=h).json()["run"]
    assert t["source"] == "estimated"
    assert t["based_on"]["distance_km"] == 2
    # 2 km in 14 min is 7:00/km; the hour estimate must be slower than that.
    assert t["threshold_pace_min_per_km"] > 7.0
    # ...but not absurdly so - the Riegel correction is capped at 15%.
    assert t["threshold_pace_min_per_km"] < 7.0 * 1.15 + 0.01


def test_old_sessions_are_ignored(client, verified_user):
    """A personal best from a year ago must not keep the threshold
    optimistic forever - only the recent window counts."""
    h = verified_user["headers"]
    long_ago = (utcnow().date() - timedelta(days=200)).isoformat()
    client.post("/activities", json={
        "activity_type": "run", "distance_km": 10, "duration_min": 40,
        "rpe": 9, "date": long_ago,
    }, headers=h)

    t = client.get("/analytics/thresholds", headers=h).json()["run"]
    assert t["source"] == "default", "a 200-day-old session should not count"
    assert t["lookback_days"] == 90


def test_by_sport_totals(client, athlete):
    by = client.get("/analytics/by-sport", headers=athlete).json()
    assert by["run"]["activities"] == 2 and by["run"]["distance_km"] == 15
    assert by["strength"]["distance_km"] == 0
    assert by["football"]["training_load"] == 90 * 7


class TestSqlAggregationCorrectness:
    """The aggregation moved from Python loops into SQL. These pin down the
    edge cases where a naive SQL rewrite silently changes the answer."""

    def test_zero_distance_is_treated_as_no_distance(self, client, verified_user):
        """The old code used `if a.distance_km`, which excluded 0 as well as
        NULL. SUM would happily include a zero and count it as a session."""
        h = verified_user["headers"]
        client.post("/activities", json={
            "activity_type": "strength", "duration_min": 40, "rpe": 7,
        }, headers=h)

        s = client.get("/analytics/summary", headers=h).json()
        assert s["distance_sessions"] == 0
        assert s["other_sessions"] == 1
        # No distance sessions means pace is undefined, not zero.
        assert s["avg_pace_min_per_km"] is None

    def test_totals_count_every_sport_but_pace_does_not(self, client, verified_user):
        h = verified_user["headers"]
        client.post("/activities", json={
            "activity_type": "run", "distance_km": 10, "duration_min": 50, "rpe": 6,
        }, headers=h)
        client.post("/activities", json={
            "activity_type": "yoga", "duration_min": 60, "rpe": 2,
        }, headers=h)

        s = client.get("/analytics/summary", headers=h).json()
        assert s["total_duration_min"] == 110          # both sessions
        assert s["avg_pace_min_per_km"] == 5.0         # 50 min / 10 km only
        assert s["avg_rpe"] == 4.0                     # (6 + 2) / 2

    def test_aggregates_are_scoped_to_one_user(self, client, verified_user):
        """The single most dangerous bug a cached, grouped query can have."""
        mine = verified_user["headers"]
        client.post("/activities", json={
            "activity_type": "run", "distance_km": 8, "duration_min": 40, "rpe": 5,
        }, headers=mine)

        from conftest import read_otp

        # A fresh address generated here, NOT the `unique_email` fixture:
        # verified_user already consumed that one, and a fixture returns the
        # same value to every consumer within a test - so both users would
        # share an email and the second registration would 409.
        other_email = f"other_{uuid.uuid4().hex[:10]}@example.test"
        client.post("/register", json={
            "name": "Other", "email": other_email, "password": "Other123!",
        })
        token = client.post(
            "/verify-email", json={"email": other_email, "code": read_otp(other_email)}
        ).json()["access_token"]
        theirs = {"Authorization": f"Bearer {token}"}

        assert client.get("/analytics/summary", headers=theirs).json()["total_activities"] == 0
        assert client.get("/analytics/by-sport", headers=theirs).json() == {}
        assert client.get("/analytics/summary", headers=mine).json()["total_activities"] == 1

    def test_multiple_sessions_on_one_day_are_one_streak_day(self, client, verified_user):
        """Streak counts DISTINCT dates, so a double day is not a two-day
        streak - the query returns days, not activities."""
        h = verified_user["headers"]
        today = str(utcnow().date())
        for _ in range(3):
            client.post("/activities", json={
                "activity_type": "run", "distance_km": 5, "duration_min": 25,
                "rpe": 5, "date": today,
            }, headers=h)

        assert client.get("/analytics/streak", headers=h).json()["current_streak"] == 1

    def test_weekly_buckets_sum_to_the_same_total(self, client, athlete):
        """Grouping by day in SQL then folding into weeks in Python must not
        drop or double-count anything."""
        weeks = client.get("/analytics/weekly?weeks=4", headers=athlete).json()
        summary = client.get("/analytics/summary", headers=athlete).json()

        bucketed = round(sum(w["duration_min"] for w in weeks), 1)
        assert bucketed == summary["total_duration_min"]

    def test_records_use_three_different_populations(self, client, verified_user):
        h = verified_user["headers"]
        # A 600 m sprint: fastest pace, but too short to hold the record.
        client.post("/activities", json={
            "activity_type": "run", "distance_km": 0.6, "duration_min": 2, "rpe": 10,
        }, headers=h)
        client.post("/activities", json={
            "activity_type": "run", "distance_km": 5, "duration_min": 25, "rpe": 6,
        }, headers=h)

        r = client.get("/analytics/records", headers=h).json()
        assert r["longest_distance"]["distance_km"] == 5
        # 5:00/km from the 5 km, not 3:20/km from the sprint.
        assert r["best_pace"]["pace_min_per_km"] == 5.0


def test_analytics_require_authentication(client):
    for path in ["/analytics/summary", "/analytics/weekly", "/analytics/records",
                 "/analytics/streak", "/analytics/load-metrics", "/analytics/thresholds",
                 "/analytics/by-sport"]:
        assert client.get(path).status_code == 401, path


def test_best_pace_stays_within_the_main_sport(client, verified_user):
    """The slowest ride is faster than the fastest run."""
    h = verified_user["headers"]
    for sport, km, minutes in [("run", 10, 50), ("run", 5, 24), ("ride", 40, 90)]:
        body = {"activity_type": sport, "distance_km": km, "duration_min": minutes, "rpe": 6}
        assert client.post("/activities", json=body, headers=h).status_code == 201
    best = client.get("/analytics/records", headers=h).json()["best_pace"]
    assert (best["activity_type"], best["pace_min_per_km"]) == ("run", 4.8)
