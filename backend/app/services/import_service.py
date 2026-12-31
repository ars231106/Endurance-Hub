"""Turning an uploaded file into logged sessions.

The upload is answered at once and the work done afterwards, in the same
process. A queue would survive a restart, but it needs a worker, which is a
second service to pay for and watch. Here a restart loses only the file in
hand; the job is then reported as failed and the athlete sends it again,
which is safe because no session can be imported twice.
"""

import logging
import time
from datetime import date, datetime, timedelta
from typing import Any, Callable, Dict, Optional

from pydantic import ValidationError

from app.clock import as_aware, date_in, today_in, utcnow
from app.domain.events import ActivityLogged
from app.domain.pacing import LOOKBACK_DAYS, threshold_paces
from app.domain.rpe import Athlete, Session, suggest_rpe
from app.domain.sports import DISTANCE_SPORTS
from app.importers import ImportedSession, UnreadableFile, importer_for
from app.schemas.activity_schemas import ActivityCreate
from app.unit_of_work import UnitOfWork

log = logging.getLogger(__name__)

SOURCE = "file"
# The middle of the scale, when nothing in the file hints at the effort.
DEFAULT_RPE = 5
ABANDONED_AFTER = timedelta(minutes=5)
KEEP_JOBS_FOR = timedelta(days=1)


class ImportNotFound(Exception):
    pass


def as_dict(job: Any) -> Dict[str, Any]:
    status, error = job.status, job.error
    if status == "pending" and utcnow() - as_aware(job.created_at) > ABANDONED_AFTER:
        status, error = "failed", "The import was interrupted. Please upload the file again."
    return {
        "id": job.id, "status": status, "error": error,
        "created": job.created, "duplicates": job.duplicates,
    }


def open_job(uow: UnitOfWork, user_id: int) -> Dict[str, Any]:
    uow.import_jobs.forget_before(user_id, utcnow() - KEEP_JOBS_FOR)
    # Read before the commit. Reading after it would take a database
    # connection again and hold it while the import waits for one.
    answer = as_dict(uow.import_jobs.add(user_id))
    uow.commit()
    return answer


def find_job(uow: UnitOfWork, user_id: int, job_id: int) -> Dict[str, Any]:
    job = uow.import_jobs.get(user_id, job_id)
    if job is None:
        raise ImportNotFound
    return as_dict(job)


def athlete_of(user: Any, today: date, threshold_pace: Optional[float]) -> Athlete:
    return Athlete(
        age=today.year - user.birth_year if user.birth_year else None,
        recorded_max_hr=user.max_hr,
        resting_hr=user.resting_hr,
        threshold_pace=threshold_pace,
    )


def _estimated_rpe(found: ImportedSession, sport: str, user: Any, uow: UnitOfWork, today: date) -> int:
    pace = None
    if sport in DISTANCE_SPORTS:
        efforts = uow.activities.efforts(user.id, today - timedelta(days=LOOKBACK_DAYS))
        pace = threshold_paces(efforts)[sport]["threshold_pace_min_per_km"]
    suggestion = suggest_rpe(
        Session(found.duration_min, found.distance_km, found.avg_hr), athlete_of(user, today, pace)
    )
    return suggestion.rpe if suggestion else DEFAULT_RPE


def _fields(
    found: ImportedSession, user: Any, uow: UnitOfWork, zone: Optional[str], default_sport: str
) -> Dict[str, Any]:
    sport = found.activity_type or default_sport
    # Through the same checks as a session typed in by hand.
    try:
        checked = ActivityCreate(
            activity_type=sport,
            distance_km=round(found.distance_km, 2) or None,
            duration_min=round(found.duration_min, 1),
            rpe=_estimated_rpe(found, sport, user, uow, today_in(zone)),
            # A sensor that lost contact, not a session to refuse.
            avg_hr=found.avg_hr if found.avg_hr and 30 <= found.avg_hr <= 230 else None,
            # The day it was where the athlete is; watches record UTC.
            date=date_in(found.started_at, zone),
            notes="Imported. Effort is an estimate, so check it.",
        )
    except ValidationError as exc:
        error = exc.errors()[0]
        reason = error["msg"].removeprefix("Value error, ")
        field = str(error["loc"][0]).replace("_", " ") + ": " if error["loc"] else ""
        raise UnreadableFile(f"This workout cannot be imported. {field}{reason}") from None
    return checked.model_dump()


def _external_id(started_at: datetime) -> str:
    # The start, not a hash of the file: the same run exported twice, or once
    # as GPX and once as FIT, differs in bytes but began at the same second.
    return started_at.replace(microsecond=0).isoformat()


def import_file(
    uow: UnitOfWork, user: Any, data: bytes, zone: Optional[str], default_sport: str
) -> Dict[str, int]:
    created = duplicates = 0
    # Every session is checked before the first is saved, so a bad last one
    # does not leave half a triathlon behind.
    checked = [
        (found, _fields(found, user, uow, zone, default_sport))
        for found in importer_for(data).read(data)
    ]
    for found, fields in checked:
        activity = uow.activities.add_once(
            user.id, SOURCE, _external_id(found.started_at), **fields
        )
        if activity is None:
            duplicates += 1
            continue
        created += 1
        uow.record(ActivityLogged(user.id, activity.id))
    return {"created": created, "duplicates": duplicates}


def run_job(
    open_uow: Callable[[], Any], find_user: Callable[[Any], Any], job_id: int, user_id: int,
    data: bytes, zone: Optional[str], default_sport: str,
) -> None:
    started = time.perf_counter()
    with open_uow() as uow:
        job = uow.import_jobs.get(user_id, job_id)
        user = find_user(uow)
        if job is None or user is None:
            return  # the account was deleted meanwhile
        try:
            counts = import_file(uow, user, data, zone, default_sport)
            job.status, job.created, job.duplicates = "done", counts["created"], counts["duplicates"]
            uow.commit()
        except Exception as exc:  # noqa: BLE001
            # All of a file or none of it, so that trying again is simple.
            uow.rollback()
            job = uow.import_jobs.get(user_id, job_id)
            if isinstance(exc, UnreadableFile):
                reason = str(exc)
            else:
                reason = "Something went wrong while reading this file"
                log.exception("import failed", extra={"job_id": job_id})
            if job is not None:
                job.status, job.error = "failed", reason
                uow.commit()
    log.info(
        "import finished",
        extra={"job_id": job_id, "bytes": len(data),
               "duration_ms": round((time.perf_counter() - started) * 1000, 1)},
    )
