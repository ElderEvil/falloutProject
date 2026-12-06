"""The vault feed page: excluded notification types must be dropped before the limit applies."""

from datetime import timedelta
from typing import Any

from app import crud
from app.core.enums import NotificationPriority, NotificationType
from app.models.notification import Notification
from app.utils.time import utcnow


def _notify(vault: Any, kind: NotificationType, message: str, *, at: Any) -> Notification:
    """A notification with an explicit timestamp, so ordering is deterministic in the test."""
    return Notification(
        user_id=vault.user_id,
        vault_id=vault.id,
        notification_type=kind,
        priority=NotificationPriority.NORMAL,
        title=kind.value.replace("_", " ").title(),
        message=message,
        created_at=at,
    )


async def test_excluded_types_never_crowd_the_page(async_session, vault):
    """Twelve training rounds newer than a birth must not push it out of a twelve-row feed."""
    base = utcnow()
    birth = _notify(vault, NotificationType.BABY_BORN, "Pip was born.", at=base)
    rounds = [
        _notify(
            vault,
            NotificationType.TRAINING_COMPLETE,
            f"Luck improved by 1, now {i + 2}.",
            at=base + timedelta(seconds=i + 1),
        )
        for i in range(12)
    ]
    async_session.add(birth)
    async_session.add_all(rounds)
    await async_session.commit()

    unfiltered = await crud.notification.get_recent_for_vault(async_session, vault.id, limit=12)
    filtered = await crud.notification.get_recent_for_vault(
        async_session,
        vault.id,
        limit=12,
        exclude_types=(NotificationType.TRAINING_COMPLETE,),
    )

    assert birth.id not in {row.id for row in unfiltered}
    assert [row.id for row in filtered] == [birth.id]


async def test_no_exclusion_keeps_every_type(async_session, vault):
    """The exclusion is opt-in: other callers still see the unfiltered feed."""
    async_session.add(
        _notify(vault, NotificationType.TRAINING_COMPLETE, "Charisma improved by 1.", at=utcnow())
    )
    await async_session.commit()

    rows = await crud.notification.get_recent_for_vault(async_session, vault.id, limit=12)

    assert [row.notification_type for row in rows] == [NotificationType.TRAINING_COMPLETE]
