"""add treaty clocks to vaultrelation

Revision ID: a4d6f0c8b2e1
Revises: e7b4c9d2a1f8
Create Date: 2026-11-28 00:02:00.000000

Slice 2a of the Envoy Terminal (docs/plans/2026-11-28-vault-diplomacy.md): the pair row
gains its treaty clocks so upkeep can be settled lazily and a ceasefire can lapse on read.

* ``settled_at`` — last day billed; NULL on rows that predate upkeep, which is read as
  "start the clock now" rather than a backfill of history nobody recorded.
* ``status_since`` — when the pair entered its current status.
* ``ceasefire_until`` — read-time lapse, never a job.
* ``war_started_at`` — War Fatigue reads this in Slice 2b.

All four are nullable ``timestamptz`` (the app's UTCDateTime): SQLite tests pass a naive
``TIMESTAMP``, ``alembic check`` does not. No backfill, no index — the settle path reads
relations by vault id through the existing per-vault indexes.
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "a4d6f0c8b2e1"
down_revision: str | Sequence[str] | None = "f7c2a9e4d1b3"  # the encounter-snapshot migration landed first on master
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("vaultrelation", sa.Column("settled_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("vaultrelation", sa.Column("status_since", sa.DateTime(timezone=True), nullable=True))
    op.add_column("vaultrelation", sa.Column("ceasefire_until", sa.DateTime(timezone=True), nullable=True))
    op.add_column("vaultrelation", sa.Column("war_started_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column("vaultrelation", "war_started_at")
    op.drop_column("vaultrelation", "ceasefire_until")
    op.drop_column("vaultrelation", "status_since")
    op.drop_column("vaultrelation", "settled_at")
