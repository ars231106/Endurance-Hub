from sqlalchemy import Column, DateTime, Index, Integer, String, func

from app.models.base import Base


class PasswordReset(Base):
    """A pending password-reset request.

    The token is stored HASHED, never in plain text. A reset token is a
    temporary password - anyone holding one can take over the account - so
    a leaked database must not hand over working tokens. Same reasoning as
    password_hash on the user table.
    """

    __tablename__ = "password_resets"

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String, nullable=False, index=True)
    # SHA-256 of the token. Indexed because lookup is always by this value.
    # The index is declared separately below: unique=True with index=True
    # means one unique index, but migration 0002 created a constraint plus
    # a plain index, and `alembic check` fails on the difference.
    token_hash = Column(String, nullable=False, unique=True)
    # Indexed: purge_expired_resets filters on it at every startup.
    expires_at = Column(DateTime(timezone=True), nullable=False, index=True)
    # Set the moment the token is spent, so a replayed link is rejected
    # even inside the expiry window.
    used_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    # Recorded for audit: which address requested the reset.
    requested_ip = Column(String, nullable=True)

    __table_args__ = (
        Index("ix_password_resets_token_hash", "token_hash"),
    )
