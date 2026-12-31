"""Access tokens, refresh rotation and revocation."""
from datetime import timedelta

import pytest

from app.clock import utcnow
from app.databases.database import SessionLocal
from app.models.revoked_token import RevokedToken
from app.services import cache
from app.services.auth_services import (
    ACCESS,
    REFRESH,
    create_access_token,
    decode_token,
    purge_revoked_tokens,
)

# Only ending a single ACCESS token needs Redis; without it that token
# lives out its 30 minutes, a documented degradation. Every other test here
# must pass without Redis, which is what proves a cache restart is harmless.
needs_redis = pytest.mark.skipif(
    not cache.available(), reason="access token revocation requires Redis"
)


def test_login_returns_both_tokens(client, verified_user):
    resp = client.post(
        "/login", json={"email": verified_user["email"], "password": verified_user["password"]}
    )
    body = resp.json()
    assert body["access_token"] and body["refresh_token"]
    assert body["token_type"] == "bearer"
    assert body["expires_in"] > 0


def test_refresh_token_is_not_accepted_as_an_access_token(client, verified_user):
    """Otherwise a 30-day token would work on every endpoint."""
    refresh = verified_user["refresh_token"]
    resp = client.get("/me", headers={"Authorization": f"Bearer {refresh}"})
    assert resp.status_code == 401


def test_access_token_is_not_accepted_for_refresh(client, verified_user):
    resp = client.post("/refresh", json={"refresh_token": verified_user["token"]})
    assert resp.status_code == 401


def test_refresh_issues_a_working_pair(client, verified_user):
    resp = client.post("/refresh", json={"refresh_token": verified_user["refresh_token"]})
    assert resp.status_code == 200
    new = resp.json()
    assert client.get("/me", headers={"Authorization": f"Bearer {new['access_token']}"}).status_code == 200


def test_token_types_are_tagged(verified_user):
    assert decode_token(verified_user["token"], ACCESS)["type"] == ACCESS
    assert decode_token(verified_user["refresh_token"], REFRESH)["type"] == REFRESH


def test_every_token_has_a_unique_id():
    """The jti is what makes single-token revocation possible."""
    a = decode_token(create_access_token("a@example.test"), ACCESS)
    b = decode_token(create_access_token("a@example.test"), ACCESS)
    assert a["jti"] != b["jti"]


def test_tampered_token_is_rejected(verified_user):
    token = verified_user["token"]
    # The signature's first character, not its last: base64 ignores two bits
    # of the last one, so about 1 change in 15 there left the token valid.
    body, signature = token.rsplit(".", 1)
    tampered = f"{body}.{'a' if signature[0] != 'a' else 'b'}{signature[1:]}"
    assert decode_token(tampered, ACCESS) is None


def test_refresh_rotation_burns_the_old_token(client, verified_user):
    """Replaying a stolen refresh token must fail, not grant access."""
    old = verified_user["refresh_token"]
    assert client.post("/refresh", json={"refresh_token": old}).status_code == 200
    assert client.post("/refresh", json={"refresh_token": old}).status_code == 401


@needs_redis
def test_logout_kills_the_current_token(client, verified_user):
    headers = verified_user["headers"]
    assert client.get("/me", headers=headers).status_code == 200

    out = client.post("/logout", headers=headers)
    assert out.status_code == 200 and out.json()["immediate"] is True
    assert client.get("/me", headers=headers).status_code == 401


def test_logout_all_invalidates_every_session(client, verified_user):
    first = verified_user["headers"]
    second_login = client.post(
        "/login", json={"email": verified_user["email"], "password": verified_user["password"]}
    ).json()
    second = {"Authorization": f"Bearer {second_login['access_token']}"}

    assert client.post("/logout-all", headers=first).status_code == 200

    # Both sessions are gone, not just the one that asked.
    assert client.get("/me", headers=first).status_code == 401
    assert client.get("/me", headers=second).status_code == 401
    # Nor can either be renewed: refresh tokens last 30 days.
    for refresh in (verified_user["refresh_token"], second_login["refresh_token"]):
        assert client.post("/refresh", json={"refresh_token": refresh}).status_code == 401


def test_logout_kills_the_refresh_token(client, verified_user):
    """Otherwise logging out lasts only until the client renews itself."""
    refresh = verified_user["refresh_token"]
    out = client.post("/logout", json={"refresh_token": refresh}, headers=verified_user["headers"])
    assert out.status_code == 200
    assert client.post("/refresh", json={"refresh_token": refresh}).status_code == 401


def test_logging_out_twice_is_harmless(client, verified_user):
    login = {"email": verified_user["email"], "password": verified_user["password"]}
    body = {"refresh_token": verified_user["refresh_token"]}
    for _ in range(2):
        access = client.post("/login", json=login).json()["access_token"]
        out = client.post("/logout", json=body, headers={"Authorization": f"Bearer {access}"})
        assert out.status_code == 200


def test_password_change_revokes_existing_sessions(client, verified_user):
    stolen = verified_user["headers"]
    client.post(
        "/me/change-password",
        json={"current_password": verified_user["password"], "new_password": "Rotated9!"},
        headers=stolen,
    )
    # The session an attacker might be holding dies with the password.
    assert client.get("/me", headers=stolen).status_code == 401
    old = verified_user["refresh_token"]
    assert client.post("/refresh", json={"refresh_token": old}).status_code == 401


def test_password_change_returns_tokens_that_work(client, verified_user):
    """Whole-second issue times made these look older than the change that
    issued them, so the user was logged out by their own new password."""
    new = client.post(
        "/me/change-password",
        json={"current_password": verified_user["password"], "new_password": "Rotated9!"},
        headers=verified_user["headers"],
    ).json()
    headers = {"Authorization": f"Bearer {new['access_token']}"}
    assert client.get("/me", headers=headers).status_code == 200
    renewed = client.post("/refresh", json={"refresh_token": new["refresh_token"]})
    assert renewed.status_code == 200


def test_purge_drops_only_expired_entries():
    db = SessionLocal()
    try:
        db.add(RevokedToken(jti="purge-old", expires_at=utcnow() - timedelta(minutes=1)))
        db.add(RevokedToken(jti="purge-live", expires_at=utcnow() + timedelta(days=1)))
        db.commit()
        assert purge_revoked_tokens(db) >= 1
        assert db.get(RevokedToken, "purge-old") is None
        assert db.get(RevokedToken, "purge-live") is not None
    finally:
        db.close()


def test_refresh_rejects_a_token_for_an_unknown_account(client):
    """The database has the final word, not the signature."""
    orphan = create_access_token("ghost@example.test")  # valid signature, no user
    assert client.get("/me", headers={"Authorization": f"Bearer {orphan}"}).status_code == 401
