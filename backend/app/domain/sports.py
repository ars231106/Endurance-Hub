"""Single source of truth for what counts as an activity.

The frontend mirrors this list. Only distance sports record kilometres -
everything else is logged with duration and effort alone, because distance is
meaningless for a squat session or a football match.
"""

from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Dict, Optional


@dataclass(frozen=True)
class Sport(ABC):
    name: str
    category: str

    @abstractmethod
    def distance_to_store(self, distance_km: Optional[float]) -> Optional[float]:
        """The distance a session of this sport may keep. Raises ValueError
        when the sport cannot be logged without one."""


@dataclass(frozen=True)
class DistanceActivity(Sport):
    # What counts as a "sustained effort" worth estimating threshold pace
    # from. Per sport because 3 km is a warm-up on a bike and a long way in a
    # pool - one global minimum would exclude swimmers entirely.
    threshold_min_km: float
    # Last resort, in minutes per km, for a sport with no history at all.
    # Roughly a moderately trained recreational athlete; the API labels these
    # so the UI can admit the number isn't personal yet.
    default_threshold_pace: float

    def distance_to_store(self, distance_km: Optional[float]) -> Optional[float]:
        if distance_km is None:
            raise ValueError(f"'{self.name}' requires a distance in km")
        return distance_km


@dataclass(frozen=True)
class DurationActivity(Sport):
    def distance_to_store(self, distance_km: Optional[float]) -> Optional[float]:
        # Dropped rather than rejected, even if a client sends one.
        return None


SPORTS: Dict[str, Sport] = {
    sport.name: sport
    for sport in (
        DistanceActivity("run", "distance", 3.0, 5.5),  # 5:30 /km
        DistanceActivity("ride", "distance", 8.0, 2.0),  # 30 km/h
        DistanceActivity("swim", "distance", 0.4, 20.0),  # 2:00 /100m
        DistanceActivity("row", "distance", 1.0, 4.0),  # 2:00 /500m
        DistanceActivity("hike", "distance", 2.0, 12.0),
        DistanceActivity("walk", "distance", 2.0, 10.0),
        *(
            DurationActivity(name, category)
            for category, names in {
                "strength": ("strength", "crossfit", "calisthenics", "hiit"),
                "sport": (
                    "football", "basketball", "cricket", "tennis", "badminton",
                    "tabletennis", "volleyball", "hockey", "rugby", "baseball",
                    "golf", "boxing", "martialarts", "climbing", "skiing",
                ),
                "other": ("yoga", "pilates", "other"),
            }.items()
            for name in names
        ),
    )
}

DISTANCE_SPORTS: Dict[str, DistanceActivity] = {
    name: sport for name, sport in SPORTS.items() if isinstance(sport, DistanceActivity)
}


def sport_named(name: str) -> Sport:
    # Rows can predate the validation on activity_type. Treating an unknown
    # name as duration-only keeps them editable instead of raising.
    return SPORTS.get(name) or DurationActivity(name, "other")
