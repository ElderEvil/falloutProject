"""Reward item and dweller grants.

Catalog items materialize through app.utils.item_factory (the only sanctioned constructors); grant_item routes
dweller and medication rewards before touching storage so treatment stock and population capacity use the
original paths.
"""

import logging
import random
import re
from typing import Any
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import ContentProvenanceEnum, RarityEnum, RewardType
from app.core.event_bus import GameEvent, event_bus
from app.crud.storage import get_available_space
from app.crud.storage import storage as storage_crud
from app.models.dweller import Dweller
from app.models.storage import Storage
from app.schemas.dweller import DwellerTemplate
from app.services.rewards.resources import _medication_kind, grant_radaway, grant_stimpak
from app.services.user_service import user_service
from app.utils.dwellers import clamp_level_for_rarity, level_progress, rarity_level_bounds
from app.utils.exceptions import (
    ResourceConflictException,
    ResourceNotFoundException,
    ensure_found,
)
from app.utils.item_factory import build_item, build_outfit, build_weapon
from app.utils.reward_delivery import persist_reward_change, reward_delivery_is_deferred
from app.utils.storage_policy import is_nuka_cola_consumable

logger = logging.getLogger(__name__)


def _parse_quantity(data: dict[str, Any]) -> int:
    raw = data.get("quantity", data.get("amount", 1))
    try:
        qty = int(raw)
    except TypeError, ValueError:
        qty = 1
    return max(1, qty)


def storage_full_message(needed: int, available: int) -> str:
    """Player-facing refusal: what the reward needs and what is open right now."""
    slots = "slot" if needed == 1 else "slots"
    verb = "is" if available == 1 else "are"
    return (
        f"Storage is full — this reward needs {needed} free {slots} and {available} {verb} open. "
        "Free up space in Storage, then try again."
    )


def required_storage_slots(item_data: dict[str, Any]) -> int:
    """Slots a grant_item call will occupy; mirrors its routing so a claim can be sized up front."""
    from app.schemas.quest import infer_item_type

    item_name = str(item_data.get("item_name", item_data.get("name", "")))
    item_type = infer_item_type(item_name, item_data)
    if item_type == "dweller" or _medication_kind(item_name) is not None:
        return 0
    return 0 if is_nuka_cola_consumable(item_type, item_name) else _parse_quantity(item_data)


async def _storage_for(db_session: AsyncSession, vault_id: UUID) -> Storage:
    storage_obj = await storage_crud.get_by_vault(db_session, vault_id)
    return ensure_found(storage_obj, Storage, vault_id, identifier_type="vault_id")


async def ensure_claim_capacity(db_session: AsyncSession, vault_id: UUID, slots: int) -> None:
    """Refuse a multi-reward claim before any part of it is staged, so one refusal sizes the whole claim."""
    if slots <= 0:
        return
    storage_obj = await _storage_for(db_session, vault_id)
    available = await get_available_space(db_session, storage_obj.id)
    if available < slots:
        raise ResourceConflictException(storage_full_message(slots, available))


async def _ensure_storage(db_session: AsyncSession, vault_id: UUID, quantity: int):
    storage_obj = await _storage_for(db_session, vault_id)
    available = await get_available_space(db_session, storage_obj.id)
    if available < quantity:
        raise ResourceConflictException(storage_full_message(quantity, available))
    return storage_obj


async def _pick_legendary_template_id(db_session: AsyncSession, vault_id: UUID) -> str | None:
    """Pick an unused legendary template id; None when the vault exhausted them."""
    from app.crud.dweller import dweller as dweller_crud
    from app.utils.static_data import game_data_store

    active_names = await dweller_crud.lock_vault_for_template(db_session, vault_id)
    template = game_data_store.pick_template(RarityEnum.LEGENDARY.value, exclude_names=active_names or None)
    return template.template_id if template is not None else None


def _fallback_legendary_identity() -> dict[str, Any]:
    """Canonical name/rarity for the exhausted-pool fallback.

    Omits template_id on purpose: grant_dweller then rolls procedural stats
    while keeping a canonical legendary name and rarity.
    """
    from app.utils.static_data import game_data_store

    template = game_data_store.pick_template(RarityEnum.LEGENDARY.value)
    if template is None:
        return {}
    return {
        "first_name": template.first_name,
        "last_name": template.last_name,
        "rarity": template.rarity,
        "content_provenance": ContentProvenanceEnum.CURATED,
    }


