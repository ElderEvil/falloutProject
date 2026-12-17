"""road routing: an exploration leg's planned path

Revision ID: a7b8c9d0e1f5
Revises: f6a7b8c9d0e4
Create Date: 2026-12-17 23:00:00.000000

``exploration.route`` holds the current leg's path over found roads. NULL keeps the straight heading every
existing run already walks, so there is no backfill.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "a7b8c9d0e1f5"
down_revision: str | Sequence[str] | None = "f6a7b8c9d0e4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("exploration", sa.Column("route", postgresql.JSONB(), nullable=True))


def downgrade() -> None:
    op.drop_column("exploration", "route")
