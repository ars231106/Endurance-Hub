"""Password reset tokens, plus the composite index analytics relies on.

Revision ID: 0002
Revises: 0001
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "0002"
down_revision: Union[str, None] = "0001"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _create_table() -> None:
    op.create_table(
        "password_resets",
        sa.Column("id", sa.Integer(), nullable=False),
        sa.Column("email", sa.String(), nullable=False),
        # SHA-256 of the token; the plain value exists only in the email.
        sa.Column("token_hash", sa.String(), nullable=False),
        sa.Column("expires_at", sa.DateTime(), nullable=False),
        sa.Column("used_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("requested_ip", sa.String(), nullable=True),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("token_hash"),
    )
    op.create_index(op.f("ix_password_resets_id"), "password_resets", ["id"])
    op.create_index(op.f("ix_password_resets_email"), "password_resets", ["email"])
    op.create_index(op.f("ix_password_resets_token_hash"), "password_resets", ["token_hash"])


def _adopt_existing_table() -> None:
    """Reshapes the create_all version of the table to match this one:
    a unique constraint plus a plain index, not a single unique index."""
    bind = op.get_bind()
    if bind.dialect.name != "postgresql":
        return
    if not sa.inspect(bind).get_unique_constraints("password_resets"):
        op.create_unique_constraint(
            "password_resets_token_hash_key", "password_resets", ["token_hash"]
        )
    op.drop_index("ix_password_resets_token_hash", table_name="password_resets", if_exists=True)
    op.create_index("ix_password_resets_token_hash", "password_resets", ["token_hash"])


def upgrade() -> None:
    # A failed earlier boot could fall back to create_all, which built this
    # table while leaving the version at 0001. Creating it again then failed
    # on every boot, and silently blocked all later migrations.
    if sa.inspect(op.get_bind()).has_table("password_resets"):
        _adopt_existing_table()
    else:
        _create_table()

    # Every analytics query filters on user_id and orders or ranges on
    # date. A composite index serves both in one pass; the single-column
    # user_id index alone would still require sorting the matched rows.
    op.create_index(
        "ix_activities_user_date",
        "activities",
        ["user_id", "date"],
        if_not_exists=True,
    )


def downgrade() -> None:
    op.drop_index("ix_activities_user_date", table_name="activities")
    op.drop_table("password_resets")
