"""road tollbooths: the booths on an exploration leg and a pending stop

Revision ID: b8c9d0e1f2a6
Revises: a7b8c9d0e1f5
Create Date: 2026-12-18 12:00:00.000000

``exploration.tolls`` holds the tollbooths on the current leg's route, the ones the run already dealt with
and a pending stop. NULL means no booth on the way, which is true of every existing run, so there is no backfill.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "b8c9d0e1f2a6"
down_revision: str | Sequence[str] | None = "a7b8c9d0e1f5"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("exploration", sa.Column("tolls", postgresql.JSONB(), nullable=True))


def downgrade() -> None:
    op.drop_column("exploration", "tolls")
