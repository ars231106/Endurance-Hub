from datetime import date, timedelta
from typing import Iterable, NamedTuple


class Streaks(NamedTuple):
    current: int
    longest: int


def streaks(active_days: Iterable[date], today: date) -> Streaks:
    days = sorted(set(active_days))
    if not days:
        return Streaks(0, 0)

    longest = run = 1
    for earlier, later in zip(days, days[1:]):
        run = run + 1 if (later - earlier).days == 1 else 1
        longest = max(longest, run)

    # Counted back from today, or from yesterday, so a streak is not reported
    # broken at 9am before today's session is logged.
    day_set = set(days)
    day = today if today in day_set else today - timedelta(days=1)
    current = 0
    while day in day_set:
        current += 1
        day -= timedelta(days=1)
    return Streaks(current, longest)
