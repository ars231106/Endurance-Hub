"""Correctness pass: lower-cased emails, timezone-aware timestamps,
cascading deletes, CHECK constraints and the indexes the purge jobs need.

This migration changes existing data, not just structure, so the order
matters: de-duplicate before adding the unique index, or the index
creation fails on a live database.

Revision ID: 0003
Revises: 0002
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0003"
down_revision: Union[str, None] = "0002"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _is_postgres() -> bool:
    return op.get_bind().dialect.name == "postgresql"


def upgrade() -> None:
    bind = op.get_bind()

    # --- 1. emails -------------------------------------------------------
    # Collapse any existing case variants first. Keep the oldest account
    # (lowest id) and leave the rest - deleting a user's data inside a
    # migration is not a decision a migration should make silently, so
    # duplicates are renamed out of the way instead and flagged by the
    # unique index that follows.
    if _is_postgres():
        bind.execute(sa.text("""
            UPDATE users u
               SET email = u.email || '.dup' || u.id
              FROM (
                SELECT lower(email) AS le, MIN(id) AS keep_id
                  FROM users GROUP BY lower(email) HAVING COUNT(*) > 1
              ) d
             WHERE lower(u.email) = d.le AND u.id <> d.keep_id
        """))
        bind.execute(sa.text("UPDATE users SET email = lower(email)"))
        # Functional unique index: enforces case-insensitivity at the
        # database, so a future code path that forgets to normalise cannot
        # create a second account for the same person.
        op.create_index(
            "uq_users_email_lower",
            "users",
            [sa.text("lower(email)")],
            unique=True,
        )
    else:
        # SQLite has no functional indexes in older versions; the schema
        # there is only used by the test suite, where the application-level
        # normalisation is what is under test.
        bind.execute(sa.text("UPDATE users SET email = lower(email)"))

    # --- 2. timestamps ---------------------------------------------------
    # Naive -> timezone-aware. Existing values were written as UTC, so
    # they are reinterpreted, not shifted.
    if _is_postgres():
        for table, columns in [
            ("users", ["delete_requested_at"]),
            ("email_otps", ["expires_at", "created_at"]),
            ("password_resets", ["expires_at", "used_at", "created_at"]),
        ]:
            for col in columns:
                op.execute(
                    f"ALTER TABLE {table} ALTER COLUMN {col} "
                    f"TYPE TIMESTAMPTZ USING {col} AT TIME ZONE 'UTC'"
                )

    # --- 3. new columns --------------------------------------------------
    op.add_column(
        "users",
        sa.Column("created_at", sa.DateTime(timezone=True),
                  nullable=False, server_default=sa.func.now()),
    )
    op.add_column(
        "activities",
        sa.Column("created_at", sa.DateTime(timezone=True),
                  nullable=False, server_default=sa.func.now()),
    )
    op.add_column(
        "activities",
        sa.Column("updated_at", sa.DateTime(timezone=True),
                  nullable=False, server_default=sa.func.now()),
    )

    # --- 4. indexes the purge queries scan without ----------------------
    op.create_index("ix_users_delete_requested_at", "users", ["delete_requested_at"])
    op.create_index("ix_email_otps_expires_at", "email_otps", ["expires_at"])
    op.create_index("ix_password_resets_expires_at", "password_resets", ["expires_at"])

    # --- 5. referential integrity ---------------------------------------
    # The original FK had no ON DELETE action, so deleting a user with
    # activities raised instead of cascading.
    if _is_postgres():
        op.execute("ALTER TABLE activities DROP CONSTRAINT IF EXISTS activities_user_id_fkey")
        op.create_foreign_key(
            "activities_user_id_fkey", "activities", "users",
            ["user_id"], ["id"], ondelete="CASCADE",
        )

    # --- 6. constraints --------------------------------------------------
    # Clamp anything already out of range so the constraint can be added
    # to a live table without failing validation.
    bind.execute(sa.text("UPDATE activities SET rpe = 10 WHERE rpe > 10"))
    bind.execute(sa.text("UPDATE activities SET rpe = 1 WHERE rpe < 1"))
    bind.execute(sa.text("UPDATE activities SET duration_min = 1 WHERE duration_min <= 0"))
    bind.execute(sa.text(
        "UPDATE activities SET distance_km = NULL WHERE distance_km < 0"
    ))

    if _is_postgres():
        op.create_check_constraint("ck_activities_rpe_range", "activities",
                                   "rpe >= 1 AND rpe <= 10")
        op.create_check_constraint("ck_activities_duration_positive", "activities",
                                   "duration_min > 0")
        op.create_check_constraint("ck_activities_distance_non_negative", "activities",
                                   "distance_km IS NULL OR distance_km >= 0")
        op.create_check_constraint("ck_email_otps_attempts_non_negative", "email_otps",
                                   "attempts >= 0")


def downgrade() -> None:
    if _is_postgres():
        for name, table in [
            ("ck_activities_rpe_range", "activities"),
            ("ck_activities_duration_positive", "activities"),
            ("ck_activities_distance_non_negative", "activities"),
            ("ck_email_otps_attempts_non_negative", "email_otps"),
        ]:
            op.drop_constraint(name, table, type_="check")
        op.execute("ALTER TABLE activities DROP CONSTRAINT IF EXISTS activities_user_id_fkey")
        op.create_foreign_key(
            "activities_user_id_fkey", "activities", "users", ["user_id"], ["id"]
        )
        op.drop_index("uq_users_email_lower", table_name="users")

    op.drop_index("ix_password_resets_expires_at", table_name="password_resets")
    op.drop_index("ix_email_otps_expires_at", table_name="email_otps")
    op.drop_index("ix_users_delete_requested_at", table_name="users")
    op.drop_column("activities", "updated_at")
    op.drop_column("activities", "created_at")
    op.drop_column("users", "created_at")
