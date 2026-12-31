"""Estimating what an athlete can hold from what they have done.

Riegel (1981): race times grow with distance by a power law, so one effort
says something about every other distance.
"""

from dataclasses import dataclass
from datetime import date
from typing import Dict, Iterable, List, Optional, Tuple

from app.domain.sports import DISTANCE_SPORTS

RIEGEL_TIME_EXPONENT = 1.06

# Only recent sessions count. Without a window, a personal best from a year
# ago would keep the estimate optimistic forever, so every session after a
# break would be scored as too easy.
LOOKBACK_DAYS = 90

# --- threshold pace -------------------------------------------------------
# A session at least this long, past its sport's minimum distance, counts directly.
MIN_MINUTES = 15
# Shorter efforts still say something about fitness, so they're used as a
# second-choice estimate rather than being thrown away - otherwise a
# beginner whose longest run is 2 km would never get a personal number.
SHORT_MIN_MINUTES = 8
# Threshold pace is roughly the effort you could hold for this long.
TARGET_MINUTES = 60
# The same law rearranged for pace: a 20-minute effort implies a pace roughly
# 7% slower over an hour, a 10-minute one roughly 11%.
PACE_EXPONENT = 0.06
# Ceiling so a very short, very fast effort can't produce a wild estimate.
MAX_FACTOR = 1.15


@dataclass(frozen=True)
class Effort:
    """One session that covered a distance."""

    activity_id: int
    sport: str
    date: date
    distance_km: float
    duration_min: float

    @property
    def pace(self) -> float:
        return self.duration_min / self.distance_km

    @property
    def hour_pace(self) -> float:
        """This pace, corrected to what the athlete could hold for an hour."""
        return self.pace * min((TARGET_MINUTES / self.duration_min) ** PACE_EXPONENT, MAX_FACTOR)

    def as_basis(self) -> dict:
        return {
            "activity_id": self.activity_id,
            "date": self.date.isoformat(),
            "distance_km": self.distance_km,
            "duration_min": self.duration_min,
        }


def _threshold(sport: str, efforts: List[Effort]) -> dict:
    """Three tiers, best first:

    personal  - fastest session past this sport's distance/time minimum
    estimated - fastest shorter effort, corrected via Riegel
    default   - a generic value, when there is no history at all
    """
    rules = DISTANCE_SPORTS[sport]
    full, short = [], []
    for effort in efforts:
        long_enough = (
            effort.duration_min >= MIN_MINUTES and effort.distance_km >= rules.threshold_min_km
        )
        (full if long_enough else short).append(effort)

    if full:
        best = min(full, key=lambda e: e.pace)
        return {
            "threshold_pace_min_per_km": round(best.pace, 2),
            "source": "personal",
            "qualifying_sessions": len(full),
            "based_on": best.as_basis(),
        }
    needs = {"needs_km": rules.threshold_min_km, "needs_minutes": MIN_MINUTES}
    if short:
        best = min(short, key=lambda e: e.hour_pace)
        return {
            "threshold_pace_min_per_km": round(best.hour_pace, 2),
            "source": "estimated",
            "qualifying_sessions": 0,
            "based_on": {**best.as_basis(), "raw_pace_min_per_km": round(best.pace, 2)},
            **needs,
        }
    return {
        "threshold_pace_min_per_km": rules.default_threshold_pace,
        "source": "default",
        "qualifying_sessions": 0,
        "based_on": None,
        **needs,
    }


def threshold_paces(efforts: Iterable[Effort]) -> Dict[str, dict]:
    """Estimated threshold pace for every distance sport.

    Every entry says which tier it came from and what it was based on, so
    the UI can be honest about how much to trust it.
    """
    by_sport: Dict[str, List[Effort]] = {sport: [] for sport in DISTANCE_SPORTS}
    for effort in efforts:
        if effort.duration_min >= SHORT_MIN_MINUTES:
            by_sport[effort.sport].append(effort)

    out = {}
    for sport, own in by_sport.items():
        entry = _threshold(sport, own)
        # Kept so existing clients don't break now that "source" carries
        # the real answer.
        entry["is_default"] = entry["source"] == "default"
        entry["lookback_days"] = LOOKBACK_DAYS
        out[sport] = entry
    return out


# --- race times -----------------------------------------------------------
RACES: Tuple[Tuple[str, float], ...] = (
    ("5K", 5.0), ("10K", 10.0), ("Half marathon", 21.0975), ("Marathon", 42.195),
)
# The law holds between nearby distances. A fast 3 km says little about a
# marathon, so an effort only predicts races up to this many times longer.
MAX_STRETCH = 4.5
MIN_RACE_EFFORT_KM = 1.5


def _race_minutes(effort: Effort, race_km: float) -> float:
    if effort.distance_km >= race_km:
        # Longer than the race: the pace was held at least that far. Riegel
        # would promise a speed-up nobody has shown.
        return effort.pace * race_km
    return effort.duration_min * (race_km / effort.distance_km) ** RIEGEL_TIME_EXPONENT


def race_predictions(efforts: Iterable[Effort]) -> List[dict]:
    """Expected running times, from the most promising recent run for each."""
    runs = [e for e in efforts if e.sport == "run" and e.distance_km >= MIN_RACE_EFFORT_KM]
    out = []
    for name, km in RACES:
        usable = [e for e in runs if e.distance_km * MAX_STRETCH >= km]
        best: Optional[Effort] = min(usable, key=lambda e: _race_minutes(e, km), default=None)
        minutes = _race_minutes(best, km) if best else None
        out.append({
            "race": name,
            "distance_km": km,
            "predicted_min": round(minutes, 1) if minutes else None,
            "pace_min_per_km": round(minutes / km, 2) if minutes else None,
            "based_on": best.as_basis() if best else None,
        })
    return out
