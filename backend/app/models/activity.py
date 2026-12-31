from datetime import date as date_type

from sqlalchemy import (
    CheckConstraint,
    Column,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    func,
)

from app.clock import utcnow
from app.models.base import Base


class Activity(Base):
    __tablename__ = "activities"

    id = Column(Integer, primary_key=True, index=True)
    # ondelete CASCADE so the database enforces the parent/child rule. The
    # purge routine deletes children explicitly too, but relying on
    # application code alone means one forgotten table leaves orphans or
    # raises a constraint error mid-purge.
    user_id = Column(
        Integer,
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    activity_type = Column(String, nullable=False)
    # Nullable: strength work, sports and classes have no meaningful
    # distance, so only distance-based sports fill this in.
    distance_km = Column(Float, nullable=True)
    duration_min = Column(Float, nullable=False)
    # RPE = Rate of Perceived Exertion (1-10). Every activity has one,
    # which is what lets training load compare a run to a gym session.
    rpe = Column(Integer, nullable=False)
    # Average heart rate for the session, if the user wears a monitor.
    # Optional everywhere - it supplements RPE rather than replacing it.
    avg_hr = Column(Integer, nullable=True)
    date = Column(Date, nullable=False, default=date_type.today, index=True)
    notes = Column(String, nullable=True)
    # Where an imported session came from, and its identity there. Both are
    # null for one typed in by hand.
    source = Column(String, nullable=True)
    external_id = Column(String, nullable=True)

    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    # Bumped by the ORM on update; used as the ETag source for optimistic
    # concurrency so two devices editing the same session cannot silently
    # overwrite each other. utcnow rather than func.now(): SQLite's clock
    # has one-second resolution, so two edits inside the same second would
    # share an ETag and the stale one would be accepted.
    updated_at = Column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=utcnow,
    )

    __table_args__ = (
        # The same rules Pydantic enforces, restated where they cannot be
        # bypassed. Validation in the application protects the API; a
        # constraint protects the data from anything else that writes to it
        # - a migration, a script, a future service.
        CheckConstraint("rpe >= 1 AND rpe <= 10", name="ck_activities_rpe_range"),
        CheckConstraint("duration_min > 0", name="ck_activities_duration_positive"),
        CheckConstraint(
            "distance_km IS NULL OR distance_km >= 0",
            name="ck_activities_distance_non_negative",
        ),
        # Every analytics query filters on user_id and ranges or orders on
        # date; this serves both in one pass.
        Index("ix_activities_user_date", "user_id", "date"),
        # A retried import must not log the session twice. Nulls count as
        # different from each other, so typed sessions are unaffected.
        Index(
            "uq_activities_user_source_external",
            "user_id", "source", "external_id",
            unique=True,
        ),
    )
