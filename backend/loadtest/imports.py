"""How fast uploaded files become sessions, from bytes to committed rows.

    python -m loadtest.imports --files 100

Calls the service directly. Over HTTP the upload limit would be measured
instead: it exists to stop exactly this.
"""
import argparse
import time
from datetime import timedelta

from app.clock import utcnow
from app.databases.database import SessionLocal
from app.models.user import User
from app.services.import_service import import_file
from app.unit_of_work import SqlUnitOfWork
from loadtest.seed import check_target

POINTS = 3600  # an hour, recorded every second


def gpx_file(start) -> bytes:
    points = "".join(
        f'<trkpt lat="{51 + i * 3e-5:.6f}" lon="-0.1"><ele>12.0</ele>'
        f"<time>{(start + timedelta(seconds=i)).strftime('%Y-%m-%dT%H:%M:%SZ')}</time>"
        "<extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>150</gpxtpx:hr>"
        "</gpxtpx:TrackPointExtension></extensions></trkpt>"
        for i in range(POINTS)
    )
    return f"<gpx><trk><type>running</type><trkseg>{points}</trkseg></trk></gpx>".encode()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--files", type=int, default=100)
    args = parser.parse_args()
    check_target()

    # One second apart, which is all it takes to be different sessions.
    first = utcnow() - timedelta(days=30)
    files = [gpx_file(first + timedelta(seconds=n)) for n in range(args.files)]
    with SessionLocal() as db:
        user = db.query(User).order_by(User.id).first()
        started = time.perf_counter()
        for data in files:
            uow = SqlUnitOfWork(db)
            if import_file(uow, user, data, "UTC", "run")["created"] != 1:
                raise SystemExit("Already imported. Recreate the database.")
            uow.commit()
        seconds = time.perf_counter() - started
    print(
        f"{args.files} files of {POINTS} points in {seconds:.1f} s: "
        f"{args.files / seconds:.1f} files/s, {args.files * POINTS / seconds:,.0f} points/s"
    )


if __name__ == "__main__":
    main()
