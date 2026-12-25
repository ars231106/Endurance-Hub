from sqlalchemy import CheckConstraint, Column, DateTime, Integer, String

from app.clock import utcnow
from app.models.base import Base


class EmailOTP(Base):
    __tablename__ = "email_otps"

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String, nullable=False, index=True)
    # Stored as plain digits here for simplicity; production would store
    # a hash, exactly like passwords, in case the DB leaks.
    code = Column(String, nullable=False)
    expires_at = Column(DateTime(timezone=True), nullable=False, index=True)
    # Attempt counter lets us lock the code after 5 wrong guesses,
    # so a 6-digit OTP can't be brute-forced.
    attempts = Column(Integer, nullable=False, default=0)
    # Set by the app: the migrations give this column no database default, and
    # relying on one made every insert fail outside the test suite.
    created_at = Column(DateTime(timezone=True), nullable=False, default=utcnow)

    __table_args__ = (
        CheckConstraint("attempts >= 0", name="ck_email_otps_attempts_non_negative"),
    )
