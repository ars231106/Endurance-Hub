"""Suggesting an RPE for a session.

RPE is subjective by definition, so this only nudges the slider: nothing here
knows about heat, sleep, altitude or fatigue. Each estimator is one way to
read a session; they are tried best evidence first, and one that lacks the
data it needs returns None to pass the session on.
"""

import math
from dataclasses import dataclass
from typing import Any, Dict, Optional, Protocol, Tuple


@dataclass(frozen=True)
class Session:
    duration_min: Optional[float] = None
    distance_km: Optional[float] = None
    avg_hr: Optional[float] = None


@dataclass(frozen=True)
class Athlete:
    age: Optional[int] = None
    recorded_max_hr: Optional[int] = None
    resting_hr: Optional[int] = None
    # Minutes per km for the sport in question; None for duration-only sports.
    threshold_pace: Optional[float] = None

    @property
    def max_hr(self) -> Optional[int]:
        if self.recorded_max_hr:
            return self.recorded_max_hr
        if self.age is None:
            return None
        # Tanaka (2001) is more accurate across ages than the old 220-age.
        return _round(208 - 0.7 * self.age)


@dataclass(frozen=True)
class Suggestion:
    rpe: int
    via: str
    # What the estimate was based on, so the UI can show its working.
    basis: Dict[str, Any]


class RpeEstimator(Protocol):
    def estimate(self, session: Session, athlete: Athlete) -> Optional[Suggestion]: ...


def _round(value: float) -> int:
    # Halves go up. Python's round() sends 6.5 to 6, half a point too easy.
    return math.floor(value + 0.5)


def _on_scale(value: float) -> int:
    return _round(max(1.0, min(10.0, value)))


def _usable_hr(session: Session, athlete: Athlete) -> bool:
    # A little over the max is normal, as the max is often an estimate. Far
    # over is a typo or a bad sensor, so leave the session to the pace.
    return bool(session.avg_hr and athlete.max_hr and session.avg_hr <= athlete.max_hr + 10)


class HeartRateReserve:
    """Karvonen: where the session sits between resting and max heart rate,
    which is what actually tracks internal load. Maps near 1:1 onto RPE."""

    def estimate(self, session: Session, athlete: Athlete) -> Optional[Suggestion]:
        rest = athlete.resting_hr
        if not _usable_hr(session, athlete) or not rest or athlete.max_hr <= rest:
            return None
        share = (session.avg_hr - rest) / (athlete.max_hr - rest)
        return Suggestion(_on_scale(share * 10), "hr", {
            "method": "heart rate reserve", "percent": _round(share * 100),
            "max_hr": athlete.max_hr,
        })


class PercentOfMaxHr:
    """The fallback with no resting heart rate on file. Shifted, because even
    resting sits around 40% of max."""

    def estimate(self, session: Session, athlete: Athlete) -> Optional[Suggestion]:
        if not _usable_hr(session, athlete):
            return None
        percent = session.avg_hr / athlete.max_hr * 100
        return Suggestion(_on_scale((percent - 50) / 5), "hr", {
            "method": "% of max HR", "percent": _round(percent), "max_hr": athlete.max_hr,
        })


class PaceAgainstThreshold:
    """No hardware needed, but distance sports only."""

    def estimate(self, session: Session, athlete: Athlete) -> Optional[Suggestion]:
        if not athlete.threshold_pace or not session.duration_min:
            return None
        # Under 300 m, a few seconds of stopwatch error swamps the pace.
        if not session.distance_km or session.distance_km < 0.3:
            return None
        intensity = athlete.threshold_pace / (session.duration_min / session.distance_km)
        return Suggestion(_on_scale(1 + 9 * (intensity - 0.55) / (1.05 - 0.55)), "pace", {
            "intensity": round(intensity, 2), "threshold_pace": athlete.threshold_pace,
        })


ESTIMATORS: Tuple[RpeEstimator, ...] = (
    HeartRateReserve(), PercentOfMaxHr(), PaceAgainstThreshold(),
)


def suggest_rpe(session: Session, athlete: Athlete) -> Optional[Suggestion]:
    for estimator in ESTIMATORS:
        suggestion = estimator.estimate(session, athlete)
        if suggestion is not None:
            return suggestion
    return None
