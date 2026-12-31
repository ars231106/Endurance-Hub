from sqlalchemy import Column, DateTime, String

from app.models.base import Base


class RevokedToken(Base):
    """A refresh token that was used or logged out before it expired.

    In the database, not Redis: these must hold for up to 30 days, and a
    cache restart used to bring every one of them back to life.
    """

    __tablename__ = "revoked_tokens"

    jti = Column(String, primary_key=True)
    # Indexed: purge_revoked_tokens filters on it at every startup.
    expires_at = Column(DateTime(timezone=True), nullable=False, index=True)
