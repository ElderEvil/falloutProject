"""one rarity per consumable

Revision ID: c1d2e3f4a5b6
Revises: b7c1d2e3f4a5
Create Date: 2026-12-11 19:40:00.000000

Nuka-Cola Quantum was authored as common and rare across quests, so the same cola arrived as
two storage stacks. The grant path now resolves consumable rarity from CONSUMABLE_RARITIES;
this flips the rows minted before that rule.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "c1d2e3f4a5b6"
down_revision: str | Sequence[str] | None = "b7c1d2e3f4a5"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Postgres stores enum labels by member name, so the rarity literal is upper case.
    # Value follows the rarity scale the model applies on mint (rare = 100).
    op.execute(
        "UPDATE item SET rarity = 'RARE', value = 100 "
        "WHERE item_type = 'consumable' AND lower(name) = 'nuka-cola quantum' AND rarity <> 'RARE'"
    )


def downgrade() -> None:
    # No-op by design: the previous rarity was whichever quest minted the row.
    pass