async def _grant_as_dweller(
    db_session: AsyncSession, vault_id: UUID, item_name: str, rarity: str, quantity: int
) -> dict[str, Any]:
    first_name, _, last_name = item_name.strip().partition(" ")
    dweller_template = {
        "rarity": rarity,
        "level": 1,
        "first_name": first_name or "Legendary",
        "last_name": last_name or None,
        "content_provenance": ContentProvenanceEnum.CURATED,
    }
    legendary = item_name.strip().lower() == "legendary dweller"
    dweller_ids: list[str] = []
    last_name: str | None = None
    for _ in range(quantity):
        if legendary and (template_id := await _pick_legendary_template_id(db_session, vault_id)):
            result = await grant_dweller(db_session, vault_id, {"template_id": template_id})
        else:
            payload = dweller_template
            if legendary:
                payload = {**dweller_template, **_fallback_legendary_identity()}
            result = await grant_dweller(db_session, vault_id, payload)
        dweller_ids.append(result["dweller_id"])
        last_name = result["name"]
    logger.info(f"Granted {quantity} dweller(s) '{item_name}' ({rarity}) to vault {vault_id}")
    return {
        "reward_type": RewardType.ITEM,
        "item_type": "dweller",
        "name": last_name or item_name,
        "amount": quantity,
        "dweller_ids": dweller_ids,
        "dweller_id": dweller_ids[0] if dweller_ids else None,
    }


def _build_weapon(name: str, rarity: str, data: dict[str, Any], storage_id: UUID):
    """Prefer the catalog weapon so stats and metadata are canonical."""
    from app.services import catalog_service as data_loader
    from app.utils.item_factory import build_catalog_item

    catalog_weapon = build_catalog_item(
        "weapon", name, rarity, storage_id, weapons_data=data_loader.load_weapons(), outfits_data=[]
    )
    if catalog_weapon is not None:
        return catalog_weapon
    logger.warning(f"Reward weapon '{name}' is not in the catalog; building a default row")
    return build_weapon(data | {"name": name}, rarity, storage_id)


def _build_outfit(name: str, rarity: str, data: dict[str, Any], storage_id: UUID):
    """Prefer the catalog outfit so SPECIAL bonuses and metadata are kept."""
    from app.services import catalog_service as data_loader
    from app.utils.item_factory import build_catalog_item

    catalog_outfit = build_catalog_item(
        "outfit", name, rarity, storage_id, weapons_data=[], outfits_data=data_loader.load_outfits()
    )
    if catalog_outfit is not None:
        return catalog_outfit
    logger.warning(f"Reward outfit '{name}' is not in the catalog; building a default row")
    return build_outfit(data | {"name": name}, rarity, storage_id)


_JUNK_PLACEHOLDER_RE = re.compile(r"^(?:common|uncommon|rare|legendary)\s+junk$", re.IGNORECASE)

#: Canonical rarity per consumable name. Consumables have no catalog row, so this map is
#: their identity: a quest authoring a different rarity must not split the item into a
#: second storage stack (Quantum was authored common 15 times and rare 9).
CONSUMABLE_RARITIES: dict[str, str] = {
    "nuka-cola quantum": RarityEnum.RARE.value,
}


def _resolve_junk(name: str, rarity: str, data: dict[str, Any]) -> tuple[str, str, dict[str, Any]]:
    """Junk rewards settle from the junk catalog; a '<Rarity> junk' placeholder resolves
    to that rarity's valuables entry; resolved entries carry the catalog rarity, while
    authored junk_type, value or art overrides win.
    """
    from app.services.catalog_service import load_junk_items

    entries = load_junk_items()
    entry = next((e for e in entries if str(e["name"]).lower() == name.lower()), None)
    if (
        entry is None
        and data.get("junk_type") is None
        and data.get("value") is None
        and _JUNK_PLACEHOLDER_RE.fullmatch(name)
    ):
        entry = next(
            (
                e
                for e in entries
                if str(e.get("junk_type", "")).lower() == "valuables"
                and str(e.get("rarity", "")).lower() == rarity.lower()
            ),
            None,
        )
    if entry is not None:
        resolved = dict(entry)
        resolved.update(
            {key: data[key] for key in ("junk_type", "value", "description", "image_url") if data.get(key) is not None}
        )
        return str(entry["name"]), str(entry.get("rarity", rarity)), resolved
    return name, rarity, data


