"""world generator v2: elevation and rivers on the world snapshot

Revision ID: c9d0e1f2a3b7
Revises: b8c9d0e1f2a6
Create Date: 2026-12-18 14:00:00.000000

``worldsnapshot.elevation`` (one byte per terrain cell) and ``worldsnapshot.rivers`` (registry-coordinate
polylines) exist only for generator v2 worlds. The existing v1 row has neither by design, so NULL is its true
value and there is no backfill.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "c9d0e1f2a3b7"
down_revision: str | Sequence[str] | None = "b8c9d0e1f2a6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("worldsnapshot", sa.Column("elevation", postgresql.JSONB(), nullable=True))
    op.add_column("worldsnapshot", sa.Column("rivers", postgresql.JSONB(), nullable=True))


def downgrade() -> None:
    op.drop_column("worldsnapshot", "rivers")
    op.drop_column("worldsnapshot", "elevation")
