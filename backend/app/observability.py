"""Logging, request correlation, metrics and error reporting.

The goal is that when a user says "it was broken this morning", you can
answer the question. That needs three things:

  1. every log line is structured and carries a request id, so one
     request's lines can be pulled out of a million
  2. every request is timed, so "slow" becomes a number
  3. unhandled errors reach somewhere you will actually look

Request ids come from the incoming X-Request-ID header when a proxy
supplies one, so a trace can be followed across services, and are returned
on the response so a user can quote it in a bug report.
"""

import json
import logging
import os
import re
import sys
import threading
import time
import uuid
from collections import Counter
from contextvars import ContextVar
from typing import Callable

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import Response

from app.config import settings

# ContextVar, not a global: each concurrent request gets its own value
# without threading it through every function signature.
request_id_var: ContextVar[str] = ContextVar("request_id", default="-")

_REQUEST_ID = re.compile(r"[\w.:-]{1,64}", re.ASCII)

# Fields that logging puts on every record. Anything NOT in here was added
# by the caller via `extra=` and belongs in the structured output.
_STANDARD = set(logging.LogRecord("", 0, "", 0, "", (), None).__dict__) | {
    "message", "asctime", "taskName",
}


class JsonFormatter(logging.Formatter):
    """One JSON object per line - what log aggregators expect."""

    def format(self, record: logging.LogRecord) -> str:
        payload = {
            "ts": self.formatTime(record, "%Y-%m-%dT%H:%M:%S"),
            "level": record.levelname,
            "logger": record.name,
            "msg": record.getMessage(),
            "request_id": request_id_var.get(),
            "service": settings.service_name,
            "version": settings.version,
        }
        for key, value in record.__dict__.items():
            if key not in _STANDARD and not key.startswith("_"):
                payload[key] = value
        if record.exc_info:
            payload["exception"] = self.formatException(record.exc_info)
        return json.dumps(payload, default=str)


class TextFormatter(logging.Formatter):
    """Readable while developing."""

    def format(self, record: logging.LogRecord) -> str:
        extras = " ".join(
            f"{k}={v}" for k, v in record.__dict__.items()
            if k not in _STANDARD and not k.startswith("_")
        )
        base = f"{self.formatTime(record, '%H:%M:%S')} {record.levelname:<7} {record.getMessage()}"
        if extras:
            base += f"  [{extras}]"
        if record.exc_info:
            base += "\n" + self.formatException(record.exc_info)
        return base


def configure_logging() -> None:
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JsonFormatter() if settings.json_logs else TextFormatter())

    root = logging.getLogger()
    root.handlers.clear()
    root.addHandler(handler)
    root.setLevel(settings.log_level)

    # uvicorn installs its own handlers; let them bubble up to ours so all
    # output has one format instead of two.
    for name in ("uvicorn", "uvicorn.error", "uvicorn.access"):
        logger = logging.getLogger(name)
        logger.handlers.clear()
        logger.propagate = True

    # SQLAlchemy and urllib are noisy at INFO and say nothing useful.
    logging.getLogger("sqlalchemy.engine").setLevel(logging.WARNING)


# --- metrics --------------------------------------------------------------
# In Prometheus's text format, written by hand: it is a few lines, and the
# client library would be a dependency for three metrics.

# Seconds. Dense where the dashboard lives, so a p95 can be read from it.
BUCKETS = (0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0)


