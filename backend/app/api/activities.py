import base64
import hashlib
from datetime import date as date_type
from typing import List, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Request, Response, status
from sqlalchemy.orm import Session

from app.api.analytics import invalidate_user_cache, threshold_estimates
from app.databases.database import get_db
from app.dependencies import get_current_user, local_today
from app.domain.rpe import Athlete, suggest_rpe
from app.domain.rpe import Session as TrainingSession
from app.domain.sports import DISTANCE_SPORTS, sport_named
from app.models.activity import Activity
from app.models.user import User
from app.schemas.activity_schemas import (
    ActivityCreate,
    ActivityOut,
    ActivityUpdate,
    RpeQuery,
    RpeSuggestion,
)
from app.services import idempotency, rate_limit

router = APIRouter(prefix="/activities", tags=["activities"])

MAX_PAGE = 200
# Larger numbers do not fit the column, and the database raises on them.
MAX_ID = 2**31 - 1
MAX_OFFSET = 1_000_000


def get_owned_activity(
    activity_id: int, db: Session, user: User, for_update: bool = False
) -> Activity:
    # Filtering by BOTH id and user_id means users can never touch each
    # other's activities - a wrong owner looks identical to "not found".
    query = db.query(Activity).filter(Activity.id == activity_id, Activity.user_id == user.id)
    if for_update:
        # Held until commit. Without it two edits could both pass the
        # If-Match check before either had written.
        query = query.with_for_update()
    activity = query.first() if 0 < activity_id <= MAX_ID else None
    if activity is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Activity not found",
        )
    return activity


def _etag(activity: Activity) -> str:
    """A version marker for one activity.

    Derived from the row's own id and updated_at, so it changes whenever
    the row changes and never collides across rows. Weak-validator syntax
    because this is a semantic equivalence, not a byte-for-byte one.
    """
    stamp = activity.updated_at.isoformat() if activity.updated_at else "0"
    return 'W/"' + hashlib.sha256(f"{activity.id}:{stamp}".encode()).hexdigest()[:24] + '"'


def _encode_cursor(activity: Activity) -> str:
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
    db: Session = Depends(get_db),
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
    activity = Activity(
        user_id=current_user.id,
        activity_type=payload.activity_type,
        distance_km=payload.distance_km,
        duration_min=payload.duration_min,
        rpe=payload.rpe,
        avg_hr=payload.avg_hr,
        date=payload.date or today,
        notes=payload.notes,
    )
    db.add(activity)
    try:
        db.commit()
    except Exception:
        if protected:
            idempotency.release(current_user.id, idempotency_key, "POST /activities")
        raise
    db.refresh(activity)
    # Every cached analytics response for this user is now stale.
    invalidate_user_cache(current_user.id)

    body = ActivityOut.model_validate(activity).model_dump()
    if protected:
        idempotency.remember(
            current_user.id, idempotency_key, "POST /activities", sent, 201, body
        )
    response.headers["ETag"] = _etag(activity)
    return body


# POST although it changes nothing: heart rate is health data, and a query
# string would leave it in every access log along the way.
@router.post("/suggest-rpe", response_model=Optional[RpeSuggestion])
def suggest_session_rpe(
    payload: RpeQuery,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    today: date_type = Depends(local_today),
):
    """An effort score to offer while logging a session, or null."""
    pace = None
    if payload.activity_type in DISTANCE_SPORTS and payload.distance_km and payload.duration_min:
        estimates = threshold_estimates(db, current_user, today)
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
    db: Session = Depends(get_db),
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
    query = db.query(Activity).filter(Activity.user_id == current_user.id)

    # Order matters when building this, and not just in SQL: SQLAlchemy
    # refuses to apply criteria or ORDER BY to a query that already
    # carries LIMIT/OFFSET, because the result would silently differ from
    # what you wrote. So: filter, then order, then paginate.
    if cursor:
        last_date, last_id = _decode_cursor(cursor)
        # Keyset condition matching the ORDER BY below: strictly older by
        # date, or the same date with a lower id.
        query = query.filter(
            (Activity.date < last_date)
            | ((Activity.date == last_date) & (Activity.id < last_id))
        )

    query = query.order_by(Activity.date.desc(), Activity.id.desc())

    if not cursor:
        query = query.offset(max(0, min(offset, MAX_OFFSET)))

    rows = query.limit(limit).all()

    # Returned as a header so the response body stays a plain array and
    # existing clients keep working.
    if len(rows) == limit:
        response.headers["X-Next-Cursor"] = _encode_cursor(rows[-1])
    return rows


@router.get("/{activity_id}", response_model=ActivityOut)
def get_activity(
    activity_id: int,
    response: Response,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    activity = get_owned_activity(activity_id, db, current_user)
    response.headers["ETag"] = _etag(activity)
    return activity


@router.put("/{activity_id}", response_model=ActivityOut)
def update_activity(
    activity_id: int,
    payload: ActivityUpdate,
    response: Response,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    if_match: Optional[str] = Header(default=None, alias="If-Match"),
):
    activity = get_owned_activity(activity_id, db, current_user, for_update=True)

    # Optimistic concurrency. Two devices editing the same session would
    # otherwise silently last-write-wins; with If-Match the second one is
    # told its copy is stale instead of destroying the first one's edit.
    # Optional, so existing clients are unaffected.
    if if_match is not None and if_match.strip() != "*":
        if if_match.strip() != _etag(activity):
            raise HTTPException(
                status_code=status.HTTP_412_PRECONDITION_FAILED,
                detail="This activity was modified elsewhere. Reload and try again.",
            )

    # exclude_unset -> only fields the client actually sent are applied,
    # so a partial update never wipes the other columns.
    for field, value in payload.model_dump(exclude_unset=True).items():
        setattr(activity, field, value)

    # Switching type can invalidate the distance, so re-check the pairing
    # against the final state of the row.
    try:
        activity.distance_km = sport_named(activity.activity_type).distance_to_store(
            activity.distance_km
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=str(exc)
        ) from None

    db.commit()
    db.refresh(activity)
    invalidate_user_cache(current_user.id)
    response.headers["ETag"] = _etag(activity)
    return activity


@router.delete("/{activity_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_activity(
    activity_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    if_match: Optional[str] = Header(default=None, alias="If-Match"),
):
    activity = get_owned_activity(activity_id, db, current_user, for_update=True)

    if if_match is not None and if_match.strip() != "*":
        if if_match.strip() != _etag(activity):
            raise HTTPException(
                status_code=status.HTTP_412_PRECONDITION_FAILED,
                detail="This activity was modified elsewhere. Reload and try again.",
            )

    db.delete(activity)
    db.commit()
    invalidate_user_cache(current_user.id)
    # 204 No Content: success with an intentionally empty response body.
