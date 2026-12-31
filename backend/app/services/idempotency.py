"""Idempotency keys for unsafe requests.

The problem: a client POSTs an activity, the connection drops before the
response arrives, the client retries. Without a key the server has no way
to know the second request is the same intent as the first, so the user
ends up with two identical sessions and skewed training load. Mobile
networks make this routine, not rare.

The contract (matching Stripe's, which is the de-facto standard):
  - the client sends `Idempotency-Key: <opaque unique string>`
  - the first request does the work and the response is remembered
  - a retry with the same key returns the stored response without
    repeating the work
  - a retry that arrives while the first is still running is told so, and
    the same key with a different body is refused as a client bug
  - the key is scoped to one user, so keys cannot collide across accounts

Without Redis this degrades to no protection, which is the same posture
as the rest of the cache-backed features: documented, and the reason the
header is optional rather than required.
"""

import hashlib
import json
import logging
from typing import Any, Optional

from fastapi import HTTPException

from app.services import cache

log = logging.getLogger(__name__)

# Long enough to cover a client's retry window, short enough that the
# keyspace stays small.
TTL_SECONDS = 24 * 3600

# How long a request may run before its key is free again. Longer than any
# request lives, so a crashed one does not block retries for a day.
PENDING_SECONDS = 90

MAX_KEY_LENGTH = 255


def _key(user_id: int, idem_key: str, route: str) -> str:
    # The route is part of the key so the same client-generated key used
    # against two different endpoints cannot return the wrong body.
    digest = hashlib.sha256(f"{route}:{idem_key}".encode()).hexdigest()[:32]
    return f"idem:{user_id}:{digest}"


def _fingerprint(request_body: Any) -> str:
    text = json.dumps(request_body, default=str, sort_keys=True)
    return hashlib.sha256(text.encode()).hexdigest()[:32]


def begin(user_id: int, idem_key: str, route: str, request_body: Any) -> Optional[dict]:
    """Claims the key. None means go ahead; otherwise the stored response.

    Claimed before the work rather than recorded after it: looking first and
    storing later let two simultaneous retries both do the work.
    """
    key = _key(user_id, idem_key, route)
    fingerprint = _fingerprint(request_body)
    if cache.claim(key, {"request": fingerprint}, PENDING_SECONDS):
        return None

    stored = cache.cache_get(key)
    if stored is None:
        return None  # it expired between the two calls
    if stored.get("request") != fingerprint:
        raise HTTPException(
            status_code=422,
            detail="This Idempotency-Key was already used for a different request.",
        )
    if "status" not in stored:
        raise HTTPException(
            status_code=409,
            detail="The first request with this Idempotency-Key is still running.",
            headers={"Retry-After": "1"},
        )
    return stored


def remember(
    user_id: int, idem_key: str, route: str, request_body: Any, status: int, body: Any
) -> None:
    cache.cache_set(
        _key(user_id, idem_key, route),
        {
            "request": _fingerprint(request_body),
            "status": status,
            "body": json.loads(json.dumps(body, default=str)),
        },
        TTL_SECONDS,
    )


def release(user_id: int, idem_key: str, route: str) -> None:
    """Frees the key after a failure, so the retry it was sent for can work."""
    cache.cache_delete(_key(user_id, idem_key, route))


def valid(idem_key: Optional[str]) -> bool:
    return bool(idem_key) and len(idem_key) <= MAX_KEY_LENGTH
