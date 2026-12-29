"""Store interactive quest attempts separately from existing timed quests."""

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision = "e5f6a7b8c9da"
down_revision = "d4e5f6a7b8c9"

status = sa.Enum("OUTBOUND", "WAITING", "PLAYING", "CLEARED", "RETREATED", "DEFEATED", name="questdungeonstatus")


def upgrade() -> None:
    op.create_table(
        "quest_dungeon_run",
        sa.Column("id", sa.Uuid(), primary_key=True, index=True),
        sa.Column("created_at", sa.DateTime(timezone=True)),
        sa.Column("updated_at", sa.DateTime(timezone=True)),
        sa.Column("vault_id", sa.Uuid(), nullable=False),
        sa.Column("quest_id", sa.Uuid(), nullable=False),
        sa.Column("status", status, nullable=False),
        sa.Column("party_ids", sa.JSON(), nullable=False),
        sa.Column("content_version", sa.Integer(), nullable=False),
        sa.Column("rooms", JSONB(), nullable=False),
        sa.Column("room_cursor", sa.Integer(), nullable=False),
        sa.Column("flags", JSONB(), nullable=False),
        sa.Column("supplies", JSONB(), nullable=False),
        sa.Column("pending_loot", JSONB(), nullable=False),
        sa.Column("finished_at", sa.DateTime(timezone=True)),
        sa.ForeignKeyConstraint(
            ["vault_id", "quest_id"],
            ["vaultquestcompletionlink.vault_id", "vaultquestcompletionlink.quest_id"],
            ondelete="CASCADE",
        ),
        sa.CheckConstraint(
            "(finished_at IS NULL) = (status IN ('OUTBOUND', 'WAITING', 'PLAYING'))",
            name="ck_quest_dungeon_finish",
        ),
        sa.CheckConstraint("json_array_length(party_ids) BETWEEN 1 AND 3", name="ck_quest_dungeon_party"),
        sa.CheckConstraint("room_cursor >= 0", name="ck_quest_dungeon_cursor"),
    )
    op.create_index(
        "uq_quest_dungeon_open",
        "quest_dungeon_run",
        ["vault_id", "quest_id"],
        unique=True,
        postgresql_where=sa.text("finished_at IS NULL"),
    )


def downgrade() -> None:
    op.drop_table("quest_dungeon_run")
    status.drop(op.get_bind())
