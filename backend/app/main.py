from app.env_loader import load_env

# Load backend/.env BEFORE anything else imports app.config, which reads
# the environment at import time.
load_env()

import logging  # noqa: E402
import secrets  # noqa: E402
import traceback  # noqa: E402
from contextlib import asynccontextmanager  # noqa: E402
from pathlib import Path  # noqa: E402

from fastapi import FastAPI, Header, HTTPException, Request  # noqa: E402
from fastapi.exceptions import RequestValidationError  # noqa: E402
from fastapi.middleware.cors import CORSMiddleware  # noqa: E402
from fastapi.middleware.gzip import GZipMiddleware  # noqa: E402
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse  # noqa: E402
from fastapi.staticfiles import StaticFiles  # noqa: E402
from sqlalchemy import select  # noqa: E402
from starlette.exceptions import HTTPException as StarletteHTTPException  # noqa: E402

from app.api.activities import router as activities_router  # noqa: E402
from app.api.analytics import router as analytics_router  # noqa: E402
from app.api.auth import router as auth_router  # noqa: E402
from app.api.imports import router as imports_router  # noqa: E402
from app.config import settings  # noqa: E402
from app.databases.database import SessionLocal  # noqa: E402
from app.domain.account import IllegalTransition  # noqa: E402
from app.errors import (  # noqa: E402
    problem,
    problem_http_exception_handler,
    problem_validation_handler,
)
from app.middleware import RequestSizeLimitMiddleware, SecurityHeadersMiddleware  # noqa: E402
from app.models.activity import Activity  # noqa: F401,E402 - registers the table
from app.models.base import Base  # noqa: E402
from app.models.otp import EmailOTP  # noqa: F401,E402 - registers the table
from app.models.password_reset import PasswordReset  # noqa: F401,E402 - registers the table
from app.models.user import User  # noqa: F401,E402 - registers the table
from app.observability import (  # noqa: E402
    RequestContextMiddleware,
    configure_logging,
    init_sentry,
    metrics,
)
from app.services import cache  # noqa: E402
from app.services.activity_service import (  # noqa: E402
    ActivityNotFound,
    InvalidActivity,
    StaleActivity,
)
from app.services.import_service import ImportNotFound  # noqa: E402

configure_logging()
log = logging.getLogger(__name__)


def _prepare_database() -> None:
    """Brings the schema up to date, then does the startup housekeeping.

    Alembic alone owns the schema. There used to be a create_all fallback,
    which built tables behind Alembic's back and blocked later migrations.
    """
    from app.databases.migrations import run_migrations

    run_migrations()

    db = SessionLocal()
    try:
        from app.services.account_service import purge_expired_accounts
        from app.services.auth_services import purge_revoked_tokens
        from app.services.password_reset_service import purge_expired_resets

        purged = purge_expired_accounts(db)
        stale = purge_expired_resets(db)
        revoked = purge_revoked_tokens(db)
        if purged or stale or revoked:
            log.info("startup purge", extra={
                "accounts": purged, "reset_tokens": stale, "revoked_tokens": revoked,
            })
    except Exception as exc:  # noqa: BLE001 - housekeeping must not block boot
        log.warning("startup purge skipped: %s", exc)
    finally:
        db.close()


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup work lives here rather than at import time, so importing the
    # module (for tests, for tooling) has no side effects.
    sentry_on = init_sentry()
    log.info(
        "starting",
        extra={
            "environment": settings.environment,
            "version": settings.version,
            "redis": cache.available(),
            "sentry": sentry_on,
        },
    )
    _prepare_database()
    yield
    log.info("shutting down")


app = FastAPI(
    title="EnduranceHub API",
    description="Endurance training analytics platform - log workouts, track load, break records.",
    version="2.0.0",
    lifespan=lifespan,
    # The interactive docs expose every endpoint and schema. Useful in
    # development, needless attack surface in production.
    docs_url=None if settings.is_production else "/docs",
    redoc_url=None,
    openapi_url=None if settings.is_production else "/openapi.json",
)

# Middleware runs in reverse order of registration, so the LAST one added
# is the outermost. Request context is outermost: it must time and tag
# every request, including those rejected by the layers beneath it.
app.add_middleware(
    CORSMiddleware,
    # Empty by default. In production the frontend is served by this same
    # app, so no cross-origin request happens and no origin needs allowing.
    # A wildcard here would let any website on the internet call this API
    # with a user's credentials.
    allow_origins=settings.cors_origins,
    allow_credentials=bool(settings.cors_origins),
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=[
        "Authorization", "Content-Type", "X-Request-ID", "X-Timezone",
        "Idempotency-Key", "If-Match",
    ],
    # A browser hides every other header from a cross-origin script.
    expose_headers=["ETag", "X-Next-Cursor", "X-Request-ID", "Idempotent-Replay"],
    max_age=600,
)
# Compresses responses over 1 KB. The analytics payloads and the frontend
# bundle are both very compressible, so this is close to free latency.
app.add_middleware(GZipMiddleware, minimum_size=1024)
app.add_middleware(RequestSizeLimitMiddleware)
app.add_middleware(SecurityHeadersMiddleware)
app.add_middleware(RequestContextMiddleware)

# Every router is mounted twice: once under /v1 (the versioned surface
# new clients should use) and once at the root (what the existing
# frontend and any deployed client already call). Adding a version prefix
# is only safe if the unversioned paths keep working, so this is the
# migration, not a breaking change. A future /v2 can diverge freely.
for _router in (auth_router, activities_router, imports_router, analytics_router):
    app.include_router(_router, prefix="/v1")
    app.include_router(_router, include_in_schema=False)


