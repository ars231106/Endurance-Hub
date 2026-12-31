"""Token issuing, verification and revocation.

Two token types with different jobs:

  access  - short-lived (30 min), sent with every request. Cannot be
            revoked cheaply, which is exactly why it expires quickly.
  refresh - long-lived (30 days), sent only to /refresh to obtain a new
            access token. Revocable, and rotated on every use.

Rotation matters: each refresh returns a NEW refresh token and revokes the
one just used. If a refresh token is stolen and replayed, the legitimate
client's next refresh fails - turning silent theft into a visible logout.

Revocation has two granularities:
  - one token, by its `jti`, for a single logout
  - every token for a user, by a timestamp on the user, for "log out
    everywhere" and for password changes. One value per user rather than
    one per token, so invalidating a thousand sessions is a single write.

Only access tokens are listed in Redis: losing that list costs 30 minutes
at most. Everything that has to outlast a cache restart is in the database.
"""

import logging
import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional

from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.clock import as_aware, utcnow
from app.config import settings
from app.models.revoked_token import RevokedToken
from app.models.user import User
from app.services import cache
from app.services.token_service import token_service

log = logging.getLogger(__name__)

ACCESS = "access"
REFRESH = "refresh"


def _encode(subject: str, token_type: str, lifetime: timedelta) -> str:
    issued = utcnow()
    payload = {
        "sub": subject,
        "type": token_type,
        # Unique id, so a single token can be revoked by name.
        "jti": uuid.uuid4().hex,
        # Issued-at, compared with the user's sessions_valid_from. A float,
        # because whole seconds made the tokens issued right after a
        # password change look older than the change, and so already dead.
        "iat": issued.timestamp(),
        "exp": issued + lifetime,
    }
    return token_service.encode(payload)


def create_access_token(subject: str) -> str:
    return _encode(subject, ACCESS, timedelta(minutes=settings.access_token_minutes))


def create_refresh_token(subject: str) -> str:
    return _encode(subject, REFRESH, timedelta(days=settings.refresh_token_days))


def create_token_pair(subject: str) -> dict:
    return {
        "access_token": create_access_token(subject),
        "refresh_token": create_refresh_token(subject),
        "token_type": "bearer",
        "expires_in": settings.access_token_minutes * 60,
    }


def decode_token(token: str, expected_type: str = ACCESS) -> Optional[dict]:
    """Verifies signature, expiry, type and revocation. None on any failure."""
    payload = token_service.decode(token)
    if payload is None:
        return None

    # A refresh token must not be accepted as an access token. Without this
    # check, a 30-day token would work on every endpoint.
    if payload.get("type") != expected_type:
        return None

    subject = payload.get("sub")
    if not subject:
        return None

    if is_revoked(payload):
        return None

    return payload


# --- revocation -----------------------------------------------------------

def _jti_key(jti: str) -> str:
    return f"revoked:jti:{jti}"


def is_revoked(payload: dict) -> bool:
    """True when this one token was revoked in the cache.

    Without Redis this is always False, and a logged-out access token lasts
    until it expires - which is why access tokens are short.
    """
    jti = payload.get("jti")
    return bool(jti) and cache.exists(_jti_key(jti))


def revoke_token(payload: dict) -> bool:
    """Revokes one access token until it would have expired anyway.

    The denylist entry expires with the token, so the list stays bounded by
    the number of *live* sessions rather than growing forever.
    """
    jti = payload.get("jti")
    expiry = payload.get("exp")
    if not jti or not expiry:
        return False

    seconds_left = int(float(expiry) - utcnow().timestamp())
    if seconds_left <= 0:
        return True  # already expired; nothing to revoke
    return cache.set_add(_jti_key(jti), seconds_left)


def session_ended(user: User, payload: dict) -> bool:
    """True when the user has ended every session this token belongs to."""
    if user.sessions_valid_from is None:
        return False
    return float(payload.get("iat") or 0) < as_aware(user.sessions_valid_from).timestamp()


def end_all_sessions(user: User) -> None:
    """Invalidates every token issued to this user before right now.

    Used on password changes and "log out all devices". The caller commits,
    so a new password and the end of the old sessions land together.
    """
    user.sessions_valid_from = utcnow()


def refresh_token_spent(db: Session, payload: dict) -> bool:
    return db.get(RevokedToken, payload.get("jti")) is not None


def spend_refresh_token(db: Session, payload: dict) -> bool:
    """Makes a refresh token unusable, for as long as it would have lived.

    False when it was already spent, even a moment ago: a token must buy one
    new session, not one per request that arrives at the same time.
    """
    db.add(RevokedToken(
        jti=payload["jti"],
        expires_at=datetime.fromtimestamp(payload["exp"], timezone.utc),
    ))
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        return False
    return True


def purge_revoked_tokens(db: Session) -> int:
    """Housekeeping: an expired token is refused without being listed."""
    removed = db.query(RevokedToken).filter(RevokedToken.expires_at < utcnow()).delete()
    db.commit()
    return removed


# Kept so older callers and tests keep working after the rewrite.
def verify_access_token(token: str) -> Optional[dict]:
    return decode_token(token, ACCESS)
