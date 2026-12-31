"""One request's changes, saved together and announced afterwards."""

from typing import List, Optional, Protocol

from sqlalchemy.orm import Session

from app.domain.events import ActivityEvent, EventBus
from app.models.user import User
from app.repositories.activities import ActivityRepository, SqlActivityRepository
from app.repositories.import_jobs import SqlImportJobRepository
from app.services.observers import bus


class UnitOfWork(Protocol):
    activities: ActivityRepository
    import_jobs: SqlImportJobRepository

    def record(self, event: ActivityEvent) -> None: ...
    def commit(self) -> None: ...
    def rollback(self) -> None: ...


class SqlUnitOfWork:
    def __init__(self, db: Session, events: EventBus = bus) -> None:
        self._db, self._bus = db, events
        self._events: List[ActivityEvent] = []
        self.activities = SqlActivityRepository(db)
        self.import_jobs = SqlImportJobRepository(db)

    def user(self, user_id: int) -> Optional[User]:
        return self._db.get(User, user_id)

    def record(self, event: ActivityEvent) -> None:
        self._events.append(event)

    def commit(self) -> None:
        # Announced only once it is true. An observer told earlier could
        # refill the cache from a database that had not changed yet.
        self._db.commit()
        events, self._events = self._events, []
        for event in events:
            self._bus.publish(event)

    def rollback(self) -> None:
        self._db.rollback()
        self._events = []
