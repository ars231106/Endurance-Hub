"""Training analytics.

Every endpoint here used to load a user's entire activity history into
Python and loop over it. That is O(all history) per request, and the
dashboard calls seven of these on load - so opening it read the full table
seven times.

The rewrite pushes the work into SQL. Aggregation happens inside Postgres
and one row comes back, so a user with ten years of data costs the same as
one with ten sessions. Where per-row logic genuinely cannot be expressed in
portable SQL (the threshold tiers), the query is narrowed by date and sport
first, so only a bounded slice is ever materialised.

Responses are cached per user for a short TTL and invalidated on write, so
the common case - a dashboard refreshed repeatedly - costs nothing.
"""

from datetime import date, timedelta
from typing import Any, Callable, Dict, Optional

from fastapi import APIRouter, Depends, HTTPException

from app.config import settings
from app.dependencies import get_current_user, get_uow, local_today
from app.domain.metrics import METRICS, WINDOW_DAYS, TrainingHistory
from app.domain.pacing import LOOKBACK_DAYS, race_predictions, threshold_paces
from app.domain.streaks import streaks
from app.models.user import User
from app.services import cache
from app.unit_of_work import UnitOfWork

router = APIRouter(prefix="/analytics", tags=["analytics"])


def _cached(user: User, name: str, compute: Callable[[], Any], **params) -> Any:
    """Serves a computed response from Redis when it is still fresh.

    Keyed by user so one athlete's data can never be served to another -
    the single most dangerous bug a cache can introduce. Anything relative
    to the current day must also pass `today`, or yesterday's answer is
    served after midnight and one time zone's answer to another.
    """
    if settings.analytics_cache_seconds <= 0:
        return compute()

    # Read before computing: if a write lands meanwhile, the answer is stored
    # under a name nobody will ask for again.
    generation = cache.generation(f"analytics:{user.id}")
    if generation is None:
        return compute()
    suffix = ":".join(f"{k}={v}" for k, v in sorted(params.items()))
    key = f"analytics:{user.id}:{generation}:{name}" + (f":{suffix}" if suffix else "")

    hit = cache.cache_get(key)
    if hit is not None:
        return hit

    value = compute()
    cache.cache_set(key, value, settings.analytics_cache_seconds)
    return value


# --- summary --------------------------------------------------------------

@router.get("/summary")
def summary(uow: UnitOfWork = Depends(get_uow), current_user: User = Depends(get_current_user)):
    def compute():
        t = uow.activities.totals(current_user.id)
        return {
            "total_activities": t.sessions,
            "total_distance_km": round(t.km, 2),
            "total_duration_min": round(t.minutes, 1),
            "avg_pace_min_per_km": round(t.distance_minutes / t.km, 2) if t.km else None,
            "avg_rpe": round(t.rpe_sum / t.sessions, 1) if t.sessions else None,
            "longest_activity_km": round(t.longest_km, 2),
            "distance_sessions": t.distance_sessions,
            "other_sessions": t.sessions - t.distance_sessions,
        }

    return _cached(current_user, "summary", compute)


# --- weekly ---------------------------------------------------------------

@router.get("/weekly")
def weekly(
    weeks: int = 8,
    uow: UnitOfWork = Depends(get_uow),
    current_user: User = Depends(get_current_user),
    today: date = Depends(local_today),
):
    weeks = max(1, min(weeks, 52))

    def compute():
        # Anchor every bucket to a Monday so weeks line up with the calendar.
        this_monday = today - timedelta(days=today.weekday())
        window_start = this_monday - timedelta(weeks=weeks - 1)

        by_day = uow.activities.by_day(current_user.id, window_start)

        buckets = []
        for i in range(weeks):
            week_start = window_start + timedelta(weeks=i)
            days = [week_start + timedelta(days=d) for d in range(7)]
            found = [by_day[d] for d in days if d in by_day]
            buckets.append({
                "week_start": week_start.isoformat(),
                "activities": sum(f.sessions for f in found),
                "distance_km": round(sum(f.km for f in found), 2),
                "duration_min": round(sum(f.minutes for f in found), 1),
                "training_load": round(sum(f.load for f in found)),
            })
        return buckets

    return _cached(current_user, "weekly", compute, weeks=weeks, today=today)


# --- records --------------------------------------------------------------

def _as_record(a: Optional[Any]) -> Optional[dict]:
    if a is None:
        return None
    return {
        "id": a.id,
        "date": a.date.isoformat(),
        "activity_type": a.activity_type,
        "distance_km": a.distance_km,
        "duration_min": a.duration_min,
        "pace_min_per_km": round(a.duration_min / a.distance_km, 2) if a.distance_km else None,
    }


