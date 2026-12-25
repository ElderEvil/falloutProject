"""synth raid incident type

Revision ID: e1f2a3b4c5d9
Revises: d0e1f2a3b4c8
Create Date: 2026-12-25 12:00:00.000000

Pods on the previous release cannot read a row that carries the new label, so random spawns stay off until
``INCIDENT_WEIGHT_SYNTH_RAID`` is raised. A superuser can still start one by hand: wait until the rollout has
finished, and after the first raid only roll back to a release that knows the type.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "e1f2a3b4c5d9"
down_revision: str | Sequence[str] | None = "d0e1f2a3b4c8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("ALTER TYPE incidenttype ADD VALUE IF NOT EXISTS 'SYNTH_RAID'")


def downgrade() -> None:
    """PostgreSQL cannot drop an enum value, so the unused label stays."""
