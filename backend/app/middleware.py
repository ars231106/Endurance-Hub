"""HTTP hardening middleware.

Browsers enforce a lot of security for you, but only when the server asks.
These headers are the asking. Each one closes a specific attack:

  HSTS                     - stops a downgrade to plain HTTP
  X-Content-Type-Options   - stops MIME sniffing turning an upload into script
  X-Frame-Options          - stops clickjacking via an invisible iframe
  Referrer-Policy          - stops reset tokens leaking in the Referer header
  CSP                      - limits where scripts and data may come from
  Permissions-Policy       - turns off device APIs the app never uses
"""

from typing import Callable

from starlette.datastructures import Headers
from starlette.exceptions import HTTPException
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.config import settings

# Everything the frontend runs is a file served from this origin, so injected
# markup cannot execute even if escaping fails somewhere. Styles that React and
# Chart.js set from script are not inline styles to a browser, so need no
# exemption.
CSP = (
    "default-src 'self'; "
    "script-src 'self'; "
    "style-src 'self'; "
    "font-src 'self'; "
    "img-src 'self' data: blob:; "
    "connect-src 'self'; "
    "frame-ancestors 'none'; "
    "base-uri 'self'; "
    "form-action 'self'"
)

# FastAPI's /docs page is an inline script plus a CDN bundle. It exists only
# outside production, so the exemption never reaches a real user.
DOCS_CSP = CSP.replace(
    "script-src 'self'", "script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net"
).replace("style-src 'self'", "style-src 'self' https://cdn.jsdelivr.net")


def _csp_for(path: str) -> str:
    return DOCS_CSP if path == "/docs" and not settings.is_production else CSP


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next: Callable) -> Response:
        response = await call_next(request)

        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        # strict-origin-when-cross-origin still sends the full URL to the
        # same origin; "no-referrer" is right here because reset links put
        # a one-time token in the query string.
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Permissions-Policy"] = (
            "geolocation=(), microphone=(), camera=(), payment=(), usb=()"
        )
        response.headers["Content-Security-Policy"] = _csp_for(request.url.path)
        response.headers["Cross-Origin-Opener-Policy"] = "same-origin"

        # Only meaningful over HTTPS, and dangerous on localhost - it would
        # pin a developer's browser to https for the whole machine.
        if settings.is_production:
            response.headers["Strict-Transport-Security"] = (
                "max-age=31536000; includeSubDomains"
            )

        # Do not advertise the server software. MutableHeaders supports
        # deletion but not .pop(), so check first.
        if "server" in response.headers:
            del response.headers["server"]
        return response


class RequestSizeLimitMiddleware:
    """Rejects oversized bodies before they are read into memory.

    Without this, a single request with a 2 GB body can exhaust a worker's
    memory - a denial of service that costs the attacker nothing. The bytes
    are counted as they arrive as well, because a chunked request declares
    no length at all.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        is_import = scope["path"].removeprefix("/v1") == "/activities/import"
        limit = settings.max_import_bytes if is_import else settings.max_request_bytes
        declared = Headers(scope=scope).get("content-length")
        if declared:
            refusal = None
            if not declared.isdecimal():
                refusal = JSONResponse({"detail": "Invalid Content-Length"}, status_code=400)
            elif int(declared) > limit:
                refusal = JSONResponse({"detail": "Request body too large"}, status_code=413)
            if refusal:
                await refusal(scope, receive, send)
                return

        received = 0

        async def counted_receive() -> Message:
            nonlocal received
            message = await receive()
            received += len(message.get("body", b""))
            if received > limit:
                raise HTTPException(status_code=413, detail="Request body too large")
            return message

        await self.app(scope, counted_receive, send)
