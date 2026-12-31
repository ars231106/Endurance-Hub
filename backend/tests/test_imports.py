"""Uploading a GPX or FIT file."""
import struct
import uuid
from datetime import datetime, timedelta, timezone

import pytest

from app.config import settings
from app.databases.database import SessionLocal
from app.importers import FitImporter, GpxImporter, UnreadableFile, importer_for
from app.importers.fit import FIT_EPOCH, crc16
from app.models.activity import Activity
from app.models.import_job import ImportJob
from conftest import read_otp

START = datetime(2026, 3, 1, 20, 0, tzinfo=timezone.utc)
KM_PER_DEGREE = 111.195  # of latitude, on the sphere the importer uses


def gpx(points, sport="running", head="", extra=""):
    """points: (seconds after START, km north) or a None, which starts a new segment."""
    out = []
    for point in points:
        if point is None:
            out.append("</trkseg><trkseg>")
            continue
        seconds, km = point
        when = (START + timedelta(seconds=seconds)).strftime("%Y-%m-%dT%H:%M:%SZ")
        out.append(f'<trkpt lat="{km / KM_PER_DEGREE}" lon="0"><time>{when}</time>{extra}</trkpt>')
    kind = f"<type>{sport}</type>" if sport else ""
    return (
        f'<?xml version="1.0"?>{head}<gpx xmlns="http://www.topografix.com/GPX/1/1">'
        f"<metadata><link href='x'><type>text/html</type></link><time>2001-01-01T00:00:00Z</time></metadata>"
        f"<trk>{kind}<trkseg>{''.join(out)}</trkseg></trk></gpx>"
    ).encode()


# 10 km in 50 minutes, a point every 10 seconds.
STEADY = [(s, s / 300) for s in range(0, 3001, 10)]


def fit(*sessions, order="<", compressed=False):
    """Each session: {field number: (size, value)}."""
    body = b""
    for fields in sessions:
        body += bytes([0x40, 0, 0 if order == "<" else 1]) + struct.pack(order + "HB", 18, len(fields))
        body += b"".join(bytes([number, size, 0]) for number, (size, _) in fields.items())
        body += bytes([0x80 if compressed else 0])
        for size, value in fields.values():
            body += struct.pack(order + {1: "B", 2: "H", 4: "I"}[size], value)
    header = struct.pack("<BBHI4s", 12, 16, 0, len(body), b".FIT")
    data = header + body
    return data + struct.pack("<H", crc16(data))


def a_session(sport=1, start=START, **over):
    fields = {
        2: (4, int((start - FIT_EPOCH).total_seconds())), 5: (1, sport), 6: (1, 0),
        7: (4, 3_300_000), 8: (4, 3_000_000), 9: (4, 1_000_000), 16: (1, 150),
    }
    return {**fields, **{int(k[1:]): v for k, v in over.items()}}


class TestGpx:
    def read(self, *args, **kwargs):
        return GpxImporter().read(gpx(*args, **kwargs))[0]

    def test_distance_and_time_come_from_the_points(self):
        found = self.read(STEADY, extra="<extensions><gpxtpx:hr>150</gpxtpx:hr></extensions>")
        assert found.distance_km == pytest.approx(10, abs=0.01)
        assert found.duration_min == pytest.approx(50)
        assert (found.started_at, found.avg_hr, found.activity_type) == (START, 150, "run")

    def test_a_pause_is_not_training(self):
        rested = [(0, 0), (10, 0.03), (910, 0.03), (920, 0.06)]
        assert self.read(rested).duration_min == pytest.approx(20 / 60)

    def test_a_tunnel_is(self):
        assert self.read([(0, 0), (180, 1.5)]).duration_min == 3

    def test_the_gap_between_segments_is_not_counted(self):
        found = self.read([(0, 0), (60, 0.2), None, (4000, 50), (4060, 50.2)])
        assert found.distance_km == pytest.approx(0.4, abs=0.01)
        assert found.duration_min == 2

    def test_an_unknown_sport_is_left_to_the_athlete(self):
        assert self.read(STEADY, sport="kitesurfing").activity_type is None

    @pytest.mark.parametrize("data, reason", [
        (gpx(STEADY)[:-40], "damaged"),
        (gpx(STEADY).replace(b'lat="0.0"', b'lat="nan"', 1), "damaged"),
        (gpx(STEADY).replace(b'lat="0.0"', b"", 1), "damaged"),
        (gpx([]), "no recorded times"),
        (gpx(STEADY, head='<!DOCTYPE g [<!ENTITY a "aa">]>'), "DOCTYPE"),
        (gpx(STEADY, head='<!DOCTYPE g SYSTEM "file:///etc/passwd">'), "DOCTYPE"),
    ])
    def test_bad_files_are_refused_with_a_reason(self, data, reason):
        with pytest.raises(UnreadableFile, match=reason):
            GpxImporter().read(data)