def _build_junk(name: str, rarity: str, data: dict[str, Any], storage_id: UUID):
    from app.core.enums import JunkTypeEnum
    from app.utils.item_factory import build_junk
    from app.utils.junk_assets import get_junk_image_url

    name, rarity, data = _resolve_junk(name, rarity, data)
    junk_type = data.get("junk_type", JunkTypeEnum.VALUABLES)
    if isinstance(junk_type, str):
        junk_type = JunkTypeEnum(junk_type)
    return build_junk(
        name,
        rarity,
        storage_id,
        value=data.get("value"),
        description=data.get("description", name),
        junk_type=junk_type,
        image_url=data.get("image_url") or get_junk_image_url(name),
    )


def _build_pet(name: str, rarity: str, data: dict[str, Any], storage_id: UUID):
    """Build a Pet; bonuses resolve by name at read time, so only identity/art are persisted."""
    from app.utils.item_factory import build_pet

    return build_pet(data | {"name": name}, rarity, storage_id)


async def grant_item(
    db_session: AsyncSession, vault_id: UUID, item_data: dict[str, Any], *, emit_event: bool = True
) -> dict[str, Any]:
    from app.schemas.quest import infer_item_type

    quantity = _parse_quantity(item_data)
    item_name = item_data.get("item_name", item_data.get("name", "Unknown Item"))
    item_rarity = item_data.get("rarity", "common")
    item_type = infer_item_type(str(item_name), item_data)

    # One lunchbox type: a sealed box is always legendary. Authored rewards disagree
    # (quest item_data says common or legendary), which split the same box into two
    # storage stacks; the container's contents still roll their own rarity on open.
    if item_type == "lunchbox":
        item_rarity = RarityEnum.LEGENDARY.value
    # Consumables have no catalog row, so authored rarity decides which storage stack an
    # item joins. Quantum was authored as both common and rare across quests, splitting
    # one cola into two stacks; the map is the identity, authoring is not.
    elif item_type == "consumable":
        item_rarity = CONSUMABLE_RARITIES.get(str(item_name).casefold(), RarityEnum.COMMON.value)

    if item_type == "dweller":
        return await _grant_as_dweller(db_session, vault_id, str(item_name), str(item_rarity), quantity)

    # Medication rides the dweller-stock path so it stays usable for treatment; generic Item rows would be inert
    # (treatment spends carried stock).
    if _medication_kind(str(item_name)) == "stimpak":
        return await grant_stimpak(db_session, vault_id, quantity, emit_event=emit_event)
    if _medication_kind(str(item_name)) == "radaway":
        return await grant_radaway(db_session, vault_id, quantity, emit_event=emit_event)

    if item_type not in {"weapon", "outfit", "junk", "consumable", "lunchbox", "pet", "pet_carrier"}:
        raise ValueError(f"Unsupported item_type: {item_type}")
    # Space-free by design (app.utils.storage_policy): bottles live in storage but occupy no slot, so a full vault
    # must not reject them.
    space_required = 0 if is_nuka_cola_consumable(item_type, item_name) else quantity
    storage_obj = await _ensure_storage(db_session, vault_id, space_required)
    created_ids: list[str] = []
    for _ in range(quantity):
        match item_type:
            case "weapon":
                item = _build_weapon(str(item_name), str(item_rarity), item_data, storage_obj.id)
            case "outfit":
                item = _build_outfit(str(item_name), str(item_rarity), item_data, storage_obj.id)
            case "junk":
                item = _build_junk(str(item_name), str(item_rarity), item_data, storage_obj.id)
            case "pet":
                item = _build_pet(str(item_name), str(item_rarity), item_data, storage_obj.id)
            case _:
                item = build_item(
                    str(item_name),
                    item_type,
                    str(item_rarity),
                    storage_obj.id,
                    value=item_data.get("value"),
                    image_url=item_data.get("image_url"),
                )
        db_session.add(item)
        await db_session.flush()
        await db_session.refresh(item)
        created_ids.append(str(item.id))

    await persist_reward_change(db_session)

    if emit_event and not reward_delivery_is_deferred(db_session):
        await event_bus.emit(GameEvent.ITEM_COLLECTED, vault_id, {"item_type": item_type, "amount": quantity})
    logger.info(f"Granted {quantity}x {item_type} '{item_name}' ({item_rarity}) to vault {vault_id}")
    return {
        "reward_type": RewardType.ITEM,
        "item_type": item_type,
        "name": item_name,
        "amount": quantity,
        "item_id": created_ids[0] if len(created_ids) == 1 else None,
        "item_ids": created_ids,
    }


