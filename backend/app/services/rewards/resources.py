"""Cap, resource, experience, and medication grants for reward settlement.

Each grant owns one transaction; medication rides the dweller stock path so it stays usable for treatment.
Deferred delivery defers the commit (app.utils.reward_delivery).
"""

import logging
from typing import Any
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import RewardType
from app.core.event_bus import GameEvent, event_bus
from app.crud.storage import storage as storage_crud
from app.models.storage import Storage
from app.options.races import can_use_radaway
from app.services.user_service import user_service
from app.utils.reward_delivery import persist_reward_change, reward_delivery_is_deferred

logger = logging.getLogger(__name__)

# One dweller holds at most this many of each chem (the Dweller model's ceiling), so a three-dweller party
# walks home with up to 45 of each. That carry space, not the Medbay, is why a young vault can take a cart.
MEDICATION_CARRY_LIMIT = 15

# Item type -> dweller column. Fallout spells it "stimpak"; the Dweller model spells the column "stimpack".
MEDICATION_STOCK_FIELD = {"stimpak": "stimpack", "radaway": "radaway"}


async def carry_medication(db_session: AsyncSession, dwellers: list[Any], field: str, amount: int) -> int:
    """Hand chems to the given dwellers, each up to its ceiling; returns how many found a carrier."""
    placed = 0
    for dweller in dwellers:
        if placed >= amount:
            break
        room = MEDICATION_CARRY_LIMIT - (getattr(dweller, field) or 0)
        if room <= 0:
            continue
        moved = min(room, amount - placed)
        setattr(dweller, field, (getattr(dweller, field) or 0) + moved)
        await persist_reward_change(db_session, dweller)
        placed += moved
    return placed


async def grant_caps(
    db_session: AsyncSession, vault_id: UUID, amount: int, *, emit_event: bool = True
) -> dict[str, Any]:
    from app.crud.vault import vault as vault_crud
    from app.services.vault_service import vault_service

    vault_obj = await vault_crud.get(db_session, id=vault_id)
    if reward_delivery_is_deferred(db_session):
        credited = min(vault_obj.bottle_caps + amount, 999_999) - vault_obj.bottle_caps
        vault_obj.bottle_caps += credited
        await persist_reward_change(db_session, vault_obj)
        await user_service.record_vault_statistic(db_session, vault_id, "total_caps_earned", credited, commit=False)
    else:
        await vault_service.deposit_caps(
            db_session=db_session, vault_obj=vault_obj, amount=amount, emit_event=emit_event
        )

    logger.info(f"Granted {amount} caps to vault {vault_id}")
    return {"reward_type": RewardType.CAPS, "amount": amount}


async def grant_resource(db_session: AsyncSession, vault_id: UUID, resource_type: str, amount: int) -> dict[str, Any]:
    from app.crud.vault import vault as vault_crud

    vault_obj = await vault_crud.get(db_session, id=vault_id)
    deferred = reward_delivery_is_deferred(db_session)

    match resource_type.lower():
        case "food":
            new_value = min(vault_obj.food + amount, vault_obj.food_max)
            field = "food"
        case "water":
            new_value = min(vault_obj.water + amount, vault_obj.water_max)
            field = "water"
        case "power":
            new_value = min(vault_obj.power + amount, vault_obj.power_max)
            field = "power"
        case _:
            msg = f"Invalid resource_type: {resource_type}. Must be 'food', 'water', or 'power'"
            raise ValueError(msg)

    if deferred:
        setattr(vault_obj, field, new_value)
        await persist_reward_change(db_session, vault_obj)
    else:
        await vault_crud.update(db_session, id=vault_id, obj_in={field: new_value})

    logger.info(f"Granted {amount} {resource_type} to vault {vault_id}")
    return {"reward_type": RewardType.RESOURCE, "resource_type": resource_type, "amount": amount}


