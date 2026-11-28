"""add the danger encounter snapshot to quest completion links

Revision ID: a9d3b7c1e5f2
Revises: f7c2a9e4d1b3
Create Date: 2026-11-28 00:02:00.000000

Stores the start-time danger profile and band for combat quests so arrival can resolve without
re-reading tuning. Non-combat and legacy links stay NULL and resolve as before.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision: str = "a9d3b7c1e5f2"
down_revision: str | Sequence[str] | None = "a4d6f0c8b2e1"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("vaultquestcompletionlink", sa.Column("encounter_snapshot", JSONB(), nullable=True))


def downgrade() -> None:
    op.drop_column("vaultquestcompletionlink", "encounter_snapshot")
