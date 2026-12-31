"""Reading workouts out of the files that watches and apps export."""

from typing import Protocol, Sequence, Tuple

from app.importers.base import ImportedSession, UnreadableFile
from app.importers.fit import FitImporter
from app.importers.gpx import GpxImporter


class ActivityImporter(Protocol):
    """Adapts one file format to the sessions this app stores."""

    def accepts(self, data: bytes) -> bool: ...
    def read(self, data: bytes) -> Sequence[ImportedSession]: ...


IMPORTERS: Tuple[ActivityImporter, ...] = (FitImporter(), GpxImporter())


def importer_for(data: bytes) -> ActivityImporter:
    # Chosen by content. A file name is whatever someone renamed it to.
    for importer in IMPORTERS:
        if importer.accepts(data):
            return importer
    raise UnreadableFile("This is not a GPX or FIT file")
