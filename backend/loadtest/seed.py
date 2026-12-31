"""Fills an empty database with realistic training history for load tests.

    python -m loadtest.seed --users 200 --years 3
"""
import argparse
import random
import sys
from datetime import timedelta

from sqlalchemy import create_engine, insert, text
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session

from app.clock import utcnow
from app.config import settings
from app.domain.sports import DISTANCE_SPORTS
from app.models.activity import Activity
from app.models.user import User

LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}

# sport: (share of sessions, minutes per km). Weighted towards running so the
# threshold query, which reads rows into Python, gets a realistic share.
SPORTS = {
    "run": (45, 5.6),
    "ride": (20, 2.3),
    "swim": (8, 22.0),
    "strength": (17, None),
    "hiit": (5, None),
    "football": (5, None),
}


def email_for(n: int) -> str:
    return f"athlete{n:05d}@loadtest.example"


def check_target() -> None:
    """DATABASE_URL defaults to the developer's own database, so a forgotten
    variable must stop here rather than bury real data in fake sessions."""
    url = make_url(settings.database_url)
    here = url.host in LOCAL_HOSTS or settings.environment == "staging"
    if not here or "load" not in (url.database or ""):
        sys.exit("Refusing to seed: use a local or staging database with 'load' in its name.")


def sessions_for(user_id: int, rng: random.Random, days: int) -> list[dict]:
    today = utcnow().date()
    # Athletes differ: 3 to 6 sessions a week each, not one shared average.
    daily_chance = rng.uniform(3, 6) / 7
    names = list(SPORTS)
    weights = [share for share, _ in SPORTS.values()]
    rows = []
    for ago in range(days):
        if rng.random() > daily_chance:
            continue
        sport = rng.choices(names, weights)[0]
        minutes = round(rng.triangular(20, 150, 50), 1)
        pace = SPORTS[sport][1]
        rows.append({
            "user_id": user_id,
            "activity_type": sport,
            "distance_km": (
                round(minutes / (pace * rng.uniform(0.85, 1.2)), 2)
                if sport in DISTANCE_SPORTS else None
            ),
            "duration_min": minutes,
            "rpe": rng.randint(2, 9),
            "avg_hr": rng.randint(110, 175) if rng.random() < 0.6 else None,
            "date": today - timedelta(days=ago),
            "notes": "Felt good, legs heavy near the end." if rng.random() < 0.3 else None,
        })
    # Oldest first, as real history is written.
    return rows[::-1]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--users", type=int, default=200)
    parser.add_argument("--years", type=float, default=3)
    parser.add_argument(
        "--if-empty", action="store_true", help="do nothing if there are users already"
    )
    args = parser.parse_args()
    check_target()

    # Fixed seed: a before/after comparison needs the same data both times.
    rng = random.Random(20261225)
    total = 0
    # The app's engine sends bulk inserts one row at a time.
    engine = create_engine(settings.database_url, executemany_mode="values_plus_batch")
    with Session(engine) as db:
        if db.query(User.id).first():
            if args.if_empty:
                print("already seeded")
                return
            sys.exit("Refusing to seed: the database already has users. Recreate it.")
        users = [
            # Not a valid hash, so these accounts cannot be logged in to.
            User(name=f"Athlete {n}", email=email_for(n), password_hash="!", is_verified=True)
            for n in range(args.users)
        ]
        db.add_all(users)
        db.flush()
        for user in users:
            rows = sessions_for(user.id, rng, int(args.years * 365))
            if rows:
                # The table, not the model: an ORM insert splits rows by which
                # fields are empty, turning one batch into hundreds.
                db.execute(insert(Activity.__table__), rows)
            total += len(rows)
        db.commit()
        # Without fresh statistics the first queries get poor plans.
        db.execute(text("ANALYZE"))
        db.commit()
    print(f"seeded {args.users} users, {total} activities")


if __name__ == "__main__":
    main()
