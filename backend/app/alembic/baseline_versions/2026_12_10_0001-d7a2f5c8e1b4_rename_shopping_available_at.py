"""Rename the settlement trip clock from caravan to shopping.

Revision ID: d7a2f5c8e1b4
Revises: c4e1a7b93d20
Create Date: 2026-12-10 00:00:00.000000

A shopping trip is a trip; a caravan is the traders. The column names the trip's cooldown, so it
takes the shopping name. A rename keeps the stamped cooldowns, which a drop-and-add would erase and
hand every settlement a free trade on deploy.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "d7a2f5c8e1b4"
down_revision: str | None = "c4e1a7b93d20"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Rename ``vaultlocationstate.caravan_available_at`` to ``shopping_available_at``."""
    op.alter_column("vaultlocationstate", "caravan_available_at", new_column_name="shopping_available_at")


def downgrade() -> None:
    """Rename it back; the values are untouched either way."""
    op.alter_column("vaultlocationstate", "shopping_available_at", new_column_name="caravan_available_at")
