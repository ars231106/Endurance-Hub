"""The API's contract with its clients: versioning, idempotency,
concurrency, pagination, error shape, and data portability."""
import uuid
from types import SimpleNamespace

import pytest

from app.clock import utcnow
from app.services import cache
from conftest import read_otp


def _activity(**over):
    base = {"activity_type": "run", "distance_km": 5, "duration_min": 25, "rpe": 6}
    base.update(over)
    return base


class TestEmailCaseInsensitivity:
    """Email addresses are case-insensitive in practice. Treating them
    otherwise lets two accounts exist for one person, and whoever
    registers second can never reach the first."""

    def test_login_works_regardless_of_case(self, client, unique_email):
        password = "Secret123!"
        client.post("/register", json={
            "name": "Case Test", "email": unique_email.upper(), "password": password,
        })
        # Verification must find the account despite the case difference.
        resp = client.post("/verify-email", json={
            "email": unique_email, "code": read_otp(unique_email),
        })
        assert resp.status_code == 200

        for variant in (unique_email, unique_email.upper(), unique_email.title()):
            assert client.post(
                "/login", json={"email": variant, "password": password}
            ).status_code == 200, variant

    def test_cannot_register_the_same_address_twice_in_different_case(
        self, client, unique_email
    ):
        body = {"name": "A", "email": unique_email, "password": "Secret123!"}
        assert client.post("/register", json=body).status_code == 201
        dupe = client.post("/register", json={**body, "email": unique_email.upper()})
        assert dupe.status_code == 409

    def test_surrounding_whitespace_is_trimmed(self, client, unique_email):
        assert client.post("/register", json={
            "name": "A", "email": f"  {unique_email}  ", "password": "Secret123!",
        }).status_code == 201
        assert client.post("/register", json={
            "name": "A", "email": unique_email, "password": "Secret123!",
        }).status_code == 409


class TestVersioning:
    def test_v1_and_legacy_paths_both_work(self, client, verified_user):
        h = verified_user["headers"]
        assert client.get("/me", headers=h).status_code == 200
        assert client.get("/v1/me", headers=h).status_code == 200
        assert client.get("/v1/analytics/summary", headers=h).status_code == 200

    def test_v1_enforces_the_same_auth(self, client):
        assert client.get("/v1/activities").status_code == 401


class TestProblemDetails:
    """Errors carry a stable machine-readable type, so a client can branch
    on the code instead of parsing English - while `detail` stays put so
    nothing that already reads it breaks."""

    def test_error_shape(self, client, verified_user):
        resp = client.get("/activities/999999", headers=verified_user["headers"])
        assert resp.status_code == 404
        body = resp.json()
        assert body["type"].endswith("/not-found")
        assert body["status"] == 404
        assert body["detail"] == "Activity not found"      # backwards compatible
        assert body["request_id"]
        assert body["instance"] == "/activities/999999"

    def test_rate_limit_keeps_its_retry_after_header(self, client, verified_user):
        from app.services import rate_limit
        payload = {"email": verified_user["email"], "password": "Wrong123!"}
        for _ in range(rate_limit.LIMITS["login"].requests + 2):
            resp = client.post("/login", json=payload)
        assert resp.status_code == 429
        # The Problem Details rewrite must not drop the headers that tell
        # a well-behaved client how to back off.
        assert resp.headers["retry-after"]
        assert resp.json()["type"].endswith("/rate-limited")


class TestOptimisticConcurrency:
    def test_etag_is_returned_and_changes_on_write(self, client, verified_user):
        h = verified_user["headers"]
        created = client.post("/activities", json=_activity(), headers=h)
        etag = created.headers["etag"]
        assert etag.startswith('W/"')

        activity_id = created.json()["id"]
        updated = client.put(
            f"/activities/{activity_id}", json={"rpe": 9}, headers=h
        )
        assert updated.headers["etag"] != etag

    def test_stale_if_match_is_rejected(self, client, verified_user):
        h = verified_user["headers"]
        created = client.post("/activities", json=_activity(), headers=h)
        activity_id = created.json()["id"]
        stale = created.headers["etag"]

        # Someone else writes first.
        client.put(f"/activities/{activity_id}", json={"rpe": 8}, headers=h)

        # Our edit, based on the version we fetched, must not silently win.
        resp = client.put(
            f"/activities/{activity_id}", json={"rpe": 2},
            headers={**h, "If-Match": stale},
        )
        assert resp.status_code == 412
        assert client.get(f"/activities/{activity_id}", headers=h).json()["rpe"] == 8

    def test_current_if_match_succeeds(self, client, verified_user):
        h = verified_user["headers"]
        created = client.post("/activities", json=_activity(), headers=h)
        activity_id = created.json()["id"]
        resp = client.put(
            f"/activities/{activity_id}", json={"rpe": 7},
            headers={**h, "If-Match": created.headers["etag"]},
        )
        assert resp.status_code == 200

    def test_no_if_match_still_works(self, client, verified_user):
        """Optional by design: existing clients must not break."""
        h = verified_user["headers"]
        created = client.post("/activities", json=_activity(), headers=h)
        assert client.put(
            f"/activities/{created.json()['id']}", json={"rpe": 4}, headers=h
        ).status_code == 200


