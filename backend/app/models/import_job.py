from sqlalchemy import Column, DateTime, ForeignKey, Integer, String, func

from app.models.base import Base


class ImportJob(Base):
    """One uploaded file, so the browser can ask how it went.

    The file itself is never stored: it holds the athlete's home address, as
    the point where every run starts.
    """

    __tablename__ = "import_jobs"

    id = Column(Integer, primary_key=True)
    user_id = Column(
        Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    status = Column(String, nullable=False, server_default="pending")
    error = Column(String, nullable=True)
    created = Column(Integer, nullable=False, server_default="0")
    duplicates = Column(Integer, nullable=False, server_default="0")
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
