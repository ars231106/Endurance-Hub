"""What the cache-backed features promise while Redis is there."""
import uuid
from dataclasses import replace

import pytest
from fake_redis import FakeRedis

from app.api import analytics
from app.domain.events import ActivityLogged
from app.services import cache, idempotency, observers, rate_limit

RUN = {"activity_type": "run", "distance_km": 5, "duration_min": 30, "rpe": 6}


@pytest.fixture
def redis(monkeypatch):
    fake = FakeRedis()
    monkeypatch.setattr(cache, "get_client", lambda: fake)
    monkeypatch.setattr(analytics, "settings", replace(analytics.settings, analytics_cache_seconds=60))
    return fake


def total(client, headers):
    return client.get("/analytics/summary", headers=headers).json()["total_activities"]


def test_a_second_read_is_served_from_the_cache(client, verified_user, redis, monkeypatch):
    h = verified_user["headers"]
    first = client.get("/analytics/by-sport", headers=h).json()
    stored = dict(redis.data)
    assert client.get("/analytics/by-sport", headers=h).json() == first
    assert redis.data == stored
    assert any(":by-sport" in key for key in stored)


def test_a_write_makes_cached_answers_unreachable(client, verified_user, redis):
    h = verified_user["headers"]
    assert total(client, h) == 0
    made = client.post("/activities", json=RUN, headers=h).json()["id"]
    assert total(client, h) == 1
    client.delete(f"/activities/{made}", headers=h)
    assert total(client, h) == 0


def test_an_answer_computed_before_a_write_is_not_served_after_it(verified_user, redis):
    class Athlete:
        id = 7

    def slow_compute():
        # The write lands after this request read the database.
        observers.bus.publish(ActivityLogged(Athlete.id, 1))
        return "old"

    assert analytics._cached(Athlete, "summary", slow_compute) == "old"
    assert analytics._cached(Athlete, "summary", lambda: "new") == "new"


def test_one_users_write_leaves_the_others_cached(redis):
    class A:
        id = 1

    class B:
        id = 11

    analytics._cached(B, "summary", lambda: "kept")
    observers.bus.publish(ActivityLogged(A.id, 1))
    assert analytics._cached(B, "summary", lambda: "recomputed") == "kept"


def test_a_limit_lifts_one_window_after_the_first_attempt(redis):
    """Renewing the expiry on every attempt locked a persistent client out
    for as long as it kept trying."""
    limit = rate_limit.LIMITS["login"]
    for _ in range(limit.requests):
        assert rate_limit._check("login", "1.2.3.4", limit)[0]
    redis.now += limit.window_seconds - 1
    assert not rate_limit._check("login", "1.2.3.4", limit)[0]
    redis.now += 2
    assert rate_limit._check("login", "1.2.3.4", limit)[0]


class TestIdempotencyKeys:
    def post(self, client, user, key, body=RUN):
        headers = {**user["headers"], "Idempotency-Key": key}
        return client.post("/activities", json=body, headers=headers)

    def test_a_retry_replays_the_first_answer(self, client, verified_user, redis):
        key = uuid.uuid4().hex
        first = self.post(client, verified_user, key)
        again = self.post(client, verified_user, key)
        assert (first.status_code, again.status_code) == (201, 201)
        assert again.json() == first.json()
        assert again.headers["idempotent-replay"] == "true"

    def test_a_retry_during_the_first_request_does_not_repeat_it(self, client, verified_user, redis):
        user_id = client.get("/me", headers=verified_user["headers"]).json()["id"]
        first = client.post("/activities", json=RUN, headers=verified_user["headers"]).json()
        # The first request's claim, before its work is finished.
        sent = {**RUN, "distance_km": 5.0, "duration_min": 30.0, "avg_hr": None, "date": None, "notes": None}
        idempotency.begin(user_id, "k", "POST /activities", sent)
        assert self.post(client, verified_user, "k").status_code == 409
        listed = client.get("/activities", headers=verified_user["headers"]).json()
        assert [a["id"] for a in listed] == [first["id"]]

    def test_a_key_cannot_be_reused_for_something_else(self, client, verified_user, redis):
        self.post(client, verified_user, "k")
        assert self.post(client, verified_user, "k", {**RUN, "rpe": 9}).status_code == 422
