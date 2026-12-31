"""Input that used to reach the database, or the JSON encoder, and crash."""
from datetime import timedelta
from types import SimpleNamespace

import pytest

from app.clock import utcnow
from app.services import rate_limit

RUN = {"activity_type": "run", "distance_km": 5, "duration_min": 30, "rpe": 5}
JSON = {"Content-Type": "application/json"}


@pytest.fixture
def run_id(client, verified_user):
    return client.post("/activities", json=RUN, headers=verified_user["headers"]).json()["id"]


@pytest.mark.parametrize("field", ["activity_type", "duration_min", "rpe", "date"])
def test_a_required_field_cannot_be_erased(client, verified_user, run_id, field):
    resp = client.put(f"/activities/{run_id}", json={field: None}, headers=verified_user["headers"])
    assert resp.status_code == 422
    assert resp.json()["detail"] == f"{field} cannot be empty"


@pytest.mark.parametrize("raw", [
    '{"activity_type":"run","distance_km":5,"duration_min":NaN,"rpe":5}',
    '{"activity_type":"run","distance_km":Infinity,"duration_min":30,"rpe":5}',
    '{"activity_type":"run","distance_km":5,"duration_min":30,"rpe":5,"notes":"a\\u0000b"}',
    '{"activity_type":"run","distance_km":5,"duration_min":30,"rpe":5,"notes":"\\ud800"}',
    '[]', 'null', '"text"',
])
def test_values_that_cannot_be_stored_are_refused(client, verified_user, raw):
    resp = client.post("/activities", content=raw, headers={**verified_user["headers"], **JSON})
    assert resp.status_code == 422


def test_login_survives_unencodable_text(client):
    raw = '{"email":"\\ud800","password":"\\ud800"}'
    assert client.post("/login", content=raw, headers=JSON).status_code == 422


@pytest.mark.parametrize("days, status", [(1, 201), (2, 422), (400_000, 422)])
def test_a_session_cannot_be_in_the_future(client, verified_user, days, status):
    # One day ahead is allowed: it is already tomorrow in Auckland.
    day = (utcnow().date() + timedelta(days=days)).isoformat()
    resp = client.post("/activities", json={**RUN, "date": day}, headers=verified_user["headers"])
    assert resp.status_code == status


def test_numbers_too_large_for_the_database(client, verified_user, run_id):
    h, huge = verified_user["headers"], "9" * 30
    assert client.get(f"/activities/{huge}", headers=h).status_code == 404
    assert client.get(f"/activities?offset={huge}", headers=h).json() == []


@pytest.mark.parametrize("change", [
    {"email": "sam"}, {"email": "a b@example.test"}, {"email": "a@b"}, {"name": "   "},
])
def test_registration_needs_a_real_looking_name_and_address(client, change):
    body = {"name": "Sam", "email": "sam@example.test", "password": "Secret123!", **change}
    assert client.post("/register", json=body).status_code == 422


def test_a_refusal_reads_as_a_sentence_and_never_repeats_the_password(client):
    resp = client.post("/register", json={
        "name": "Sam", "email": "sam@example.test", "password": "hunter2hunter2",
    })
    assert resp.status_code == 422
    assert resp.json()["detail"] == "Password must contain an uppercase letter, a special character"
    assert "hunter2" not in resp.text


def test_a_body_without_a_declared_length_is_still_limited(client):
    chunks = (b"x" * 100_000 for _ in range(30))
    assert client.post("/login", content=chunks, headers=JSON).status_code == 413


def test_a_birth_year_in_the_future_is_refused(client, verified_user):
    resp = client.put(
        "/me/profile", json={"birth_year": utcnow().year + 1}, headers=verified_user["headers"]
    )
    assert resp.status_code == 422


def test_a_caller_cannot_fill_the_logs_through_the_request_id(client):
    assert client.get("/health", headers={"X-Request-ID": "trace-1"}).headers["x-request-id"] == "trace-1"
    assert len(client.get("/health", headers={"X-Request-ID": "x" * 5000}).headers["x-request-id"]) == 16


class TestCallerAddress:
    def address(self, monkeypatch, behind_render, **headers):
        monkeypatch.setattr(rate_limit, "settings", SimpleNamespace(behind_render=behind_render))
        request = SimpleNamespace(
            headers={k.replace("_", "-"): v for k, v in headers.items()},
            client=SimpleNamespace(host="10.0.0.1"),
        )
        return rate_limit.client_ip(request)

    def test_a_forwarded_header_cannot_choose_the_address(self, monkeypatch):
        """It could: a new made-up address per attempt never hit the limit."""
        assert self.address(
            monkeypatch, True, x_forwarded_for="9.9.9.9", cf_connecting_ip="1.2.3.4"
        ) == "1.2.3.4"
        assert self.address(monkeypatch, True, x_forwarded_for="9.9.9.9") == "10.0.0.1"

    def test_no_header_is_trusted_without_a_proxy(self, monkeypatch):
        assert self.address(monkeypatch, False, cf_connecting_ip="1.2.3.4") == "10.0.0.1"
