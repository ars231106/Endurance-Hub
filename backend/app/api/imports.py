from contextlib import contextmanager
from typing import Iterator, Optional

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, Request, status

from app.databases.database import SessionLocal
from app.dependencies import get_current_user, get_uow
from app.domain.sports import SPORTS
from app.models.user import User
from app.schemas.activity_schemas import ImportJobOut
from app.services import import_service, rate_limit
from app.unit_of_work import SqlUnitOfWork, UnitOfWork

router = APIRouter(prefix="/activities/import", tags=["activities"])


@contextmanager
def _own_uow() -> Iterator[SqlUnitOfWork]:
    # The request's session is finished with by the time the job runs.
    with SessionLocal() as db:
        yield SqlUnitOfWork(db)


async def uploaded(
    request: Request,
    # Asked for first, so a stranger's ten megabytes are never read.
    _user: User = Depends(get_current_user),
) -> bytes:
    data = await request.body()
    if not data:
        raise HTTPException(status_code=422, detail="The file is empty")
    return data


@router.post("", response_model=ImportJobOut, status_code=status.HTTP_202_ACCEPTED)
def import_activity_file(
    request: Request,
    background: BackgroundTasks,
    # Used only when the file does not name its sport.
    sport: str = "run",
    current_user: User = Depends(get_current_user),
    data: bytes = Depends(uploaded),
    uow: UnitOfWork = Depends(get_uow),
    zone: Optional[str] = Header(default=None, alias="X-Timezone"),
):
    """Takes the raw bytes of a GPX or FIT file as the request body, and
    answers with a job to ask about."""
    rate_limit.enforce(request, "import", current_user.email)
    if sport not in SPORTS:
        raise HTTPException(status_code=422, detail="Unknown activity type")

    user_id = current_user.id
    job = import_service.open_job(uow, user_id)
    background.add_task(
        import_service.run_job, _own_uow, lambda own: own.user(user_id),
        job["id"], user_id, data, zone, sport,
    )
    return job


@router.get("/{job_id}", response_model=ImportJobOut)
def import_status(
    job_id: int,
    uow: UnitOfWork = Depends(get_uow),
    current_user: User = Depends(get_current_user),
):
    return import_service.find_job(uow, current_user.id, job_id)
