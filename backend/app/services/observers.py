"""Who listens when a session is logged, changed or deleted.

Records, streaks and weekly progress need no listener of their own: they are
worked out from the sessions when read, so dropping the cached copy is all it
takes for every one of them to be right again.
"""

from app.domain.events import (
    ActivityDeleted,
    ActivityEvent,
    ActivityLogged,
    ActivityUpdated,
    EventBus,
)
from app.observability import metrics
from app.services import cache

bus = EventBus()


def forget_cached_analytics(event: ActivityEvent) -> None:
    cache.new_generation(f"analytics:{event.user_id}")


def count_event(event: ActivityEvent) -> None:
    metrics.count_event(type(event).__name__)


for _observer in (forget_cached_analytics, count_event):
    bus.subscribe(_observer, ActivityLogged, ActivityUpdated, ActivityDeleted)
