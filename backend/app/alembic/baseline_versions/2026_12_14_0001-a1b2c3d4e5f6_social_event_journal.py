"""add the social event journal

Revision ID: a1b2c3d4e5f6
Revises: f4a5b6c7d8e9
Create Date: 2026-12-14 09:00:00.000000

Tier 1 of the ambient social ladder: one row per pair per ambient-kind change, so the read path can
answer "what last passed between them" for a pair that is apart. Foreign keys cascade with their
parents; the room link only detaches.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "a1b2c3d4e5f6"
down_revision: str | Sequence[str] | None = "f4a5b6c7d8e9"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "social_event",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("vault_id", sa.Uuid(), nullable=False),
        sa.Column("dweller_1_id", sa.Uuid(), nullable=False),
        sa.Column("dweller_2_id", sa.Uuid(), nullable=False),
        sa.Column("kind", sa.String(length=16), nullable=True),
        sa.Column("delta", sa.Integer(), nullable=False),
        sa.Column("affinity_after", sa.Integer(), nullable=False),
        sa.Column("room_id", sa.Uuid(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(["dweller_1_id"], ["dweller.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["dweller_2_id"], ["dweller.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["room_id"], ["room.id"], ondelete="SET NULL"),
        sa.ForeignKeyConstraint(["vault_id"], ["vault.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(op.f("ix_social_event_id"), "social_event", ["id"], unique=False)
    op.create_index(op.f("ix_social_event_vault_id"), "social_event", ["vault_id"], unique=False)
    op.create_index(op.f("ix_social_event_dweller_1_id"), "social_event", ["dweller_1_id"], unique=False)
    op.create_index(op.f("ix_social_event_dweller_2_id"), "social_event", ["dweller_2_id"], unique=False)
    op.create_index(op.f("ix_social_event_room_id"), "social_event", ["room_id"], unique=False)
    op.create_index(
        "ix_social_event_pair_recent",
        "social_event",
        ["vault_id", "dweller_1_id", "dweller_2_id", sa.text("created_at DESC")],
        unique=False,
    )


def downgrade() -> None:
    op.drop_index("ix_social_event_pair_recent", table_name="social_event")
    op.drop_index(op.f("ix_social_event_room_id"), table_name="social_event")
    op.drop_index(op.f("ix_social_event_dweller_2_id"), table_name="social_event")
    op.drop_index(op.f("ix_social_event_dweller_1_id"), table_name="social_event")
    op.drop_index(op.f("ix_social_event_vault_id"), table_name="social_event")
    op.drop_index(op.f("ix_social_event_id"), table_name="social_event")
    op.drop_table("social_event")
