"""Time, in one place.

`datetime.utcnow()` returns a NAIVE datetime - one with no timezone
attached. That is fine until it meets a timezone-aware value, at which
point Python raises "can't compare offset-naive and offset-aware
datetimes", or worse, Postgres silently interprets it in the server's
local zone. Mixing the two is one of the classic ways a system gets
subtly wrong times for months before anyone notices.

Every timestamp column in this app is `DateTime(timezone=True)`, so every
timestamp the app produces has to be aware too. One function, used
everywhere, is how that stays true.
"""

from datetime import date, datetime, timedelta, timezone
from typing import Optional
from zoneinfo import ZoneInfo


def utcnow() -> datetime:
    """The current moment, timezone-aware, in UTC."""
    return datetime.now(timezone.utc)


def utc_in(**delta) -> datetime:
    """utcnow() plus a timedelta, e.g. utc_in(minutes=10)."""
    return utcnow() + timedelta(**delta)


def date_in(moment: datetime, zone: Optional[str]) -> date:
    """The calendar date of a moment in an IANA zone, or in UTC if unusable.

    The name is client input. A bad one falls back rather than failing: a
    date that is off for a few hours beats a dashboard that will not load.
    """
    try:
        return moment.astimezone(ZoneInfo(zone or "UTC")).date()
    except (KeyError, ValueError, OSError):
        # OSError: a zone name is a file path, so "America" is a directory.
        return moment.astimezone(timezone.utc).date()


def today_in(zone: Optional[str]) -> date:
    return date_in(utcnow(), zone)


def as_aware(value: datetime) -> datetime:
    """Treats a naive datetime as UTC.

    Rows written before the timezone migration are naive when they come
    back from SQLite (Postgres returns them aware). This makes comparisons
    against them safe instead of raising.
    """
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value
