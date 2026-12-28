"""The OTP attempt limit under simultaneous guesses.

Postgres only: SQLite serialises writers, so it cannot show the race.
"""
import threading
from concurrent.futures import ThreadPoolExecutor

import pytest
from sqlalchemy import text

from app.databases.database import SessionLocal, engine
from app.models.otp import EmailOTP
from app.services.otp_service import OTP_POLICY, check_otp, issue_otp

pytestmark = pytest.mark.skipif(
    engine.dialect.name != "postgresql", reason="needs real concurrent writers"
)

# Double the limit, and still within the default pool (5 + 5 overflow).
GUESSES = OTP_POLICY.max_attempts * 2


def test_simultaneous_guesses_cannot_exceed_the_limit(unique_email):
    with SessionLocal() as db:
        code = issue_otp(db, unique_email)
    wrong = f"{(int(code) + 1) % 1_000_000:06d}"
    start = threading.Barrier(GUESSES, timeout=10)

    def guess(_):
        with SessionLocal() as db:
            # Connect first, so the barrier releases queries, not handshakes.
            db.execute(text("SELECT 1"))
            start.wait()
            return check_otp(db, unique_email, wrong)

    with ThreadPoolExecutor(GUESSES) as pool:
        results = list(pool.map(guess, range(GUESSES)))

    assert results.count("wrong") == OTP_POLICY.max_attempts
    assert results.count("locked") == GUESSES - OTP_POLICY.max_attempts

    with SessionLocal() as db:
        assert db.query(EmailOTP).filter(EmailOTP.email == unique_email).one().attempts == OTP_POLICY.max_attempts
        # Exhausting the limit must lock out the right code too.
        assert check_otp(db, unique_email, code) == "locked"
