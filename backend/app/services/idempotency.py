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
  - the key is scoped to one user, so keys cannot collide across accounts

Without Redis this degrades to no protection, which is the same posture
as the rest of the cache-backed features: documented, and the reason the
header is optional rather than required.
"""

import hashlib
import json
import logging
from typing import Any, Optional

from app.services import cache

log = logging.getLogger(__name__)

# Long enough to cover a client's retry window, short enough that the
# keyspace stays small.
TTL_SECONDS = 24 * 3600

MAX_KEY_LENGTH = 255


def _key(user_id: int, idem_key: str, route: str) -> str:
    # The route is part of the key so the same client-generated key used
    # against two different endpoints cannot return the wrong body.
    digest = hashlib.sha256(f"{route}:{idem_key}".encode()).hexdigest()[:32]
    return f"idem:{user_id}:{digest}"


def lookup(user_id: int, idem_key: str, route: str) -> Optional[dict]:
    """Returns the stored response for this key, or None."""
    if not idem_key:
        return None
    return cache.cache_get(_key(user_id, idem_key, route))


def remember(user_id: int, idem_key: str, route: str, status: int, body: Any) -> None:
    if not idem_key:
        return
    cache.cache_set(
        _key(user_id, idem_key, route),
        {"status": status, "body": json.loads(json.dumps(body, default=str))},
        TTL_SECONDS,
    )


def valid(idem_key: Optional[str]) -> bool:
    return bool(idem_key) and len(idem_key) <= MAX_KEY_LENGTH
