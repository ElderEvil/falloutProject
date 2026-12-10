"""add the raid shield

Revision ID: a3f5c7d9e1b2
Revises: c4e1a7b93d20
Create Date: 2026-12-10 18:00:00.000000

A raided vault cannot be raided again for six hours. The deadline lives on the vault so the atlas
can draw the shield without a per-marker raid query.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "a3f5c7d9e1b2"
down_revision: str | Sequence[str] | None = "e5b8c3d1a7f9"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("vault", sa.Column("shielded_until", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column("vault", "shielded_until")
