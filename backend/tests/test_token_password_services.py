"""What any TokenService or PasswordHasher must do, whichever library is behind it.

The hash and token below were not made by the code under test: a replacement
library must still accept what existing users already hold.
"""

import base64
import hashlib
import hmac
import json
from datetime import timedelta

import pytest

from app.clock import utcnow
from app.services.security import BcryptHasher
from app.services.token_service import PyJwtTokenService

SECRET = "contract-test-secret-of-sufficient-length"


@pytest.fixture
def tokens():
    return PyJwtTokenService(SECRET)


@pytest.fixture
def hasher():
    return BcryptHasher()


def _claims(minutes=5):
    now = utcnow()
    return {"sub": "a@example.test", "iat": now, "exp": now + timedelta(minutes=minutes)}


def _handmade(header, signature_key=None):
    """A token built from the JWT spec alone, optionally unsigned."""
    def b64(raw):
        return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()

    exp = int(utcnow().timestamp()) + 300
    body = ".".join(
        b64(json.dumps(part).encode()) for part in (header, {"sub": "a@example.test", "exp": exp})
    )
    if signature_key is None:
        return f"{body}."
    digest = hmac.new(signature_key.encode(), body.encode(), hashlib.sha256).digest()
    return f"{body}.{b64(digest)}"


def test_round_trip_returns_numeric_times(tokens):
    decoded = tokens.decode(tokens.encode(_claims()))
    assert decoded["sub"] == "a@example.test"
    # Revocation compares these as numbers.
    assert isinstance(decoded["iat"], (int, float)) and isinstance(decoded["exp"], int)


def test_accepts_a_standard_token_from_elsewhere(tokens):
    token = _handmade({"alg": "HS256", "typ": "JWT"}, SECRET)
    assert tokens.decode(token)["sub"] == "a@example.test"


def test_rejects_expired_foreign_and_malformed_tokens(tokens):
    assert tokens.decode(tokens.encode(_claims(minutes=-5))) is None
    assert tokens.decode(PyJwtTokenService(SECRET + "x").encode(_claims())) is None
    assert tokens.decode("not-a-token") is None
    assert tokens.decode("") is None


def test_accepts_a_token_from_a_server_whose_clock_runs_ahead(tokens):
    claims = _claims() | {"iat": utcnow() + timedelta(seconds=30)}
    assert tokens.decode(tokens.encode(claims)) is not None


def test_rejects_an_unsigned_token(tokens):
    assert tokens.decode(_handmade({"alg": "none", "typ": "JWT"})) is None


def test_hash_is_salted_and_verifies(hasher):
    first, second = hasher.hash("Correct1!"), hasher.hash("Correct1!")
    assert first != second
    assert hasher.verify("Correct1!", first)
    assert not hasher.verify("Wrong1!", first)


def test_accepts_existing_bcrypt_hashes(hasher):
    # Published bcrypt test vector.
    stored = "$2a$05$CCCCCCCCCCCCCCCCCCCCC.E5YPO9kmyuRGyh0XouQYb4YMJKvyOeW"
    assert hasher.verify("U*U", stored)


def test_passwords_over_72_bytes_still_verify(hasher):
    # Hashed by passlib before it was replaced. bcrypt 5 raises on input this
    # long, which would lock out anyone with a long password.
    stored = "$2b$12$hGwfoabsJo8Wfn3xWI7pxezM7IlCqGM6xlaxXb0FL1/AicodVZF0W"
    assert hasher.verify("A1!" + "y" * 125, stored)
    assert hasher.verify("A1!" + "y" * 125, hasher.hash("A1!" + "y" * 125))


def test_text_after_a_nul_character_still_counts(hasher):
    # C implementations of bcrypt stop at NUL, ignoring the rest.
    assert not hasher.verify("Abc1!\0wrong", hasher.hash("Abc1!\0right"))
