"""objective rewards follow the caps bands

Revision ID: d2e3f4a5b6c7
Revises: c1d2e3f4a5b6
Create Date: 2026-12-11 20:10:00.000000

Objective seeding skips rows whose template_key already exists, so a shipped vault kept the
old daily and weekly payouts while the data files said otherwise; completion pays the stored
reward or the per-vault snapshot. This rewrites both to the banded amounts.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "d2e3f4a5b6c7"
down_revision: str | Sequence[str] | None = "c1d2e3f4a5b6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

#: template_key, previous reward text, banded reward text
CHANGED: list[tuple[str, str, str]] = [
    ('daily:assign 2 dwellers', '40 caps', '100 caps'),
    ('daily:assign 3 dwellers', '60 caps', '120 caps'),
    ('daily:assign 4 dwellers', '80 caps', '140 caps'),
    ('daily:build 2 rooms', '50 caps', '120 caps'),
    ('daily:build 3 rooms', '75 caps', '160 caps'),
    ('daily:collect 150 food', '25 caps', '100 caps'),
    ('daily:collect 150 power', '25 caps', '100 caps'),
    ('daily:collect 150 water', '25 caps', '100 caps'),
    ('daily:collect 200 caps', '20 caps', '100 caps'),
    ('daily:collect 250 food', '40 caps', '120 caps'),
    ('daily:collect 250 power', '40 caps', '120 caps'),
    ('daily:collect 250 water', '40 caps', '120 caps'),
    ('daily:collect 300 caps', '30 caps', '120 caps'),
    ('daily:collect 500 caps', '50 caps', '150 caps'),
    ('daily:correctly assign 2 dwellers', '50 caps', '130 caps'),
    ('daily:correctly assign 3 dwellers', '75 caps', '170 caps'),
    ('daily:scrap a rare outfit', '38 caps', '120 caps'),
    ('daily:scrap a rare weapon', '38 caps', '120 caps'),
    ('daily:train 1 dweller', '50 caps', '130 caps'),
    ('daily:train 2 dwellers', '100 caps', '200 caps'),
    ('weekly:assign 10 dwellers', '200 caps', '500 caps'),
    ('weekly:assign 5 dwellers', '100 caps', '300 caps'),
    ('weekly:assign 8 dwellers', '160 caps', '400 caps'),
    ('weekly:build 10 rooms', '250 caps', '550 caps'),
    ('weekly:build 5 rooms', '125 caps', '300 caps'),
    ('weekly:build 7 rooms', '175 caps', '400 caps'),
    ('weekly:collect 1000 food', '100 caps', '300 caps'),
    ('weekly:collect 1000 power', '100 caps', '300 caps'),
    ('weekly:collect 1000 water', '100 caps', '300 caps'),
    ('weekly:collect 2000 caps', '200 caps', '300 caps'),
    ('weekly:collect 2000 food', '200 caps', '400 caps'),
    ('weekly:collect 2000 power', '200 caps', '400 caps'),
    ('weekly:collect 2000 water', '200 caps', '400 caps'),
    ('weekly:collect 3000 caps', '300 caps', '400 caps'),
    ('weekly:collect 5000 caps', '500 caps', '600 caps'),
    ('weekly:complete 1 main quest', '150 caps', '600 caps'),
    ('weekly:complete 2 expeditions', '200 caps', '500 caps'),
    ('weekly:complete 3 expeditions', '300 caps', '700 caps'),
    ('weekly:correctly assign 5 dwellers', '125 caps', '450 caps'),
    ('weekly:correctly assign 8 dwellers', '200 caps', '600 caps'),
    ('weekly:level up 2 dwellers to lv.10', '150 caps', '450 caps'),
    ('weekly:level up 2 dwellers to lv.5', '150 caps', '350 caps'),
    ('weekly:level up 3 dwellers to lv.5', '225 caps', '500 caps'),
    ('weekly:reach 30 dwellers', '300 caps', '600 caps'),
    ('weekly:recover 4 circuitry', '150 caps', '350 caps'),
    ('weekly:salvage 6 adhesive', '150 caps', '350 caps'),
    ('weekly:train 3 dwellers', '150 caps', '350 caps'),
    ('weekly:train 5 dwellers', '250 caps', '550 caps'),
]


def upgrade() -> None:
    connection = op.get_bind()
    update_reward = sa.text("UPDATE objective SET reward = :new WHERE template_key = :key")
    # In-flight objectives were promised the old amount; move them with the rule so a vault
    # does not pay two rewards for the same objective.
    update_snapshot = sa.text(
        "UPDATE vaultobjectiveprogresslink AS link SET reward_snapshot = :new "
        "FROM objective AS o WHERE o.id = link.objective_id "
        "AND o.template_key = :key AND link.reward_snapshot = :old"
    )
    for key, old, new in CHANGED:
        connection.execute(update_reward, {"key": key, "new": new})
        connection.execute(update_snapshot, {"key": key, "old": old, "new": new})


def downgrade() -> None:
    # No-op by design: restoring the pre-band payouts would reintroduce the imbalance, and the
    # snapshots already rewritten cannot be told apart from ones assigned under the new rule.
    pass
