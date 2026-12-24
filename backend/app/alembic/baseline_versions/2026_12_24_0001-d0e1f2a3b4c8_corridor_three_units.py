"""corridors span their whole 3-unit slot

Revision ID: d0e1f2a3b4c8
Revises: c9d0e1f2a3b7
Create Date: 2026-12-24 12:00:00.000000

A corridor always reserved a 3-unit build slot but was stored as a 1-unit room, so the grid drew a sliver
with a gap beside it. The footprint columns now match the catalog. A corridor whose slot leaves the floor or
holds another room keeps its old footprint; ``room_rules`` still supports that shape, which pods on the
previous release also keep writing until the rollout finishes.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "d0e1f2a3b4c8"
down_revision: str | Sequence[str] | None = "c9d0e1f2a3b7"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Frozen copy of the 28-unit floor: the last unit a room may cover is 27.
WIDEN_CORRIDORS = """
UPDATE room SET size = 3, size_min = 3, size_max = 3
WHERE LOWER(TRIM(name)) = 'corridor'
  AND size_min = 1 AND size_max = 1 AND COALESCE(size, 1) = 1
  AND coordinate_x + 2 <= 27
  AND NOT EXISTS (
    SELECT 1 FROM room AS other
    WHERE other.vault_id = room.vault_id
      AND other.id <> room.id
      AND other.coordinate_y = room.coordinate_y
      AND other.coordinate_x <= room.coordinate_x + 2
      AND other.coordinate_x + COALESCE(other.size, other.size_min) - 1 >= room.coordinate_x
  )
"""


def upgrade() -> None:
    op.execute(WIDEN_CORRIDORS)


def downgrade() -> None:
    # No-op by design: the wider footprint covers only units the corridor already reserved.
    pass
