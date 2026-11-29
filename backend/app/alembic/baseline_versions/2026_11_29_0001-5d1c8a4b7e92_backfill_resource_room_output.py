"""Backfill output for rooms that shipped with no usable production formula.

Revision ID: 5d1c8a4b7e92
Revises: c3e5f7a9b1d2
Create Date: 2026-11-29 22:05:00.000000

Four rooms shipped unable to produce anything, each in its own way:

* ``Nuclear reactor`` had ``"~1.3*(3*S*L+15*2^(S-1)*-8*(S-1)-9+?)"`` — ``?`` is not arithmetic, so
  ``ast.parse`` raised ``SyntaxError`` and ``_evaluate_formula_logged`` stored 0.
* ``Garden``, ``Water purification`` and ``Nuka-Cola bottler`` had no ``output_formula`` at all, so
  they were created with no output while still costing caps and dwellers.

The data fix only helps rooms built or upgraded afterwards, so rows already stored with
``output IS NULL OR output = 0`` are recomputed here with the same arithmetic the corrected formulas
use — four times a base producer for the 4x-capacity rooms, twice for the Nuka-Cola bottler, which
splits its output across power, food and water by its endurance ability.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "5d1c8a4b7e92"
down_revision: str | None = "c3e5f7a9b1d2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

def upgrade() -> None:
    """Recompute output for the rooms that were stored with no usable formula."""
    # 4x the base producer's (2*S*(L+4))-2, matching these rooms' 4x larger capacity.
    op.execute(
        sa.text(
            """
            UPDATE room
            SET output = 8 * COALESCE(size, size_min) * (tier + 4) - 8
            WHERE name IN ('Nuclear reactor', 'Garden', 'Water purification')
              AND (output IS NULL OR output = 0)
            """
        )
    )
    # 2x the base producer: the endurance ability splits it across power, food and water.
    op.execute(
        sa.text(
            """
            UPDATE room
            SET output = 4 * COALESCE(size, size_min) * (tier + 4) - 4
            WHERE name = 'Nuka-Cola bottler'
              AND (output IS NULL OR output = 0)
            """
        )
    )


def downgrade() -> None:
    """Restore the shipped state: these rooms produce nothing until the data fix is re-applied."""
    op.execute(
        sa.text(
            """
            UPDATE room
            SET output = 0
            WHERE name IN ('Nuclear reactor', 'Garden', 'Water purification', 'Nuka-Cola bottler')
            """
        )
    )
