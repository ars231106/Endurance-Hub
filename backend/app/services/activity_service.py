"""Logging, editing and deleting sessions.

Knows neither HTTP nor SQL: it works on any UnitOfWork and says what went
wrong in its own terms, which the API turns into status codes.
"""

import hashlib
from typing import Any, Dict, Optional

from app.domain.events import ActivityDeleted, ActivityLogged, ActivityUpdated
from app.domain.sports import sport_named
from app.unit_of_work import UnitOfWork


class ActivityNotFound(Exception):
    pass


class StaleActivity(Exception):
    """The caller's copy is older than the saved one."""


class InvalidActivity(Exception):
    pass


def version_of(activity: Any) -> str:
    """An ETag for one session: changes whenever the row does, and never
    collides across rows. Weak-validator syntax because it promises the same
    meaning, not the same bytes."""
    stamp = activity.updated_at.isoformat() if activity.updated_at else "0"
    return 'W/"' + hashlib.sha256(f"{activity.id}:{stamp}".encode()).hexdigest()[:24] + '"'


def find(uow: UnitOfWork, user_id: int, activity_id: int, for_update: bool = False) -> Any:
    activity = uow.activities.get(user_id, activity_id, for_update=for_update)
    if activity is None:
        raise ActivityNotFound
    return activity


def _find_current(
    uow: UnitOfWork, user_id: int, activity_id: int, expected_version: Optional[str]
) -> Any:
    # Two devices editing the same session would otherwise silently
    # last-write-wins; a caller that names the version it saw is told its
    # copy is stale instead of destroying the other edit.
    activity = find(uow, user_id, activity_id, for_update=True)
    wanted = (expected_version or "*").strip()
    if wanted != "*" and wanted != version_of(activity):
        raise StaleActivity
    return activity


def log_session(uow: UnitOfWork, user_id: int, fields: Dict[str, Any]) -> Any:
    activity = uow.activities.add(user_id, **fields)
    uow.record(ActivityLogged(user_id, activity.id))
    uow.commit()
    return activity


def edit_session(
    uow: UnitOfWork, user_id: int, activity_id: int, changes: Dict[str, Any],
    expected_version: Optional[str] = None,
) -> Any:
    activity = _find_current(uow, user_id, activity_id, expected_version)
    merged = {
        "activity_type": activity.activity_type, "distance_km": activity.distance_km, **changes,
    }
    # Checked against the final state of the session: changing only the type
    # can make the distance it already has wrong.
    try:
        merged["distance_km"] = sport_named(merged["activity_type"]).distance_to_store(
            merged["distance_km"]
        )
    except ValueError as exc:
        raise InvalidActivity(str(exc)) from None

    for field, value in merged.items():
        setattr(activity, field, value)
    uow.record(ActivityUpdated(user_id, activity.id))
    uow.commit()
    return activity


def delete_session(
    uow: UnitOfWork, user_id: int, activity_id: int, expected_version: Optional[str] = None
) -> None:
    activity = _find_current(uow, user_id, activity_id, expected_version)
    uow.activities.delete(activity)
    uow.record(ActivityDeleted(user_id, activity_id))
    uow.commit()
