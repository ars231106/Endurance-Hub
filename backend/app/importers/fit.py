"""FIT: the binary format Garmin, Wahoo, Coros and others record in.

Only what is needed is decoded: the watch writes a "session" message with the
totals it showed the athlete, which is better than adding points up again.
Written by hand because that is one message out of hundreds, and the
alternative is a dependency that parses untrusted files.
"""

import struct
from datetime import datetime, timedelta, timezone
from typing import Dict, List, Optional, Sequence, Tuple

from app.importers.base import ImportedSession, UnreadableFile

FIT_EPOCH = datetime(1989, 12, 31, tzinfo=timezone.utc)

SESSION = 18
# Field numbers inside a session message.
TIMESTAMP, START_TIME, SPORT, SUB_SPORT = 253, 2, 5, 6
ELAPSED_MS, TIMER_MS, DISTANCE_CM, AVG_HR = 7, 8, 9, 16
WANTED = {TIMESTAMP, START_TIME, SPORT, SUB_SPORT, ELAPSED_MS, TIMER_MS, DISTANCE_CM, AVG_HR}

TRANSITION = 3
SPORTS = {
    1: "run", 2: "ride", 5: "swim", 6: "basketball", 7: "football", 8: "tennis", 11: "walk",
    13: "skiing", 15: "row", 17: "hike", 25: "golf", 31: "climbing", 47: "boxing",
}
# These arrive as "training" or "fitness equipment", which say nothing.
SUB_SPORTS = {14: "row", 20: "strength", 43: "yoga", 44: "pilates"}

# Size in bytes -> unsigned format, and the value that means "not recorded".
UNSIGNED = {1: ("B", 0xFF), 2: ("H", 0xFFFF), 4: ("I", 0xFFFFFFFF)}


def _crc_table() -> List[int]:
    table = []
    for value in range(256):
        for _ in range(8):
            value = (value >> 1) ^ (0xA001 if value & 1 else 0)
        table.append(value)
    return table


_CRC = _crc_table()


def crc16(data: bytes) -> int:
    crc = 0
    for byte in data:
        crc = (crc >> 8) ^ _CRC[(crc ^ byte) & 0xFF]
    return crc


Definition = Tuple[int, str, List[Tuple[int, int]], int]


def _definition(data: bytes, at: int, has_developer_fields: bool) -> Tuple[Definition, int]:
    order = ">" if data[at + 1] else "<"
    message = struct.unpack_from(order + "H", data, at + 2)[0]
    count = data[at + 4]
    at += 5
    fields = [(data[at + 3 * i], data[at + 3 * i + 1]) for i in range(count)]
    at += 3 * count
    extra = 0
    if has_developer_fields:
        count = data[at]
        extra = sum(data[at + 1 + 3 * i + 1] for i in range(count))
        at += 1 + 3 * count
    return (message, order, fields, extra), at


def _sessions(data: bytes, at: int, end: int) -> List[Dict[int, int]]:
    definitions: Dict[int, Definition] = {}
    found = []
    while at < end:
        header = data[at]
        at += 1
        if not header & 0x80 and header & 0x40:
            definitions[header & 0x0F], at = _definition(data, at, bool(header & 0x20))
            continue
        # The high bit marks the short form, with two bits for the type.
        message, order, fields, extra = definitions[
            header >> 5 & 0x03 if header & 0x80 else header & 0x0F
        ]
        values = {}
        for number, size in fields:
            if message == SESSION and number in WANTED and size in UNSIGNED:
                code, missing = UNSIGNED[size]
                value = struct.unpack_from(order + code, data, at)[0]
                if value != missing:
                    values[number] = value
            at += size
        at += extra
        if message == SESSION:
            found.append(values)
    if at != end:
        raise ValueError("a message runs past the end")
    return found


def _imported(session: Dict[int, int]) -> ImportedSession:
    # Timer time stops when the athlete pauses the watch; elapsed does not.
    milliseconds = session.get(TIMER_MS) or session.get(ELAPSED_MS) or 0
    started = session.get(START_TIME, session.get(TIMESTAMP))
    if started is None:
        raise ValueError("no start time")
    sport: Optional[str] = SPORTS.get(session.get(SPORT, -1))
    return ImportedSession(
        started_at=FIT_EPOCH + timedelta(seconds=started),
        duration_min=milliseconds / 60_000,
        distance_km=session.get(DISTANCE_CM, 0) / 100_000,
        avg_hr=session.get(AVG_HR) or None,
        activity_type=sport or SUB_SPORTS.get(session.get(SUB_SPORT, -1)),
    )


class FitImporter:
    def accepts(self, data: bytes) -> bool:
        return data[8:12] == b".FIT"

    def read(self, data: bytes) -> Sequence[ImportedSession]:
        try:
            header, size = data[0], struct.unpack_from("<I", data, 4)[0]
            end = header + size
            if header < 12 or len(data) < end + 2 or crc16(data[:end + 2]) != 0:
                raise ValueError("cut short, or changed on the way")
            sessions = _sessions(data, header, end)
            # A triathlon is one file with a session per sport, and one for
            # each change of shoes.
            found = [_imported(s) for s in sessions if s.get(SPORT) != TRANSITION]
        except (ValueError, KeyError, IndexError, struct.error):
            raise UnreadableFile("This FIT file is damaged or incomplete") from None
        if not found:
            raise UnreadableFile("This FIT file has no workout in it")
        return found
