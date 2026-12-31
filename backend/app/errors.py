"""RFC 9457 Problem Details.

A bare `{"detail": "Activity not found"}` is fine for a human reading a
response and useless to a client trying to act on it: the only way to
distinguish "not found" from "not yours" from "rate limited" is to parse
English. Problem Details gives every error a stable machine-readable
`type` alongside the human `title`, so a client can branch on the code
and still show the sentence.

The `detail` key is kept as well, so the existing frontend and tests
continue to work unchanged - an error format change should not be a
breaking change.
"""

from typing import Any, Dict, Optional

from fastapi import Request
from fastapi.exception_handlers import http_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

# Base URI for the error vocabulary. Dereferenceable in a real
# deployment; here it is a stable identifier, which is what matters.
PROBLEM_BASE = "https://endurancehub-dyq3.onrender.com/problems"

# HTTP status -> problem type slug and title. Anything not listed falls
# back to a generic entry derived from the status code.
_PROBLEMS: Dict[int, tuple] = {
    400: ("invalid-request", "Invalid request"),
    401: ("unauthenticated", "Authentication required"),
    403: ("forbidden", "Not permitted"),
    404: ("not-found", "Resource not found"),
    409: ("conflict", "Conflict with current state"),
    413: ("payload-too-large", "Request body too large"),
    422: ("validation-failed", "Validation failed"),
    428: ("precondition-required", "Precondition required"),
    412: ("precondition-failed", "Precondition failed"),
    429: ("rate-limited", "Too many requests"),
    500: ("internal-error", "Internal server error"),
    503: ("unavailable", "Service unavailable"),
}


def problem(
    status: int,
    detail: str,
    *,
    request: Optional[Request] = None,
    type_slug: Optional[str] = None,
    title: Optional[str] = None,
    extra: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    slug, default_title = _PROBLEMS.get(status, (f"http-{status}", "Error"))
    body: Dict[str, Any] = {
        "type": f"{PROBLEM_BASE}/{type_slug or slug}",
        "title": title or default_title,
        "status": status,
        # Both keys on purpose: "detail" is what RFC 9457 calls the
        # human-readable explanation AND what every existing client of
        # this API already reads.
        "detail": detail,
    }
    if request is not None:
        body["instance"] = request.url.path
    from app.observability import request_id_var

    body["request_id"] = request_id_var.get()
    if extra:
        body.update(extra)
    return body


def _explain(error: Dict[str, Any]) -> str:
    message = error["msg"].removeprefix("Value error, ")
    # Our own validators write whole sentences; Pydantic's messages need the
    # name of the field to mean anything.
    if error["type"] == "value_error":
        return message
    names = [str(part) for part in error["loc"][1:]]
    return f"{'.'.join(names)}: {message}" if names else message


async def problem_validation_handler(request: Request, exc: RequestValidationError):
    """Renders a rejected request like every other error.

    FastAPI's default sends a list where clients expect a sentence, and
    echoes the input back - which includes passwords, and crashes on values
    such as NaN that JSON cannot carry.
    """
    errors = [
        {"loc": list(e["loc"]), "msg": e["msg"], "type": e["type"]} for e in exc.errors()
    ]
    detail = "; ".join(_explain(e) for e in errors)
    return JSONResponse(
        status_code=422,
        content=problem(422, detail, request=request, extra={"errors": errors}),
    )


async def problem_http_exception_handler(request: Request, exc: StarletteHTTPException):
    """Renders HTTPException as Problem Details, preserving its headers.

    The headers matter: 401 carries WWW-Authenticate and 429 carries
    Retry-After, and losing those would turn a well-behaved error into an
    opaque one.
    """
    if not isinstance(exc.detail, str):
        # Already-structured detail (rare) is passed through untouched.
        return await http_exception_handler(request, exc)

    return JSONResponse(
        status_code=exc.status_code,
        content=problem(exc.status_code, exc.detail, request=request),
        headers=getattr(exc, "headers", None),
    )