class TestFit:
    def test_the_checksum_is_the_standard_one(self):
        assert crc16(b"123456789") == 0xBB3D

    @pytest.mark.parametrize("how", [{}, {"order": ">"}, {"compressed": True}])
    def test_a_session(self, how):
        found = FitImporter().read(fit(a_session(), **how))[0]
        # The timer, 50 minutes, and not the 55 that passed with the pauses.
        assert (found.duration_min, found.distance_km, found.avg_hr) == (50, 10, 150)
        assert (found.started_at, found.activity_type) == (START, "run")

    def test_a_value_the_watch_did_not_record_is_missing(self):
        found = FitImporter().read(fit(a_session(f16=(1, 0xFF), f8=(4, 0xFFFFFFFF))))[0]
        assert (found.avg_hr, found.duration_min) == (None, 55)

    def test_a_triathlon_is_three_sessions(self):
        data = fit(a_session(5), a_session(3), a_session(2), a_session(3), a_session(1))
        assert [s.activity_type for s in FitImporter().read(data)] == ["swim", "ride", "run"]

    def test_damage_anywhere_is_noticed(self):
        good = fit(a_session())
        for at in range(12, len(good)):
            bad = bytearray(good)
            bad[at] ^= 0x55
            with pytest.raises(UnreadableFile):
                FitImporter().read(bytes(bad))
        for length in range(12, len(good)):
            with pytest.raises(UnreadableFile):
                FitImporter().read(good[:length])

    def test_nonsense_with_a_valid_checksum_is_refused(self):
        for body in (b"\x01", b"\x40", b"\x40\x00\x00\x12\x00\xff", b"\x60" * 40, b""):
            data = struct.pack("<BBHI4s", 12, 16, 0, len(body), b".FIT") + body
            with pytest.raises(UnreadableFile):
                FitImporter().read(data + struct.pack("<H", crc16(data)))


def test_the_format_is_chosen_by_content():
    assert isinstance(importer_for(fit(a_session())), FitImporter)
    assert isinstance(importer_for(b"\xef\xbb\xbf" + gpx(STEADY)), GpxImporter)
    with pytest.raises(UnreadableFile):
        importer_for(b"PK\x03\x04 a zip")


@pytest.fixture
def upload(client, verified_user):
    def send(data, query="", **headers):
        r = client.post(
            f"/activities/import{query}", content=data, headers={**verified_user["headers"], **headers}
        )
        assert r.status_code == 202, r.text
        assert r.json()["status"] == "pending"
        # The test client finishes background work before it returns.
        return client.get(f"/activities/import/{r.json()['id']}", headers=verified_user["headers"]).json()

    return send


