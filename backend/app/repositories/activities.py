"""Every query on activities, in one place.

Services and endpoints ask questions in their own words and never see
SQLAlchemy, so they can be tested against a plain dictionary. Each method
takes the owner's id first: a query that forgets whose data it is reading
cannot be written by accident.
"""

from datetime import date
from typing import Any, Dict, List, NamedTuple, Optional, Protocol, Tuple

from sqlalchemy import and_, case, func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.domain.pacing import Effort
from app.domain.sports import DISTANCE_SPORTS
from app.models.activity import Activity

# Larger numbers do not fit the column, and the database raises on them.
MAX_ID = 2**31 - 1

# A session only counts as "distance based" when it actually recorded
# distance: NULL and 0 both mean it did not.
HAS_DISTANCE = and_(Activity.distance_km.isnot(None), Activity.distance_km > 0)
_KM = case((HAS_DISTANCE, Activity.distance_km), else_=0.0)
_LOAD = Activity.duration_min * Activity.rpe


class Totals(NamedTuple):
    sessions: int
    minutes: float
    rpe_sum: float
    km: float
    # Only the time spent covering distance, or a gym session would drag
    # the average pace down.
    distance_minutes: float
    longest_km: float
    distance_sessions: int


class GroupTotals(NamedTuple):
    sessions: int
    km: float
    minutes: float
    # Duration x RPE (the "session-RPE" method from sports science). It works
    # for every sport, which is why it is the headline metric.
    load: float


class ActivityRepository(Protocol):
    def add(self, user_id: int, **fields: Any) -> Any: ...
    def add_once(
        self, user_id: int, source: str, external_id: str, **fields: Any
    ) -> Optional[Any]: ...
    def get(self, user_id: int, activity_id: int, for_update: bool = False) -> Optional[Any]: ...
    def delete(self, activity: Any) -> None: ...
    def page(
        self, user_id: int, limit: int, offset: int = 0, after: Optional[Tuple[date, int]] = None
    ) -> List[Any]: ...
    def all_oldest_first(self, user_id: int) -> List[Any]: ...
    def totals(self, user_id: int) -> Totals: ...
    def by_day(self, user_id: int, since: date) -> Dict[date, GroupTotals]: ...
    def by_sport(self, user_id: int) -> Dict[str, GroupTotals]: ...
    def active_days(self, user_id: int) -> List[date]: ...
    def first_day(self, user_id: int) -> Optional[date]: ...
    def efforts(self, user_id: int, since: date) -> List[Effort]: ...
    def longest_distance(self, user_id: int) -> Optional[Any]: ...
    def longest_duration(self, user_id: int) -> Optional[Any]: ...
    def best_pace(self, user_id: int) -> Optional[Any]: ...


