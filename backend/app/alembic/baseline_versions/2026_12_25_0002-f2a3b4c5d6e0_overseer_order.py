"""the Overseer's standing order

Revision ID: f2a3b4c5d6e0
Revises: a4b5c6d7e8f1
Create Date: 2026-12-25 18:00:00.000000

NULL is correct for every existing vault: none has given an order yet, so there is no backfill.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "f2a3b4c5d6e0"
down_revision: str | Sequence[str] | None = "a4b5c6d7e8f1"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("vault", sa.Column("overseer_order", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("vault", "overseer_order")
