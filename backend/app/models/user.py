from sqlalchemy import Boolean, Column, DateTime, Index, Integer, String, func

from app.models.base import Base


class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    # Stored already lower-cased (see normalize_email). Email addresses are
    # case-insensitive in practice, so without this "Aryan@x.com" and
    # "aryan@x.com" become two accounts and the second person can never log
    # in to the first. A unique index on the raw column is not enough.
    email = Column(String, unique=True, nullable=False)
    password_hash = Column(String, nullable=False)
    # False until the user proves they own the email via OTP;
    # login is blocked while this is False.
    is_verified = Column(Boolean, nullable=False, default=False)
    # Soft-delete timestamp: set when the user requests deletion,
    # purged permanently once the 5-day grace period passes.
    # Indexed because purge_expired_accounts filters on it on every login.
    delete_requested_at = Column(DateTime(timezone=True), nullable=True, index=True)

    # Tokens issued before this are dead. Set by a password change and by
    # "log out all devices"; one value covers any number of sessions.
    sessions_valid_from = Column(DateTime(timezone=True), nullable=True)

    # Optional physiology, used to turn an average heart rate into an
    # effort score. All nullable: the app works fine without a wearable.
    birth_year = Column(Integer, nullable=True)   # max HR is estimated from age
    resting_hr = Column(Integer, nullable=True)   # enables the Karvonen method
    max_hr = Column(Integer, nullable=True)       # overrides the age estimate

    # server_default so rows created outside the ORM still get a value.
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())

    # Declared here as well as in migration 0003: autogenerate treats an
    # index it cannot find on the model as one to drop.
    __table_args__ = (
        Index("uq_users_email_lower", func.lower(email), unique=True),
    )