class TestCursorPagination:
    def test_cursor_walks_every_row_exactly_once(self, client, verified_user):
        h = verified_user["headers"]
        from datetime import timedelta
        today = utcnow().date()
        for i in range(7):
            client.post("/activities", json=_activity(
                date=str(today - timedelta(days=i)), duration_min=20 + i,
            ), headers=h)

        seen, cursor, pages = [], None, 0
        while pages < 10:
            params = {"limit": 3}
            if cursor:
                params["cursor"] = cursor
            resp = client.get("/activities", params=params, headers=h)
            rows = resp.json()
            seen.extend(r["id"] for r in rows)
            cursor = resp.headers.get("x-next-cursor")
            pages += 1
            if not cursor or not rows:
                break

        assert len(seen) == 7
        assert len(set(seen)) == 7, "a row was returned on two different pages"

    def test_bad_cursor_is_a_clean_400(self, client, verified_user):
        resp = client.get(
            "/activities", params={"cursor": "not-base64!!"}, headers=verified_user["headers"]
        )
        assert resp.status_code == 400

    def test_offset_still_works(self, client, verified_user):
        h = verified_user["headers"]
        for _ in range(3):
            client.post("/activities", json=_activity(), headers=h)
        assert len(client.get("/activities?limit=2&offset=0", headers=h).json()) == 2
        assert len(client.get("/activities?limit=2&offset=2", headers=h).json()) == 1


needs_redis = pytest.mark.skipif(
    not cache.available(), reason="idempotency keys need Redis"
)


class TestIdempotency:
    @needs_redis
    def test_retrying_with_the_same_key_does_not_duplicate(self, client, verified_user):
        h = {**verified_user["headers"], "Idempotency-Key": uuid.uuid4().hex}
        first = client.post("/activities", json=_activity(), headers=h)
        second = client.post("/activities", json=_activity(), headers=h)

        assert first.status_code == 201
        assert second.json()["id"] == first.json()["id"]
        assert second.headers.get("idempotent-replay") == "true"
        assert len(client.get("/activities", headers=verified_user["headers"]).json()) == 1

    @needs_redis
    def test_different_keys_create_different_rows(self, client, verified_user):
        base = verified_user["headers"]
        client.post("/activities", json=_activity(),
                    headers={**base, "Idempotency-Key": uuid.uuid4().hex})
        client.post("/activities", json=_activity(),
                    headers={**base, "Idempotency-Key": uuid.uuid4().hex})
        assert len(client.get("/activities", headers=base).json()) == 2

    def test_no_key_behaves_exactly_as_before(self, client, verified_user):
        h = verified_user["headers"]
        client.post("/activities", json=_activity(), headers=h)
        client.post("/activities", json=_activity(), headers=h)
        assert len(client.get("/activities", headers=h).json()) == 2


class TestDataExport:
    def test_export_returns_the_account_and_every_activity(self, client, verified_user):
        h = verified_user["headers"]
        client.post("/activities", json=_activity(notes="hello"), headers=h)

        body = client.get("/me/export", headers=h).json()
        assert body["account"]["email"] == verified_user["email"]
        assert body["activity_count"] == 1
        assert body["activities"][0]["notes"] == "hello"
        # The export must never leak the hash.
        assert "password" not in str(body).lower().replace("password_reset", "")

    def test_export_requires_auth(self, client):
        assert client.get("/me/export").status_code == 401


class TestMetricsProtection:
    def test_metrics_open_when_no_token_configured(self, client):
        assert client.get("/metrics").status_code == 200

    @pytest.mark.parametrize("token, sent, status", [
        (None, "", 404), (None, "Bearer None", 404), ("s3cret", "Bearer s3cret", 200),
        ("s3cret", "Bearer wrong", 404), ("s3cret", "Bearer \xe9", 404),
    ])
    def test_metrics_are_closed_in_production(self, client, monkeypatch, token, sent, status):
        from app import main

        production = SimpleNamespace(is_production=True, metrics_token=token)
        monkeypatch.setattr(main, "settings", production)
        resp = client.get("/metrics", headers={"Authorization": sent.encode("latin-1")})
        assert resp.status_code == status
