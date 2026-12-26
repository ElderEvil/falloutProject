"""the Barbershop needs no worker

Revision ID: a4b5c6d7e8f1
Revises: e1f2a3b4c5d9
Create Date: 2026-12-26 18:00:00.000000

Nobody can be posted to the Barbershop any more, so everyone still there becomes unassigned and each vault
gets one notice. Pods on the previous release may post someone again until the rollout finishes; such a dweller
simply stays listed there until the player moves them.
"""

import uuid
from collections import defaultdict
from collections.abc import Sequence
from datetime import UTC, datetime

import sqlalchemy as sa
from alembic import op

revision: str = "a4b5c6d7e8f1"
down_revision: str | Sequence[str] | None = "e1f2a3b4c5d9"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

room = sa.table("room", sa.column("id", sa.Uuid), sa.column("name", sa.String), sa.column("vault_id", sa.Uuid))
vault = sa.table("vault", sa.column("id", sa.Uuid), sa.column("user_id", sa.Uuid))
dweller = sa.table(
    "dweller",
    sa.column("id", sa.Uuid),
    sa.column("room_id", sa.Uuid),
    sa.column("first_name", sa.String),
    sa.column("is_deleted", sa.Boolean),
    sa.column("status", sa.Enum("IDLE", "WORKING", name="dwellerstatusenum", create_type=False)),
)
notification = sa.table(
    "notification",
    sa.column("id", sa.Uuid),
    sa.column("user_id", sa.Uuid),
    sa.column("vault_id", sa.Uuid),
    sa.column("notification_type", sa.Enum("ROOM_UNLOCKED", name="notificationtype", create_type=False)),
    sa.column("priority", sa.Enum("NORMAL", name="notificationpriority", create_type=False)),
    sa.column("title", sa.String),
    sa.column("message", sa.String),
    sa.column("is_read", sa.Boolean),
    sa.column("is_dismissed", sa.Boolean),
    sa.column("created_at", sa.DateTime(timezone=True)),
)


def upgrade() -> None:
    connection = op.get_bind()
    barbershop = sa.func.lower(sa.func.trim(room.c.name)) == "barbershop"
    staff = connection.execute(
        sa.select(dweller.c.first_name, vault.c.id, vault.c.user_id)
        .join_from(dweller, room, dweller.c.room_id == room.c.id)
        .join(vault, room.c.vault_id == vault.c.id)
        .where(barbershop, dweller.c.is_deleted.is_(False))
        .order_by(dweller.c.first_name)
    ).all()

    posted_here = dweller.c.room_id.in_(sa.select(room.c.id).where(barbershop))
    # Someone out exploring or training keeps that status; only the job in the room ends.
    connection.execute(dweller.update().where(posted_here, dweller.c.status == "WORKING").values(status="IDLE"))
    connection.execute(dweller.update().where(posted_here).values(room_id=None))

    names: dict[tuple[uuid.UUID, uuid.UUID], list[str]] = defaultdict(list)
    for first_name, vault_id, user_id in staff:
        if user_id is not None:
            names[vault_id, user_id].append(first_name)
    for (vault_id, user_id), released in names.items():
        connection.execute(
            notification.insert().values(
                id=uuid.uuid4(),
                user_id=user_id,
                vault_id=vault_id,
                notification_type="ROOM_UNLOCKED",
                priority="NORMAL",
                title="The Barbershop needs no worker now",
                message=f"{', '.join(released)[:800]} can take another job. Open the room to change anyone's look.",
                is_read=False,
                is_dismissed=False,
                created_at=datetime.now(UTC),
            )
        )


def downgrade() -> None:
    """No-op by design: who worked there is not recorded, and the previous release accepts an empty room."""