@router.get("/records")
def records(uow: UnitOfWork = Depends(get_uow), current_user: User = Depends(get_current_user)):
    def compute():
        return {
            "longest_distance": _as_record(uow.activities.longest_distance(current_user.id)),
            "longest_duration": _as_record(uow.activities.longest_duration(current_user.id)),
            "best_pace": _as_record(uow.activities.best_pace(current_user.id)),
        }

    return _cached(current_user, "records", compute)


# --- streak ---------------------------------------------------------------

@router.get("/streak")
def streak(
    uow: UnitOfWork = Depends(get_uow),
    current_user: User = Depends(get_current_user),
    today: date = Depends(local_today),
):
    def compute():
        found = streaks(uow.activities.active_days(current_user.id), today)
        return {"current_streak": found.current, "longest_streak": found.longest}

    return _cached(current_user, "streak", compute, today=today)


# --- load metrics ---------------------------------------------------------

def _training_history(uow: UnitOfWork, user: User, today: date) -> TrainingHistory:
    by_day = uow.activities.by_day(user.id, today - timedelta(days=WINDOW_DAYS - 1))
    window = [by_day.get(today - timedelta(days=i)) for i in range(WINDOW_DAYS)]
    # History length needs the earliest date overall, not just the window.
    earliest = uow.activities.first_day(user.id)
    return TrainingHistory(
        daily_load=tuple(day.load if day else 0.0 for day in window),
        daily_km=tuple(day.km if day else 0.0 for day in window),
        history_days=(today - earliest).days + 1 if earliest else 0,
    )


@router.get("/load-metrics")
def load_metrics(
    uow: UnitOfWork = Depends(get_uow),
    current_user: User = Depends(get_current_user),
    today: date = Depends(local_today),
):
    """The dashboard's training-status card. See domain/metrics.py."""
    def compute():
        history = _training_history(uow, current_user, today)
        acwr = METRICS["acwr"].compute(history)
        monotony = METRICS["monotony"].compute(history)
        return {
            "acute_load": round(history.acute_load),
            "chronic_load": round(history.chronic_load),
            "acwr": acwr.value,
            "acwr_status": acwr.status,
            "monotony": monotony.value,
            "monotony_status": monotony.status,
            "strain": METRICS["strain"].compute(history).value,
            "history_days": history.history_days,
            # Oldest first, so the frontend can draw it straight as a sparkline.
            "daily_load": [round(v) for v in reversed(history.daily_load)],
        }

    return _cached(current_user, "load-metrics", compute, today=today)


# --- thresholds -----------------------------------------------------------

def threshold_estimates(uow: UnitOfWork, current_user: User, today: date) -> Dict[str, dict]:
    """Estimated threshold pace for every distance sport. See domain/pacing.py."""
    def compute():
        since = today - timedelta(days=LOOKBACK_DAYS)
        return threshold_paces(uow.activities.efforts(current_user.id, since))

    return _cached(current_user, "thresholds", compute, today=today)


@router.get("/thresholds")
def thresholds(
    uow: UnitOfWork = Depends(get_uow),
    current_user: User = Depends(get_current_user),
    today: date = Depends(local_today),
):
    return threshold_estimates(uow, current_user, today)


@router.get("/race-predictions")
def race_times(
    uow: UnitOfWork = Depends(get_uow),
    current_user: User = Depends(get_current_user),
    today: date = Depends(local_today),
):
    """Expected 5K to marathon times, from recent running."""
    def compute():
        since = today - timedelta(days=LOOKBACK_DAYS)
        return race_predictions(uow.activities.efforts(current_user.id, since))

    return _cached(current_user, "race-predictions", compute, today=today)


# --- by sport -------------------------------------------------------------

@router.get("/by-sport")
def by_sport(uow: UnitOfWork = Depends(get_uow), current_user: User = Depends(get_current_user)):
    """Totals grouped by sport - powers the per-sport goal tracking."""
    def compute():
        return {
            sport: {
                "activities": t.sessions,
                "distance_km": round(t.km, 2),
                "duration_min": round(t.minutes, 1),
                "training_load": round(t.load),
            }
            for sport, t in uow.activities.by_sport(current_user.id).items()
        }

    return _cached(current_user, "by-sport", compute)


# --- one metric by name ---------------------------------------------------

# Declared last: routes match in order, so every fixed path above wins.
@router.get("/{name}")
def metric(
    name: str,
    uow: UnitOfWork = Depends(get_uow),
    current_user: User = Depends(get_current_user),
    today: date = Depends(local_today),
):
    """Any metric in the registry: acwr, monotony, strain, mileage."""
    # Checked before the cache, so made-up names cannot fill it with keys.
    found = METRICS.get(name)
    if found is None:
        raise HTTPException(status_code=404, detail="Unknown metric")

    def compute():
        value, status = found.compute(_training_history(uow, current_user, today))
        return {"name": name, "value": value, "status": status}

    return _cached(current_user, f"metric-{name}", compute, today=today)
