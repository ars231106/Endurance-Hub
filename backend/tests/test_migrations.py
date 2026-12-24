"""Migrating a database that did not start empty.

CI's migrations job begins from nothing, so it passed while production had
been stuck at 0001 for weeks. These rebuild that starting point.
"""
import os
import subprocess
import sys
from pathlib import Path

import pytest
from sqlalchemy import text

from app.config import settings
from app.databases.database import engine

BACKEND = Path(__file__).resolve().parents[1]
SCHEMA = "migration_test"

pytestmark = pytest.mark.skipif(
    engine.dialect.name != "postgresql", reason="the stuck state is Postgres-specific"
)


def _alembic(*args):
    # A separate schema, so migrating cannot disturb the suite's own tables.
    sep = "&" if "?" in settings.database_url else "?"
    url = f"{settings.database_url}{sep}options=-csearch_path%3D{SCHEMA}"
    return subprocess.run(
        [sys.executable, "-m", "alembic", *args],
        cwd=BACKEND, env={**os.environ, "DATABASE_URL": url},
        capture_output=True, text=True, timeout=60,
    )


@pytest.fixture
def stuck_at_0001():
    """0001 applied, then password_resets created by create_all."""
    with engine.begin() as conn:
        conn.execute(text(f"DROP SCHEMA IF EXISTS {SCHEMA} CASCADE"))
        conn.execute(text(f"CREATE SCHEMA {SCHEMA}"))
    result = _alembic("upgrade", "0001")
    assert result.returncode == 0, result.stderr
    with engine.begin() as conn:
        conn.execute(text(f"SET LOCAL search_path TO {SCHEMA}"))
        conn.execute(text("""
            CREATE TABLE password_resets (
                id SERIAL PRIMARY KEY, email VARCHAR NOT NULL,
                token_hash VARCHAR NOT NULL, expires_at TIMESTAMP NOT NULL,
                used_at TIMESTAMP, created_at TIMESTAMP NOT NULL,
                requested_ip VARCHAR
            )
        """))
        conn.execute(text("CREATE INDEX ix_password_resets_id ON password_resets (id)"))
        conn.execute(text("CREATE INDEX ix_password_resets_email ON password_resets (email)"))
        conn.execute(text(
            "CREATE UNIQUE INDEX ix_password_resets_token_hash ON password_resets (token_hash)"
        ))
    yield
    with engine.begin() as conn:
        conn.execute(text(f"DROP SCHEMA {SCHEMA} CASCADE"))


def test_upgrade_recovers_from_a_table_the_fallback_created(stuck_at_0001):
    upgraded = _alembic("upgrade", "head")
    assert upgraded.returncode == 0, upgraded.stderr
    checked = _alembic("check")
    assert checked.returncode == 0, checked.stderr