class Metrics:
    def __init__(self) -> None:
        # Requests are counted on the event loop, activity events in worker
        # threads.
        self._lock = threading.Lock()
        self._requests: Counter = Counter()
        self._buckets: Counter = Counter()
        self._seconds: Counter = Counter()
        self._events: Counter = Counter()

    def record(self, method: str, route: str, status_code: int, seconds: float) -> None:
        with self._lock:
            self._requests[method, route, status_code] += 1
            self._seconds[method, route] += seconds
            for bound in BUCKETS:
                if seconds <= bound:
                    self._buckets[method, route, bound] += 1

    def count_event(self, name: str) -> None:
        with self._lock:
            self._events[name] += 1

    def render(self) -> str:
        # Each worker process counts for itself and a scrape reaches any one
        # of them. The label keeps their series apart; without it a counter
        # would seem to jump backwards.
        worker = f'worker="{os.getpid()}"'
        with self._lock:
            requests, buckets = dict(self._requests), dict(self._buckets)
            seconds, events = dict(self._seconds), dict(self._events)

        out = ["# TYPE http_requests_total counter"]
        for (method, route, status), n in sorted(requests.items()):
            out.append(
                f'http_requests_total{{{worker},method="{method}",route="{route}",status="{status}"}} {n}'
            )
        out.append("# TYPE http_request_duration_seconds histogram")
        for (method, route), total in sorted(seconds.items()):
            labels = f'{worker},method="{method}",route="{route}"'
            count = sum(n for (m, r, _), n in requests.items() if (m, r) == (method, route))
            for bound in BUCKETS:
                n = buckets.get((method, route, bound), 0)
                out.append(f'http_request_duration_seconds_bucket{{{labels},le="{bound}"}} {n}')
            out.append(f'http_request_duration_seconds_bucket{{{labels},le="+Inf"}} {count}')
            out.append(f"http_request_duration_seconds_sum{{{labels}}} {total:.6f}")
            out.append(f"http_request_duration_seconds_count{{{labels}}} {count}")
        out.append("# TYPE activity_events_total counter")
        for name, n in sorted(events.items()):
            out.append(f'activity_events_total{{{worker},event="{name}"}} {n}')
        return "\n".join(out) + "\n"


metrics = Metrics()


def _route_of(request: Request) -> str:
    # The pattern, not the path: one series per activity id would grow
    # without limit, and so would one per address a scanner makes up.
    return getattr(request.scope.get("route"), "path", None) or "unmatched"


class RequestContextMiddleware(BaseHTTPMiddleware):
    """Assigns a request id, times the request, logs the outcome."""

    async def dispatch(self, request: Request, call_next: Callable) -> Response:
        incoming = request.headers.get("x-request-id", "")
        # It is copied into every log line of the request, so a caller gets
        # to supply an id, not a page of text.
        request_id = incoming if _REQUEST_ID.fullmatch(incoming) else uuid.uuid4().hex[:16]
        token = request_id_var.set(request_id)

        started = time.perf_counter()
        try:
            response = await call_next(request)
            status_code = response.status_code
        except Exception:
            # Logged here with full context, then re-raised so the
            # exception handler can turn it into a JSON 500.
            duration_ms = (time.perf_counter() - started) * 1000
            logging.getLogger("http").exception(
                "request failed",
                extra={
                    "method": request.method,
                    "path": request.url.path,
                    "duration_ms": round(duration_ms, 1),
                },
            )
            metrics.record(request.method, _route_of(request), 500, duration_ms / 1000)
            request_id_var.reset(token)
            raise

        duration_ms = (time.perf_counter() - started) * 1000
        metrics.record(request.method, _route_of(request), status_code, duration_ms / 1000)

        response.headers["X-Request-ID"] = request_id
        # Server-Timing shows up in browser devtools, so a slow endpoint is
        # visible without digging through server logs.
        response.headers["Server-Timing"] = f"app;dur={duration_ms:.1f}"

        # Health checks fire constantly and would drown everything else.
        if request.url.path not in {"/health", "/ready", "/metrics"}:
            logging.getLogger("http").info(
                "request",
                extra={
                    "method": request.method,
                    "path": request.url.path,
                    "status": status_code,
                    "duration_ms": round(duration_ms, 1),
                },
            )

        request_id_var.reset(token)
        return response


def init_sentry() -> bool:
    """Error reporting, if a DSN is configured and the SDK is installed."""
    if not settings.sentry_dsn:
        return False
    try:
        import sentry_sdk
        from sentry_sdk.integrations.fastapi import FastApiIntegration
        from sentry_sdk.integrations.sqlalchemy import SqlalchemyIntegration
    except ImportError:
        logging.warning("SENTRY_DSN set but sentry-sdk is not installed")
        return False

    sentry_sdk.init(
        dsn=settings.sentry_dsn,
        environment=settings.environment,
        release=settings.version,
        integrations=[FastApiIntegration(), SqlalchemyIntegration()],
        # Sample traces rather than sending all of them - full tracing on a
        # free tier burns the quota in hours.
        traces_sample_rate=0.1,
        # Never ship request bodies or headers: they contain passwords,
        # reset tokens and JWTs.
        send_default_pii=False,
    )
    logging.info("sentry initialised")
    return True
