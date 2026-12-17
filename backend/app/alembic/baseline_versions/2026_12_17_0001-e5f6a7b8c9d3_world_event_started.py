"""announce each world week to the vaults

Revision ID: e5f6a7b8c9d3
Revises: d4e5f6a7b8c2
Create Date: 2026-12-17 12:00:00.000000

World events became rotating "Week of ..." events; each start sends a WORLD_EVENT_STARTED
notification. Autogenerate does not see enum values, so the label is added by hand. PostgreSQL
has no DROP VALUE, so the downgrade is a documented no-op.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "e5f6a7b8c9d3"
down_revision: str | Sequence[str] | None = "d4e5f6a7b8c2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("ALTER TYPE notificationtype ADD VALUE IF NOT EXISTS 'WORLD_EVENT_STARTED'")


def downgrade() -> None:
    """No-op: PostgreSQL cannot drop an enum value; an unused label is harmless."""
