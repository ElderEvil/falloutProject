"""one lunchbox type

Revision ID: b7c1d2e3f4a5
Revises: a3f5c7d9e1b2
Create Date: 2026-12-11 19:05:00.000000

Sealed lunchboxes are always legendary. Quests authored the same box as common or legendary,
so one item arrived as two storage stacks; the contents still roll their own rarity on open.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "b7c1d2e3f4a5"
down_revision: str | Sequence[str] | None = "a3f5c7d9e1b2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Value follows the rarity scale the model applies on mint (common 10, rare 100, legendary 500).
    # Postgres stores enum labels by member name, so the rarity literal is upper case.
    op.execute("UPDATE item SET rarity = 'LEGENDARY', value = 500 WHERE item_type = 'lunchbox'")


def downgrade() -> None:
    # No-op by design: the previous rarity was an accident of which reward minted the box,
    # so there is no state worth reconstructing.
    pass