class SqlActivityRepository:
    def __init__(self, db: Session) -> None:
        self._db = db

    def _owned(self, user_id: int):
        return self._db.query(Activity).filter(Activity.user_id == user_id)

    # --- one session ------------------------------------------------------

    def add(self, user_id: int, **fields: Any) -> Activity:
        activity = Activity(user_id=user_id, **fields)
        self._db.add(activity)
        self._db.flush()  # assigns the id
        return activity

    def add_once(
        self, user_id: int, source: str, external_id: str, **fields: Any
    ) -> Optional[Activity]:
        """None if this one was imported before."""
        known = self._owned(user_id).filter(
            Activity.source == source, Activity.external_id == external_id
        )
        if known.first():
            return None
        try:
            # A savepoint, so losing a race to a second upload undoes this
            # row only and not the rest of the file.
            with self._db.begin_nested():
                return self.add(user_id, source=source, external_id=external_id, **fields)
        except IntegrityError:
            if known.first():
                return None
            raise

    def get(self, user_id: int, activity_id: int, for_update: bool = False) -> Optional[Activity]:
        # Filtering by BOTH ids means users can never touch each other's
        # activities - a wrong owner looks identical to "not found".
        if not 0 < activity_id <= MAX_ID:
            return None
        query = self._owned(user_id).filter(Activity.id == activity_id)
        if for_update:
            # Held until commit. Without it two edits could both pass the
            # If-Match check before either had written.
            query = query.with_for_update()
        return query.first()

    def delete(self, activity: Activity) -> None:
        self._db.delete(activity)

    # --- lists ------------------------------------------------------------

    def page(
        self, user_id: int, limit: int, offset: int = 0, after: Optional[Tuple[date, int]] = None
    ) -> List[Activity]:
        """Newest first. `after` seeks straight to the row using the
        (user_id, date) index; `offset` walks and discards every skipped one."""
        query = self._owned(user_id)
        if after:
            day, last_id = after
            # Matches the ORDER BY below: strictly older by date, or the
            # same date with a lower id.
            query = query.filter(
                (Activity.date < day) | ((Activity.date == day) & (Activity.id < last_id))
            )
        query = query.order_by(Activity.date.desc(), Activity.id.desc())
        if not after:
            query = query.offset(offset)
        return query.limit(limit).all()

    def all_oldest_first(self, user_id: int) -> List[Activity]:
        return self._owned(user_id).order_by(Activity.date, Activity.id).all()

    # --- aggregates -------------------------------------------------------
    # The database does the adding up and returns the answer, so ten years of
    # history cost the same as ten sessions.

    def totals(self, user_id: int) -> Totals:
        # Conditional sums give the distance-only and all-sports figures in
        # one pass instead of two queries.
        row = (
            self._db.query(
                func.count(Activity.id),
                func.sum(Activity.duration_min),
                func.sum(Activity.rpe),
                func.sum(_KM),
                func.sum(case((HAS_DISTANCE, Activity.duration_min), else_=0.0)),
                func.max(case((HAS_DISTANCE, Activity.distance_km), else_=None)),
                func.sum(case((HAS_DISTANCE, 1), else_=0)),
            )
            .filter(Activity.user_id == user_id)
            .one()
        )
        count, minutes, rpe, km, distance_minutes, longest, with_distance = row
        return Totals(
            count or 0, float(minutes or 0), float(rpe or 0), float(km or 0),
            float(distance_minutes or 0), float(longest or 0), int(with_distance or 0),
        )

    def _grouped(self, column, *filters) -> dict:
        rows = (
            self._db.query(
                column,
                func.count(Activity.id),
                func.sum(_KM),
                func.sum(Activity.duration_min),
                func.sum(_LOAD),
            )
            .filter(*filters)
            .group_by(column)
            .all()
        )
        return {
            key: GroupTotals(count or 0, float(km or 0), float(minutes or 0), float(load or 0))
            for key, count, km, minutes, load in rows
        }

    def by_day(self, user_id: int, since: date) -> Dict[date, GroupTotals]:
        # By day rather than by week: truncating a date to its week is
        # written differently in every database, and days are few enough.
        return self._grouped(Activity.date, Activity.user_id == user_id, Activity.date >= since)

    def by_sport(self, user_id: int) -> Dict[str, GroupTotals]:
        return self._grouped(Activity.activity_type, Activity.user_id == user_id)

    def active_days(self, user_id: int) -> List[date]:
        # DISTINCT, never the sessions themselves: ten in one day are one.
        rows = self._db.query(Activity.date).filter(Activity.user_id == user_id).distinct().all()
        return [day for (day,) in rows]

    def first_day(self, user_id: int) -> Optional[date]:
        return self._db.query(func.min(Activity.date)).filter(Activity.user_id == user_id).scalar()

    def efforts(self, user_id: int, since: date) -> List[Effort]:
        # Judging an effort is per row and per sport, so the rows do come back
        # to Python - but only five columns of one sport family since a date.
        rows = (
            self._db.query(
                Activity.id, Activity.activity_type, Activity.date,
                Activity.distance_km, Activity.duration_min,
            )
            .filter(
                Activity.user_id == user_id,
                Activity.date >= since,
                Activity.activity_type.in_(sorted(DISTANCE_SPORTS)),
                HAS_DISTANCE,
            )
            .all()
        )
        return [Effort(*row) for row in rows]

    # --- records ----------------------------------------------------------
    # Ties go to the session that got there first, so a record does not move
    # when it is only equalled.

    def longest_distance(self, user_id: int) -> Optional[Activity]:
        return (
            self._owned(user_id).filter(HAS_DISTANCE)
            .order_by(Activity.distance_km.desc(), Activity.date, Activity.id).first()
        )

    def longest_duration(self, user_id: int) -> Optional[Activity]:
        # Spans every sport - a three-hour match counts.
        return (
            self._owned(user_id)
            .order_by(Activity.duration_min.desc(), Activity.date, Activity.id).first()
        )

    def best_pace(self, user_id: int) -> Optional[Activity]:
        # Only efforts of at least 1 km, so a 50 m sprint cannot claim it.
        efforts = self._owned(user_id).filter(HAS_DISTANCE, Activity.distance_km >= 1)
        # In the athlete's main sport. Across sports the slowest ride beats
        # the fastest run, so a runner who cycled once lost their record.
        main = (
            efforts.with_entities(Activity.activity_type)
            .group_by(Activity.activity_type)
            .order_by(func.count(Activity.id).desc(), Activity.activity_type)
            .limit(1).scalar()
        )
        return (
            efforts.filter(Activity.activity_type == main)
            .order_by(Activity.duration_min / Activity.distance_km, Activity.date, Activity.id)
            .first()
        )
