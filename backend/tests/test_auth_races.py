"""Two requests at once, and what an answer's speed gives away.

Each race is replayed in order: the second request is made to run inside
the first one's gap, so the result does not depend on timing."""
from app.api import auth
from app.databases.database import SessionLocal
from app.models.user import User
from app.services import password_reset_service, security
from app.services.auth_services import REFRESH, decode_token, spend_refresh_token


def test_a_refresh_token_buys_only_one_session(client, verified_user, monkeypatch):
    token = verified_user["refresh_token"]

    def spent_by_someone_else_meanwhile(db, claims):
        with SessionLocal() as other:
            assert spend_refresh_token(other, claims) is True
        return False

    monkeypatch.setattr(auth, "refresh_token_spent", spent_by_someone_else_meanwhile)
    assert decode_token(token, REFRESH)
    assert client.post("/refresh", json={"refresh_token": token}).status_code == 401


def test_registering_twice_at_once_is_a_conflict_not_a_crash(client, unique_email, monkeypatch):
    real_hash = auth.hash_password

    def someone_registers_meanwhile(password):
        with SessionLocal() as other:
            other.add(User(name="First", email=unique_email, password_hash="x"))
            other.commit()
        return real_hash(password)

    monkeypatch.setattr(auth, "hash_password", someone_registers_meanwhile)
    body = {"name": "Second", "email": unique_email, "password": "Secret123!"}
    assert client.post("/register", json=body).status_code == 409


def test_a_reset_link_works_once_even_when_used_twice_at_once(verified_user, monkeypatch):
    with SessionLocal() as db:
        token = password_reset_service.issue_reset_token(db, verified_user["email"])
    consume, now = password_reset_service.consume_reset_token, password_reset_service.utcnow
    outcomes = []

    def used_meanwhile():
        # Called first by the expiry check, after the row was read as unused.
        monkeypatch.setattr(password_reset_service, "utcnow", now)
        with SessionLocal() as other:
            outcomes.append(consume(other, token)[1])
        return now()

    monkeypatch.setattr(password_reset_service, "utcnow", used_meanwhile)
    with SessionLocal() as db:
        outcomes.append(consume(db, token)[1])
    assert outcomes == ["ok", "used"]


def test_an_unknown_email_costs_a_password_check_too(client, monkeypatch):
    """Answering at once would reveal which addresses have an account."""
    checked = []
    real = security.password_hasher.verify
    monkeypatch.setattr(
        type(security.password_hasher), "verify",
        lambda self, password, stored: checked.append(stored) or real(password, stored),
    )
    resp = client.post("/login", json={"email": "nobody@example.test", "password": "Secret123!"})
    assert resp.status_code == 401
    assert len(checked) == 1


def test_an_account_awaiting_deletion_can_still_reset_its_password(client, verified_user, monkeypatch):
    """Cancelling the deletion needs a login, so a forgotten password would
    otherwise make it permanent."""
    from app.api import auth

    sent = []
    monkeypatch.setattr(auth, "send_password_reset_email", lambda *args: sent.append(args))
    client.post("/me/delete", json={"password": "Secret123!"}, headers=verified_user["headers"])
    client.post("/forgot-password", json={"email": verified_user["email"]})
    assert len(sent) == 1