class TestUpload:
    def sessions(self, client, who):
        return client.get("/activities", headers=who["headers"]).json()

    def test_a_file_becomes_a_session(self, client, verified_user, upload):
        done = upload(gpx(STEADY))
        assert (done["status"], done["created"], done["duplicates"]) == ("done", 1, 0)
        [session] = self.sessions(client, verified_user)
        assert (session["activity_type"], session["distance_km"], session["duration_min"]) == ("run", 10, 50)
        assert session["date"] == "2026-03-01" and 1 <= session["rpe"] <= 10

    def test_the_date_is_the_athletes(self, client, verified_user, upload):
        upload(gpx(STEADY), **{"X-Timezone": "Asia/Kolkata"})  # 20:00 UTC is 01:30 there
        assert self.sessions(client, verified_user)[0]["date"] == "2026-03-02"

    def test_the_same_workout_is_imported_once(self, client, verified_user, upload):
        upload(gpx(STEADY))
        assert upload(gpx(STEADY))["duplicates"] == 1
        # Another export of the same run, in the other format.
        assert upload(fit(a_session()))["duplicates"] == 1
        assert len(self.sessions(client, verified_user)) == 1

    def test_the_chosen_sport_fills_in_for_a_silent_file(self, client, verified_user, upload):
        upload(gpx(STEADY, sport=None), "?sport=ride")
        assert self.sessions(client, verified_user)[0]["activity_type"] == "ride"

    def test_a_deleted_import_can_be_imported_again(self, client, verified_user, upload):
        upload(gpx(STEADY))
        session = self.sessions(client, verified_user)[0]
        client.delete(f"/activities/{session['id']}", headers=verified_user["headers"])
        assert upload(gpx(STEADY))["created"] == 1

    def test_all_of_a_file_or_none_of_it(self, client, verified_user, upload):
        later = a_session(2, START + timedelta(hours=1), f9=(4, 0))  # a ride of 0 km
        failed = upload(fit(a_session(), later))
        assert failed["status"] == "failed" and "distance" in failed["error"]
        assert self.sessions(client, verified_user) == []

    def test_an_unreadable_file_says_why(self, upload):
        assert upload(b"hello")["error"] == "This is not a GPX or FIT file"

    def test_a_job_belongs_to_one_athlete(self, client, upload):
        job = upload(gpx(STEADY))
        email = f"other_{uuid.uuid4().hex[:8]}@example.test"
        client.post("/register", json={"name": "Other", "email": email, "password": "Secret123!"})
        token = client.post("/verify-email", json={"email": email, "code": read_otp(email)}).json()
        other = {"Authorization": f"Bearer {token['access_token']}"}
        assert client.get(f"/activities/import/{job['id']}", headers=other).status_code == 404

    def test_a_job_cut_off_by_a_restart_does_not_wait_forever(self, client, verified_user, upload):
        job = upload(gpx(STEADY))
        with SessionLocal() as db:
            row = db.get(ImportJob, job["id"])
            row.status, row.created_at = "pending", datetime.now(timezone.utc) - timedelta(minutes=6)
            db.commit()
        got = client.get(f"/activities/import/{job['id']}", headers=verified_user["headers"]).json()
        assert got["status"] == "failed" and "again" in got["error"]

    def test_refusals(self, client, verified_user):
        headers = verified_user["headers"]
        assert client.post("/activities/import", content=b"x").status_code == 401
        assert client.post("/activities/import", content=b"", headers=headers).status_code == 422
        assert client.post("/activities/import?sport=nap", content=b"x", headers=headers).status_code == 422
        large = b"x" * (settings.max_import_bytes + 1)
        for path in ("/activities/import", "/v1/activities/import"):
            assert client.post(path, content=large, headers=headers).status_code == 413

    def test_only_this_path_takes_large_bodies(self, client, verified_user):
        body = b"x" * (settings.max_request_bytes + 1)
        assert client.post("/activities", content=body, headers=verified_user["headers"]).status_code == 413


def test_typed_sessions_never_collide(client, verified_user):
    """The unique index covers three columns that are null for these."""
    run = {"activity_type": "run", "distance_km": 5, "duration_min": 30, "rpe": 6}
    for _ in range(2):
        assert client.post("/activities", json=run, headers=verified_user["headers"]).status_code == 201
    with SessionLocal() as db:
        assert db.query(Activity).filter(Activity.source.isnot(None), Activity.external_id.is_(None)).count() == 0
