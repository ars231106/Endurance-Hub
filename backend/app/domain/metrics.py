"""Training-status metrics derived from session-RPE load. No sensors needed.

Each metric is one class in METRICS, so adding one touches nothing else:
/analytics/{name} serves it from there.
"""

import statistics
from dataclasses import dataclass
from typing import Dict, NamedTuple, Optional, Protocol, Tuple

WINDOW_DAYS = 28


@dataclass(frozen=True)
class TrainingHistory:
    # The last WINDOW_DAYS days, today first, rest days as zero.
    daily_load: Tuple[float, ...]
    daily_km: Tuple[float, ...]
    # Days since the first session ever logged, not just within the window.
    history_days: int

    @property
    def acute_load(self) -> float:
        return sum(self.daily_load[:7])

    @property
    def chronic_load(self) -> float:
        return sum(self.daily_load) / 4  # 28 days as a weekly average


class MetricResult(NamedTuple):
    value: Optional[float]
    status: Optional[str] = None


class Metric(Protocol):
    name: str

    def compute(self, history: TrainingHistory) -> MetricResult: ...


class Acwr:
    """Acute (7d) load vs chronic (28d weekly average). Above ~1.5 marks the
    spikes associated with injury risk; below 0.8 suggests detraining."""

    name = "acwr"

    def compute(self, history: TrainingHistory) -> MetricResult:
        if history.history_days < 14 or history.chronic_load <= 0:
            return MetricResult(None, "building baseline")
        ratio = round(history.acute_load / history.chronic_load, 2)
        if ratio < 0.8:
            return MetricResult(ratio, "detraining")
        if ratio <= 1.3:
            return MetricResult(ratio, "optimal")
        if ratio <= 1.5:
            return MetricResult(ratio, "elevated")
        return MetricResult(ratio, "spike")


class Monotony:
    """Mean daily load / standard deviation across the week. Above ~2.0 means
    every day looks the same, which predicts staleness - good weeks have
    genuinely hard and easy days."""

    name = "monotony"

    def compute(self, history: TrainingHistory) -> MetricResult:
        week = history.daily_load[:7]
        mean = sum(week) / 7
        if mean == 0:
            return MetricResult(None, "no training logged this week")
        if sum(1 for load in week if load > 0) < 3:
            # Foster's ratio assumes a real training week; with one or two
            # sessions the rest days dominate the SD and it reads falsely low.
            return MetricResult(None, "needs 3+ training days")
        # Population standard deviation: these seven days are the whole
        # week, not a sample drawn from it.
        sd = statistics.pstdev(week)
        if sd == 0:
            # Identical load every single day is MAXIMUM monotony, not an
            # absence of it - the ratio is infinite, so report it capped.
            return MetricResult(5.0, "too uniform")
        ratio = round(mean / sd, 2)
        if ratio < 1.5:
            return MetricResult(ratio, "good variation")
        return MetricResult(ratio, "moderate" if ratio < 2.0 else "too uniform")


class Strain:
    """Weekly load x monotony. High volume AND high sameness is the
    combination that precedes breakdown."""

    name = "strain"

    def compute(self, history: TrainingHistory) -> MetricResult:
        monotony = Monotony().compute(history)
        if not monotony.value:
            return MetricResult(None, monotony.status)
        return MetricResult(round(history.acute_load * monotony.value))


class Mileage:
    """Kilometres over the last 7 days, distance sports only."""

    name = "mileage"

    def compute(self, history: TrainingHistory) -> MetricResult:
        return MetricResult(round(sum(history.daily_km[:7]), 2))


METRICS: Dict[str, Metric] = {m.name: m for m in (Acwr(), Monotony(), Strain(), Mileage())}
