from datetime import datetime
from typing import Optional

from sqlalchemy.orm import Session

from app.models.import_job import ImportJob
from app.repositories.activities import MAX_ID


class SqlImportJobRepository:
    def __init__(self, db: Session) -> None:
        self._db = db

    def add(self, user_id: int) -> ImportJob:
        job = ImportJob(user_id=user_id)
        self._db.add(job)
        self._db.flush()
        self._db.refresh(job)  # the defaults are the database's
        return job

    def get(self, user_id: int, job_id: int) -> Optional[ImportJob]:
        if not 0 < job_id <= MAX_ID:
            return None
        return (
            self._db.query(ImportJob)
            .filter(ImportJob.id == job_id, ImportJob.user_id == user_id)
            .first()
        )

    def forget_before(self, user_id: int, moment: datetime) -> None:
        self._db.query(ImportJob).filter(
            ImportJob.user_id == user_id, ImportJob.created_at < moment
        ).delete()