async def grant_experience(db_session: AsyncSession, dweller_ids: list[UUID], amount: int) -> dict[str, Any]:
    from app.crud.dweller import dweller as dweller_crud
    from app.services.dweller_service import dweller_service

    leveled_up: list[str] = []
    granted_to: list[str] = []

    for raw_id in dweller_ids:
        dweller_id = UUID(raw_id) if isinstance(raw_id, str) else raw_id
        dweller_obj = await dweller_crud.get(db_session, id=dweller_id)
        old_level = dweller_obj.level
        await dweller_service.add_experience(db_session, dweller_obj, amount)
        granted_to.append(str(dweller_id))

        await db_session.refresh(dweller_obj)
        if dweller_obj.level > old_level:
            leveled_up.append(str(dweller_id))

    logger.info(f"Granted {amount} XP to {len(granted_to)} dweller(s), {len(leveled_up)} leveled up")
    return {
        "reward_type": RewardType.EXPERIENCE,
        "amount": amount,
        "dweller_ids": granted_to,
        "leveled_up": leveled_up,
    }


async def grant_stimpak(
    db_session: AsyncSession, vault_id: UUID, amount: int, *, emit_event: bool = True
) -> dict[str, Any]:
    """Grant stimpaks to random dweller in vault."""
    return await _grant_medication(db_session, vault_id, amount, RewardType.STIMPAK, "stimpack", emit_event=emit_event)


async def grant_radaway(
    db_session: AsyncSession, vault_id: UUID, amount: int, *, emit_event: bool = False
) -> dict[str, Any]:
    """Grant radaways to random dweller in vault."""
    return await _grant_medication(db_session, vault_id, amount, RewardType.RADAWAY, "radaway", emit_event=emit_event)


async def _grant_medication(
    db_session: AsyncSession,
    vault_id: UUID,
    amount: int,
    reward_type: RewardType,
    stock_field: str,
    *,
    emit_event: bool = False,
) -> dict[str, Any]:
    from app.crud.dweller import dweller as dweller_crud

    dwellers = await dweller_crud.get_multi_by_vault(db_session, vault_id=vault_id, skip=0, limit=100)
    if not dwellers:
        logger.warning(f"No dwellers found in vault {vault_id} to grant {reward_type}s")
        return {"reward_type": reward_type, "amount": 0, "message": "No dwellers found"}

    carriers: list[Any] = list(dwellers)
    if stock_field == "radaway":
        carriers = [dweller for dweller in dwellers if can_use_radaway(dweller)]

    # Spread across carriers up to the ceiling rather than piling onto one at random: a dweller holding 20
    # stimpaks breaks the Dweller model's le=15, and the shop already refuses to sell past the same room.
    placed = await carry_medication(db_session, carriers, stock_field, amount)
    result: dict[str, Any] = {"reward_type": reward_type, "amount": amount}
    if placed:
        result["dweller_id"] = str(carriers[0].id)
    if placed < amount:
        # Nobody could take the rest: vault stock holds it, so a reward never evaporates and no dweller
        # ends up over the ceiling. The shop refuses instead of reaching this branch.
        storage = await storage_crud.get_by_vault(db_session, vault_id) or Storage(vault_id=vault_id)
        setattr(storage, stock_field, (getattr(storage, stock_field) or 0) + amount - placed)
        await persist_reward_change(db_session, storage)
        result["vault_id"] = str(vault_id)
    if emit_event and not reward_delivery_is_deferred(db_session):
        await event_bus.emit(GameEvent.ITEM_COLLECTED, vault_id, {"item_type": reward_type, "amount": amount})

    logger.info("Granted %s %ss in vault %s", amount, reward_type, vault_id)
    return result


def _medication_kind(name: str) -> str | None:
    """Map a medication item name to its stock kind; None for non-medication."""
    normalized = name.lower()
    if "radaway" in normalized or "rad-away" in normalized or "rad away" in normalized:
        return "radaway"
    if "stimpak" in normalized:
        return "stimpak"
    return None
