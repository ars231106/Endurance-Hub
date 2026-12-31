from dataclasses import dataclass
from datetime import datetime
from typing import Optional


class UnreadableFile(Exception):
    """The message is shown to the person who uploaded it."""


@dataclass(frozen=True)
class ImportedSession:
    started_at: datetime
    duration_min: float
    distance_km: float
    avg_hr: Optional[int] = None
    # None when the file does not say.
    activity_type: Optional[str] = None
