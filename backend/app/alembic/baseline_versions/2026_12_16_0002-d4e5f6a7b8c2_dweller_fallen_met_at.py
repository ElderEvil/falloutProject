"""record when another vault's explorer met a fallen dweller

Revision ID: d4e5f6a7b8c2
Revises: c3d4e5f6a7b1
Create Date: 2026-12-16 15:00:00.000000

Issue 1906: a roam fight can meet another player's fallen dweller, once each. NULL means "not met
yet", which is correct for every existing row, so there is nothing to backfill.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "d4e5f6a7b8c2"
down_revision: str | Sequence[str] | None = "c3d4e5f6a7b1"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("dweller", sa.Column("fallen_met_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column("dweller", "fallen_met_at")
