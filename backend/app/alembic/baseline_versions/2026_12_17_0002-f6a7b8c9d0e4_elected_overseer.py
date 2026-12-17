"""elected overseer: the vault's last ballot and its announcement

Revision ID: f6a7b8c9d0e4
Revises: e5f6a7b8c9d3
Create Date: 2026-12-17 18:00:00.000000

Vault 99 elects its Overseer every 24 hours. ``vault.overseer_ballot`` keeps the last election
(when it was held and the tally). It is NULL for every existing vault, which is correct: none of
them runs the scenario, so there is nothing to backfill. Each result sends an OVERSEER_ELECTED
notification; autogenerate does not see enum values, so the label is added by hand.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "f6a7b8c9d0e4"
down_revision: str | Sequence[str] | None = "e5f6a7b8c9d3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("vault", sa.Column("overseer_ballot", sa.JSON(), nullable=True))
    op.execute("ALTER TYPE notificationtype ADD VALUE IF NOT EXISTS 'OVERSEER_ELECTED'")


def downgrade() -> None:
    """Drop the column; the enum label stays because PostgreSQL cannot drop an enum value."""
    op.drop_column("vault", "overseer_ballot")
