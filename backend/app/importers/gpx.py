"""GPX: an XML track of points. Nothing is summarised, so distance and
duration are worked out from the points."""

import math
from datetime import datetime
from typing import Dict, List, Optional, Sequence, Tuple
from xml.parsers import expat  # nosec B407 - see _parser

from app.clock import as_aware
from app.importers.base import ImportedSession, UnreadableFile

# Strava writes numbers; everyone else writes words.
SPORT_NAMES: Dict[str, str] = {
    "1": "ride", "9": "run", "4": "hike", "10": "walk", "16": "swim", "23": "row",
    "running": "run", "run": "run", "trail_running": "run", "treadmill_running": "run",
    "cycling": "ride", "biking": "ride", "ride": "ride", "road_biking": "ride",
    "mountain_biking": "ride", "gravel_cycling": "ride",
    "swimming": "swim", "swim": "swim", "open_water_swimming": "swim",
    "rowing": "row", "hiking": "hike", "hike": "hike", "walking": "walk", "walk": "walk",
}

EARTH_RADIUS_KM = 6371.0088
# Standing still this long is a pause, not training. The speed matters: a
# tunnel also leaves a gap, and those minutes were ridden.
PAUSE_SECONDS = 30
PAUSE_BELOW_KMH = 1.8


def _km_between(a: Tuple[float, float], b: Tuple[float, float]) -> float:
    lat1, lon1, lat2, lon2 = map(math.radians, (*a, *b))
    h = (
        math.sin((lat2 - lat1) / 2) ** 2
        + math.cos(lat1) * math.cos(lat2) * math.sin((lon2 - lon1) / 2) ** 2
    )
    return 2 * EARTH_RADIUS_KM * math.asin(math.sqrt(min(1.0, h)))


class _Track:
    """Adds points up as they are parsed, so a ten-hour ride never has to be
    held in memory as a tree of a hundred thousand nodes."""

    def __init__(self) -> None:
        self.path: List[str] = []
        self.text: List[str] = []
        self.sport: Optional[str] = None
        self.started_at: Optional[datetime] = None
        self.km = self.seconds = 0.0
        self.hr_sum = self.hr_count = 0
        self.previous: Optional[Tuple[Tuple[float, float], datetime]] = None
        self.place: Optional[Tuple[float, float]] = None
        self.time: Optional[datetime] = None

    def start(self, tag: str, attributes: Dict[str, str]) -> None:
        name = tag.rpartition(":")[2]
        self.path.append(name)
        self.text = []
        if name == "trkseg":
            # The gap between two segments was not recorded, so not counted.
            self.previous = None
        elif name == "trkpt":
            self.place = float(attributes["lat"]), float(attributes["lon"])
            if not (abs(self.place[0]) <= 90 and abs(self.place[1]) <= 180):
                raise ValueError("no such place")
            self.time = None

    def characters(self, text: str) -> None:
        self.text.append(text)

    def end(self, tag: str) -> None:
        name = self.path.pop()
        parent = self.path[-1] if self.path else ""
        value = "".join(self.text).strip()
        self.text = []
        if name == "trkpt":
            self._point()
        elif name == "time" and parent == "trkpt":
            self.time = as_aware(datetime.fromisoformat(value))
        elif name == "type" and parent == "trk":
            self.sport = self.sport or SPORT_NAMES.get(value.lower().replace(" ", "_"))
        elif name == "hr" and "trkpt" in self.path:
            self.hr_sum += int(float(value))
            self.hr_count += 1

    def _point(self) -> None:
        if self.time is None or self.place is None:
            return
        self.started_at = self.started_at or self.time
        if self.previous:
            place, time = self.previous
            km = _km_between(place, self.place)
            seconds = (self.time - time).total_seconds()
            if seconds > 0:
                self.km += km
                if seconds < PAUSE_SECONDS or km / seconds * 3600 >= PAUSE_BELOW_KMH:
                    self.seconds += seconds
        self.previous = self.place, self.time


def _no_doctype(*_) -> None:
    raise UnreadableFile("This GPX file declares a DOCTYPE, which is not allowed")


class GpxImporter:
    def accepts(self, data: bytes) -> bool:
        return data[:200].lstrip(b"\xef\xbb\xbf \t\r\n").startswith(b"<")

    def read(self, data: bytes) -> Sequence[ImportedSession]:
        track = _Track()
        # Entities are how XML attacks work, and they need a DOCTYPE. GPX
        # never has one, so refusing it leaves nothing to expand.
        parser = expat.ParserCreate()  # nosec B316
        parser.StartDoctypeDeclHandler = _no_doctype
        parser.StartElementHandler = track.start
        parser.EndElementHandler = track.end
        parser.CharacterDataHandler = track.characters
        try:
            parser.Parse(data, True)
        except (expat.ExpatError, ValueError, KeyError, OverflowError):
            raise UnreadableFile("This GPX file is damaged") from None

        if track.started_at is None:
            raise UnreadableFile("This GPX file has no recorded times. Is it a planned route?")
        return [ImportedSession(
            started_at=track.started_at,
            duration_min=track.seconds / 60,
            distance_km=track.km,
            avg_hr=round(track.hr_sum / track.hr_count) if track.hr_count else None,
            activity_type=track.sport,
        )]