# What the services raise, in HTTP's terms. A wrong owner is a 404, not a
# 403, which would confirm that the session exists.
_SERVICE_ERRORS = {
    ActivityNotFound: (404, "Activity not found"),
    StaleActivity: (412, "This activity was modified elsewhere. Reload and try again."),
    InvalidActivity: (422, None),
    IllegalTransition: (400, None),
    ImportNotFound: (404, "Import not found"),
}


async def service_error_handler(request: Request, exc: Exception):
    status, detail = _SERVICE_ERRORS[type(exc)]
    return JSONResponse(
        status_code=status, content=problem(status, detail or str(exc), request=request)
    )


for _error in _SERVICE_ERRORS:
    app.add_exception_handler(_error, service_error_handler)

# Errors are rendered as RFC 9457 Problem Details, keeping the existing
# "detail" key so no current client breaks.
app.add_exception_handler(StarletteHTTPException, problem_http_exception_handler)
app.add_exception_handler(RequestValidationError, problem_validation_handler)


@app.exception_handler(Exception)
def unhandled_exception_handler(request: Request, exc: Exception):
    """Turns a crash into a proper JSON 500.

    Without this, an unhandled error escapes past the CORS middleware, so
    the response carries no CORS headers and the browser reports a useless
    "Failed to fetch" instead of the real problem. The detail stays generic
    on purpose - the traceback belongs in the log, not the client - but the
    request id is returned so a user can quote it and the exact trace can
    be found.
    """
    from app.observability import request_id_var

    request_id = request_id_var.get()
    log.error(
        "unhandled exception",
        extra={
            "method": request.method,
            "path": request.url.path,
            "traceback": "".join(
                traceback.format_exception(type(exc), exc, exc.__traceback__)
            ),
        },
    )
    return JSONResponse(
        status_code=500,
        content=problem(500, "Something went wrong on the server.", request=request),
        headers={"X-Request-ID": request_id},
    )


# --- operational endpoints ------------------------------------------------

@app.get("/health", include_in_schema=False)
def health():
    """Liveness: is the process running? Must not touch dependencies.

    A liveness probe that checks the database restarts the app when the
    database blips - which fixes nothing and turns a recoverable outage
    into a restart loop.
    """
    return {"status": "healthy", "version": settings.version}


@app.get("/ready", include_in_schema=False)
def ready():
    """Readiness: can this instance actually serve traffic?

    Unlike liveness, this DOES check dependencies, because an instance that
    cannot reach its database should be taken out of the load balancer
    rather than restarted.
    """
    checks = {}
    try:
        # Selects every mapped column rather than SELECT 1: a failed
        # migration leaves the database reachable but missing columns, and
        # that once passed the deploy check while every login returned 500.
        with SessionLocal() as db:
            for mapper in Base.registry.mappers:
                db.execute(select(mapper.class_).limit(0))
        checks["database"] = "ok"
    except Exception as exc:  # noqa: BLE001
        checks["database"] = f"error: {exc.__class__.__name__}"

    # Redis is optional, so its absence is reported but not fatal.
    checks["cache"] = "ok" if cache.available() else "unavailable (degraded)"

    healthy = checks["database"] == "ok"
    return JSONResponse(
        status_code=200 if healthy else 503,
        content={"ready": healthy, "checks": checks, "version": settings.version},
    )


@app.get("/metrics", include_in_schema=False)
def metrics_endpoint(authorization: str = Header(default="")):
    """Counters and latencies for Prometheus. They reset on restart, which a
    scraper expects: it works from the differences.

    Always closed in production without METRICS_TOKEN: request counts, error
    totals and latency are operational intelligence, and an open endpoint
    hands an attacker a free view of whether their traffic has an effect.
    """
    if settings.metrics_token or settings.is_production:
        expected = f"Bearer {settings.metrics_token}"
        # Bytes, because compare_digest raises on non-ASCII text.
        matches = secrets.compare_digest(authorization.encode(), expected.encode())
        if not settings.metrics_token or not matches:
            raise HTTPException(status_code=404, detail="Not found")
    return PlainTextResponse(
        metrics.render(), media_type="text/plain; version=0.0.4; charset=utf-8"
    )


# --- frontend -------------------------------------------------------------
# Served by the API itself. Opening index.html as a file:// page means the
# browser has no real origin, so Chrome's password manager won't offer to
# save credentials and OAuth redirects are impossible. Served over HTTP the
# app gets a proper origin, and frontend and API become same-origin - which
# is also why CORS can stay empty.
# This is the Vite build; `npm run build` in frontend/ creates it.
FRONTEND_DIR = Path(__file__).resolve().parents[2] / "frontend" / "dist"

if FRONTEND_DIR.exists():
    app.mount("/static", StaticFiles(directory=FRONTEND_DIR), name="static")

    @app.get("/", include_in_schema=False)
    def serve_frontend():
        # Each build renames its scripts, so a cached copy of this page would
        # ask for files the next deploy has deleted. no-cache still allows a 304.
        return FileResponse(
            FRONTEND_DIR / "index.html", headers={"Cache-Control": "no-cache"}
        )

    @app.get("/.well-known/security.txt", include_in_schema=False)
    def security_txt():
        """RFC 9116. A project with no stated contact gets its bugs
        disclosed publicly instead of privately."""
        return FileResponse(
            FRONTEND_DIR / ".well-known" / "security.txt", media_type="text/plain"
        )

    @app.get("/learn", include_in_schema=False)
    def serve_study_guide():
        """A mobile-friendly walkthrough of how this codebase works."""
        return FileResponse(FRONTEND_DIR / "learn.html")
else:
    @app.get("/", include_in_schema=False)
    def home():
        return {"message": "Welcome to EnduranceHub", "docs": "/docs"}
