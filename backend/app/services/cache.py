"""Redis access, with graceful degradation when Redis is absent.

Redis is optional on purpose: the app must still boot and serve traffic
without it, because an outage in a *supporting* service should never take
down the *core* service. Every function here either works or returns a
neutral value - none of them raise, and none of them block a request.

What is lost without Redis:
  - rate limiting falls back to a per-process counter (correct for one
    worker, approximate across several)
  - token revocation is unavailable, so logout relies on short access
    token lifetimes alone
  - analytics responses are recomputed on every request
"""

import json
import logging
import threading
import time
import uuid
from typing import Any, Optional

from app.config import settings

log = logging.getLogger(__name__)

_client = None
_unavailable_until = 0.0
# Once Redis fails, stop trying for a while. Without this, every request
# pays a connection timeout and a slow Redis becomes a slow API.
_RETRY_AFTER_SECONDS = 30
_lock = threading.Lock()


def _connect():
    try:
        import redis  # imported lazily so the package is optional
    except ImportError:
        log.info("redis package not installed; running without cache")
        return None

    try:
        client = redis.Redis.from_url(
            settings.redis_url,
            decode_responses=True,
            socket_connect_timeout=2,
            socket_timeout=2,
            health_check_interval=30,
        )
        client.ping()
        log.info("connected to redis")
        return client
    except Exception as exc:  # noqa: BLE001 - any failure means "no cache"
        log.warning("redis unavailable: %s", exc)
        return None


def get_client():
    """Returns a live client, or None. Never raises, never blocks long."""
    global _client, _unavailable_until

    if not settings.redis_url:
        return None
    if _client is not None:
        return _client
    if time.monotonic() < _unavailable_until:
        return None

    with _lock:
        if _client is None and time.monotonic() >= _unavailable_until:
            _client = _connect()
            if _client is None:
                _unavailable_until = time.monotonic() + _RETRY_AFTER_SECONDS
    return _client


def _drop_client() -> None:
    """Forget a client that just failed, so the next call reconnects."""
    global _client, _unavailable_until
    _client = None
    _unavailable_until = time.monotonic() + _RETRY_AFTER_SECONDS


def available() -> bool:
    return get_client() is not None


# --- generic key/value ----------------------------------------------------

def cache_get(key: str) -> Optional[Any]:
    client = get_client()
    if client is None:
        return None
    try:
        raw = client.get(key)
        return json.loads(raw) if raw else None
    except Exception as exc:  # noqa: BLE001
        log.warning("cache read failed for %s: %s", key, exc)
        _drop_client()
        return None


def cache_set(key: str, value: Any, ttl_seconds: int) -> None:
    client = get_client()
    if client is None:
        return
    try:
        # set(..., ex=) rather than setex(): redis-py deprecated setex in
        # 2.6, and the two are equivalent.
        client.set(key, json.dumps(value, default=str), ex=max(ttl_seconds, 1))
    except Exception as exc:  # noqa: BLE001
        log.warning("cache write failed for %s: %s", key, exc)
        _drop_client()


# --- generations ----------------------------------------------------------
# A group of keys is invalidated by changing a name they all contain, not by
# finding and deleting them. Finding them meant a SCAN of every user's keys on
# each write. Deleting also lost a race: a request that had read the database
# just before the write stored its old answer just after the delete.

GENERATION_SECONDS = 24 * 3600


def generation(group: str) -> Optional[str]:
    """The name to put in this group's keys, or None without Redis."""
    client = get_client()
    if client is None:
        return None
    key = f"gen:{group}"
    try:
        # NX with GET: returns the name already there, or stores ours. Random
        # rather than counted, so an evicted name never comes round again.
        fresh = uuid.uuid4().hex[:12]
        return client.set(key, fresh, ex=GENERATION_SECONDS, nx=True, get=True) or fresh
    except Exception as exc:  # noqa: BLE001
        log.warning("cache generation read failed for %s: %s", group, exc)
        _drop_client()
        return None


def new_generation(group: str) -> None:
    """Makes every key stored under this group's current name unreachable."""
    client = get_client()
    if client is None:
        return
    try:
        client.set(f"gen:{group}", uuid.uuid4().hex[:12], ex=GENERATION_SECONDS)
    except Exception as exc:  # noqa: BLE001
        log.warning("cache invalidation failed for %s: %s", group, exc)
        _drop_client()


def claim(key: str, value: Any, ttl_seconds: int) -> bool:
    """Stores a value only if the key is free. False means someone has it.

    True without Redis: the caller's work must go ahead unprotected.
    """
    client = get_client()
    if client is None:
        return True
    try:
        return bool(client.set(key, json.dumps(value, default=str), ex=ttl_seconds, nx=True))
    except Exception as exc:  # noqa: BLE001
        log.warning("cache claim failed for %s: %s", key, exc)
        _drop_client()
        return True


def cache_delete(key: str) -> None:
    client = get_client()
    if client is None:
        return
    try:
        client.delete(key)
    except Exception as exc:  # noqa: BLE001
        log.warning("cache delete failed for %s: %s", key, exc)
        _drop_client()



# --- set membership, used by the token denylist ---------------------------

def set_add(key: str, ttl_seconds: int) -> bool:
    """Marks a key as present for a bounded time. True if Redis took it."""
    client = get_client()
    if client is None:
        return False
    try:
        client.set(key, "1", ex=max(ttl_seconds, 1))
        return True
    except Exception as exc:  # noqa: BLE001
        log.warning("denylist write failed: %s", exc)
        _drop_client()
        return False


def exists(key: str) -> bool:
    client = get_client()
    if client is None:
        return False
    try:
        return bool(client.exists(key))
    except Exception as exc:  # noqa: BLE001
        log.warning("denylist read failed: %s", exc)
        _drop_client()
        return False


# --- atomic counter, used by the rate limiter -----------------------------

def incr_with_ttl(key: str, window_seconds: int) -> Optional[int]:
    """Increments a counter that expires one window after its FIRST hit.

    Returns the new count, or None when Redis is unavailable so the caller
    can fall back. The expiry is set only when the counter is created:
    renewing it on every hit meant a client that kept trying was never let
    back in. One transaction, so a counter can never exist without one.
    """
    client = get_client()
    if client is None:
        return None
    try:
        pipe = client.pipeline()
        pipe.set(key, 0, ex=window_seconds, nx=True)
        pipe.incr(key)
        _, count = pipe.execute()
        return int(count)
    except Exception as exc:  # noqa: BLE001
        log.warning("rate limit counter failed: %s", exc)
        _drop_client()
        return None
