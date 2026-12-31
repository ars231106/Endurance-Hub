"""What happened to a user's activities, and who wants to know.

The code that logs a session should not have to know that a cache exists.
It announces the fact, and whoever cares subscribes.
"""

import logging
from collections import defaultdict
from dataclasses import dataclass
from typing import Callable, Dict, List, Type

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class ActivityEvent:
    user_id: int
    activity_id: int


class ActivityLogged(ActivityEvent):
    pass


class ActivityUpdated(ActivityEvent):
    pass


class ActivityDeleted(ActivityEvent):
    pass


Observer = Callable[[ActivityEvent], None]


class EventBus:
    def __init__(self) -> None:
        self._observers: Dict[Type[ActivityEvent], List[Observer]] = defaultdict(list)

    def subscribe(self, observer: Observer, *kinds: Type[ActivityEvent]) -> None:
        for kind in kinds:
            self._observers[kind].append(observer)

    def publish(self, event: ActivityEvent) -> None:
        for observer in self._observers[type(event)]:
            try:
                observer(event)
            except Exception:
                # The session is already saved. Failing the request now would
                # tell the user it was not, and they would log it again.
                log.exception("observer failed", extra={"event": type(event).__name__})