async def grant_dweller(db_session: AsyncSession, vault_id: UUID, dweller_template: dict[str, Any]) -> dict[str, Any]:
    from app.crud.vault import vault as vault_crud
    from app.schemas.dweller import STATS_RANGE_BY_RARITY
    from app.utils.static_data import game_data_store

    vault, population = await vault_crud.lock_population_for_update(db_session, vault_id)
    if vault_crud.population_limit_reached(vault.population_max, population):
        raise ResourceConflictException(f"Vault population capacity reached ({population}/{vault.population_max})")

    if template_id := dweller_template.get("template_id"):
        template = game_data_store.get_dweller(template_id)
        if template is None:
            raise ResourceNotFoundException(DwellerTemplate, identifier=template_id)
        from app.services.dweller_service import dweller_service

        try:
            new_dweller = await dweller_service.create_dweller_from_template(
                db_session,
                vault_id,
                template_id,
                overrides=dweller_template,
            )
        except ResourceConflictException:
            fallback = await dweller_service.create_random_dweller(
                db_session, vault_id=vault_id, rarity=RarityEnum.COMMON, register_bio_places=True
            )
            logger.info(
                f"Template {template_id} already active in vault {vault_id}, granted fallback common {fallback.id}"
            )
            return {
                "reward_type": RewardType.DWELLER,
                "dweller_id": str(fallback.id),
                "name": f"{fallback.first_name} {fallback.last_name or ''}".strip(),
            }
        logger.info(f"Granted dweller '{new_dweller.first_name}' ({new_dweller.rarity}) to vault {vault_id}")
        return {
            "reward_type": RewardType.DWELLER,
            "dweller_id": str(new_dweller.id),
            "name": f"{new_dweller.first_name} {new_dweller.last_name or ''}".strip(),
        }

    first_name = dweller_template.get("first_name", dweller_template.get("name", "Unknown"))
    last_name = dweller_template.get("last_name")
    rarity = dweller_template.get("rarity", "common")
    gender = dweller_template.get("gender", "male")

    rarity_enum = RarityEnum(rarity)
    if rarity_enum in (RarityEnum.RARE, RarityEnum.LEGENDARY):
        supplied_level = dweller_template.get("level")
        if supplied_level is None:
            low, high = rarity_level_bounds(rarity_enum)
            level = random.randint(low, high)
        else:
            level = clamp_level_for_rarity(rarity_enum, supplied_level)
        max_health, experience = level_progress(level)
        health = min(int(dweller_template.get("health") or max_health), max_health)
    else:
        level = dweller_template.get("level", 1)
        experience = dweller_template.get("experience", 0)
        max_health = dweller_template.get("max_health", 50)
        health = dweller_template.get("health", 50)

    stat_range = STATS_RANGE_BY_RARITY.get(rarity_enum, (1, 3))

    def roll_stat(stat: str) -> int:
        """One independent draw per SPECIAL.

        A single draw reused for all seven values produced flat clones — every
        reward dweller arrived as all 1s, all 2s or all 3s — so an unnamed
        reward had no shape at all. Curated templates still win when they carry
        a value: the roll only fills what the template leaves empty.
        """
        supplied = dweller_template.get(stat)
        return int(supplied) if supplied is not None else random.randint(stat_range[0], stat_range[1])

    provenance = ContentProvenanceEnum(
        dweller_template.get("content_provenance") or ContentProvenanceEnum.PLAYER_EDITED
    )

    new_dweller = Dweller(
        first_name=first_name,
        last_name=last_name,
        gender=gender,
        rarity=rarity_enum,
        level=level,
        experience=experience,
        max_health=max_health,
        health=health,
        happiness=dweller_template.get("happiness", 50),
        strength=roll_stat("strength"),
        perception=roll_stat("perception"),
        endurance=roll_stat("endurance"),
        charisma=roll_stat("charisma"),
        intelligence=roll_stat("intelligence"),
        agility=roll_stat("agility"),
        luck=roll_stat("luck"),
        bio=dweller_template.get("bio"),
        visual_attributes=dweller_template.get("visual_attributes"),
        vault_id=vault_id,
        content_provenance=provenance,
    )
    await persist_reward_change(db_session, new_dweller, refresh=True)
    await user_service.record_vault_statistic(
        db_session, vault_id, "total_dwellers_created", commit=not reward_delivery_is_deferred(db_session)
    )

    logger.info(f"Granted dweller '{first_name}' ({rarity}) to vault {vault_id}")
    return {
        "reward_type": RewardType.DWELLER,
        "dweller_id": str(new_dweller.id),
        "name": f"{first_name} {last_name or ''}".strip(),
    }
