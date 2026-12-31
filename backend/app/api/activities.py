import base64
from datetime import date as date_type
from typing import List, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response, status

from app.api.analytics import threshold_estimates
from app.dependencies import get_current_user, get_uow, local_today
from app.domain.rpe import Athlete, suggest_rpe
from app.domain.rpe import Session as TrainingSession
from app.domain.sports import DISTANCE_SPORTS
from app.models.user import User
from app.repositories.activities import MAX_ID
from app.schemas.activity_schemas import (
    ActivityCreate,
    ActivityOut,
    ActivityUpdate,
    RpeQuery,
    RpeSuggestion,
)
from app.services import activity_service, idempotency, rate_limit
from app.unit_of_work import UnitOfWork

router = APIRouter(prefix="/activities", tags=["activities"])

MAX_PAGE = 200
MAX_OFFSET = 1_000_000


def _encode_cursor(activity) -> str:
    raw = f"{activity.date.isoformat()}|{activity.id}"
    return base64.urlsafe_b64encode(raw.encode()).decode().rstrip("=")


def _decode_cursor(cursor: str):
    try:
        padded = cursor + "=" * (-len(cursor) % 4)
        day, raw_id = base64.urlsafe_b64decode(padded).decode().split("|")
        last_id = int(raw_id)
        if not 0 < last_id <= MAX_ID:
            raise ValueError("id out of range")
        return date_type.fromisoformat(day), last_id
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid cursor") from None


@router.post("", response_model=ActivityOut, status_code=status.HTTP_201_CREATED)
def create_activity(
    payload: ActivityCreate,
    request: Request,
    response: Response,
    uow: UnitOfWork = Depends(get_uow),
    current_user: User = Depends(get_current_user),
    today: date_type = Depends(local_today),
    idempotency_key: Optional[str] = Header(default=None, alias="Idempotency-Key"),
):
    rate_limit.enforce(request, "write", current_user.email)

    # A retry of a request whose response never arrived must not create a
    # second session. Returns the original response instead of repeating
    # the write.
    protected = idempotency.valid(idempotency_key)
    sent = payload.model_dump(mode="json")
    if protected:
        cached = idempotency.begin(current_user.id, idempotency_key, "POST /activities", sent)
        if cached is not None:
            response.status_code = cached["status"]
            response.headers["Idempotent-Replay"] = "true"
            return cached["body"]

    # user_id comes from the verified token, never from the request body -
    # clients cannot log activities as someone else.
    fields = {**payload.model_dump(), "date": payload.date or today}
    try:
        activity = activity_service.log_session(uow, current_user.id, fields)
    except Exception:
        if protected:
            idempotency.release(current_user.id, idempotency_key, "POST /activities")
        raise

    body = ActivityOut.model_validate(activity).model_dump()
    if protected:
        idempotency.remember(
            current_user.id, idempotency_key, "POST /activities", sent, 201, body
        )
    response.headers["ETag"] = activity_service.version_of(activity)
    return body


# POST although it changes nothing: heart rate is health data, and a query
# string would leave it in every access log along the way.
@router.post("/suggest-rpe", response_model=Optional[RpeSuggestion])
def suggest_session_rpe(
    payload: RpeQuery,
    uow: UnitOfWork = Depends(get_uow),
    current_user: User = Depends(get_current_user),
    today: date_type = Depends(local_today),
):
    """An effort score to offer while logging a session, or null."""
    pace = None
    if payload.activity_type in DISTANCE_SPORTS and payload.distance_km and payload.duration_min:
        estimates = threshold_estimates(uow, current_user, today)
        pace = estimates[payload.activity_type]["threshold_pace_min_per_km"]
    birth_year = current_user.birth_year
    return suggest_rpe(
        TrainingSession(payload.duration_min, payload.distance_km, payload.avg_hr),
        Athlete(
            age=today.year - birth_year if birth_year else None,
            recorded_max_hr=current_user.max_hr,
            resting_hr=current_user.resting_hr,
            threshold_pace=pace,
        ),
    )


@router.get("", response_model=List[ActivityOut])
def list_activities(
    response: Response,
    limit: int = 50,
    offset: int = 0,
    cursor: Optional[str] = None,
    uow: UnitOfWork = Depends(get_uow),
    current_user: User = Depends(get_current_user),
):
    """Newest first.

    Two pagination modes. `cursor` is the one to use: it carries the last
    row's (date, id) so the database can seek straight to the next page
    using the (user_id, date) index. `offset` is kept because the existing
    frontend uses it, but it degrades on deep pages - the database still
    has to walk and discard every skipped row.
    """
    limit = max(1, min(limit, MAX_PAGE))
    rows = uow.activities.page(
        current_user.id,
        limit,
        offset=max(0, min(offset, MAX_OFFSET)),
        after=_decode_cursor(cursor) if cursor else None,
    )

    # Returned as a header so the response body stays a plain array and
    # existing clients keep working.
    if len(rows) == limit:
        response.headers["X-Next-Cursor"] = _encode_cursor(rows[-1])
    return rows


@router.get("/{activity_id}", response_model=ActivityOut)
def get_activity(
    activity_id: int,
    response: Response,
    uow: UnitOfWork = Depends(get_uow),
    current_user: User = Depends(get_current_user),
):
    activity = activity_service.find(uow, current_user.id, activity_id)
    response.headers["ETag"] = activity_service.version_of(activity)
    return activity


# If-Match is optional on both writes, so existing clients are unaffected.
@router.put("/{activity_id}", response_model=ActivityOut)
def update_activity(
    activity_id: int,
    payload: ActivityUpdate,
    response: Response,
    uow: UnitOfWork = Depends(get_uow),
    current_user: User = Depends(get_current_user),
    if_match: Optional[str] = Header(default=None, alias="If-Match"),
):
    # exclude_unset -> only fields the client actually sent are applied,
    # so a partial update never wipes the other columns.
    changes = payload.model_dump(exclude_unset=True)
    activity = activity_service.edit_session(uow, current_user.id, activity_id, changes, if_match)
    response.headers["ETag"] = activity_service.version_of(activity)
    return activity


@router.delete("/{activity_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_activity(
    activity_id: int,
    uow: UnitOfWork = Depends(get_uow),
    current_user: User = Depends(get_current_user),
    if_match: Optional[str] = Header(default=None, alias="If-Match"),
):
    activity_service.delete_session(uow, current_user.id, activity_id, if_match)
    # 204 No Content: success with an intentionally empty response body.
