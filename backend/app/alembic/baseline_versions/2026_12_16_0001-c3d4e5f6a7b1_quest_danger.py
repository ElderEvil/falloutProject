"""add the catalog danger rating to quests

Revision ID: c3d4e5f6a7b1
Revises: b2c3d4e5f6a0
Create Date: 2026-12-16 12:00:00.000000

Daily combat quests are open to every dweller, so no level gate bands them and they could never
fail on strength. A 1-5 ``danger`` from the quest catalog gives them a power profile. The column is
nullable on purpose: NULL means "no catalog rating" and is distinguishable from any real level.
No backfill here: the startup quest seeder syncs catalog metadata by title on every boot, so
existing rows pick up their rating when the new image starts, before any read serves it.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c3d4e5f6a7b1"
down_revision: str | Sequence[str] | None = "b2c3d4e5f6a0"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("quest", sa.Column("danger", sa.Integer(), nullable=True))


def downgrade() -> None:
    op.drop_column("quest", "danger")
