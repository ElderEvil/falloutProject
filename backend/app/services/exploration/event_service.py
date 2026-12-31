"""Event application for active explorations."""

import asyncio
import logging
import random
from typing import Any
from uuid import UUID

from sqlalchemy import orm
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import RarityEnum
from app.core.game_config import game_config
from app.core.websocket_manager import manager as connection_manager
from app.crud import dweller as dweller_crud
from app.models.dweller import Dweller
from app.models.exploration import Exploration
from app.models.outfit import Outfit
from app.models.weapon import Weapon
from app.models.world_location import WorldLocation
from app.options.races import can_use_radaway
from app.schemas.exploration_event import (
    CombatEventSchema,
    DangerEventSchema,
    ExplorationEventType,
    LootEventSchema,
    OutfitSchema,
    RestEventSchema,
    WeaponSchema,
)
from app.services import catalog_service as data_loader
from app.services.exploration.event_generator import describe_discovery, event_generator
from app.services.notification_service import notification_service
from app.utils.combat import expedition_combat_profile, weapon_average_damage
from app.utils.item_factory import build_catalog_item
from app.utils.radiation import (
    apply_health_gain,
    apply_radiation_gain,
    radiation_removal_amount,
    stimpack_heal_amount,
)
from app.utils.time import utcnow

logger = logging.getLogger(__name__)

# Equip bell entries are parked during the event transaction and sent after its commit: sending mid-event would commit
# the loot/equip work prematurely.
_PENDING_EQUIP_NOTIFICATIONS = "pending_exploration_equip_notifications"


async def _meet_fallen(
    db_session: AsyncSession, exploration: Exploration, event: CombatEventSchema
) -> CombatEventSchema:
    """Sometimes the rolled enemy is another player's fallen dweller (issue 1906); the fight is unchanged.

    Only a name tag shows: never the source vault, its owner or how the dweller died.
    """
    if random.random() >= game_config.exploration.fallen_encounter_chance:
        return event
    fallen = await dweller_crud.claim_fallen(db_session, explorer_vault_id=exploration.vault_id, now=utcnow())
    if fallen is None:
        return event
    tag = f"{fallen.first_name} {fallen.last_name[:1]}." if fallen.last_name else fallen.first_name
    ending = "Laid them to rest" if event.victory else "Barely got away"
    description = (
        f"A feral ghoul in a tattered vault jumpsuit lurched out. Its name tag read '{tag}'. "
        f"{ending}. Took {event.health_loss} damage."
    )
    return event.model_copy(update={"enemy": f"Feral {tag}", "description": description})


async def _register_event_discovery(
    db_session: AsyncSession, exploration: Exploration, location_name: str | None
) -> WorldLocation | None:
    """Resolve an event's place using spatial or legacy registration, best-effort."""
    if not location_name:
        return None

    try:
        from app.services.map import discovery

        if exploration.heading_degrees is None:
            return await discovery.register_discovery(
                db_session, exploration.vault_id, exploration.id, exploration.dweller_id, location_name
            )
        if exploration.pos_x is None or exploration.pos_y is None:
            return None
        return await discovery.register_spatial_discovery(
            db_session,
            exploration.vault_id,
            exploration.id,
            exploration.dweller_id,
            location_name,
            (exploration.pos_x, exploration.pos_y),
            exploration.world_version,
        )
    except Exception:
        logger.exception(
            "Failed to register discovery: vault=%s exploration=%s location=%r",
            exploration.vault_id,
            exploration.id,
            location_name,
        )
        return None


async def apply_exploration_damage(
    db_session: AsyncSession,
    exploration: Exploration,
    damage: int,
    *,
    dweller_id: UUID | None = None,
    lethal: bool = True,
    delete_held: bool = True,
) -> None:
    """Apply damage to the explorer, marking death when health hits zero.

    Party-dispatch overrides: a non-anchor member can take the hit; lethal=False clamps below-tier damage at 1;
    delete_held=False keeps the shared haul so one death doesn't wipe what survivors carry.
    """
    target_id = dweller_id if dweller_id is not None else exploration.dweller_id

    async def _get_living_dweller() -> Dweller | None:
        dweller_obj = await dweller_crud.get(db_session, target_id)
        return None if dweller_obj.is_dead else dweller_obj

    if (dweller_obj := await _get_living_dweller()) is None:
        return

    new_health = dweller_obj.health - damage

    if new_health <= 0 and not lethal:
        dweller_obj.health = 1
        db_session.add(dweller_obj)
        await db_session.flush()
        return

    if new_health <= 0:
        # Delete held mid-run upgrades BEFORE mark_as_dead so death and cleanup land in the caller's transaction; the
        # equipped upgrade stays on the corpse. The death notification is parked until the caller commits.
        from app.core.enums import DeathCauseEnum
        from app.crud import outfit as outfit_crud
        from app.crud import weapon as weapon_crud
        from app.services.family.death_service import death_service

        if delete_held:
            await weapon_crud.delete_held_for_exploration(db_session, exploration.id)
            await outfit_crud.delete_held_for_exploration(db_session, exploration.id)
        await death_service.mark_as_dead(db_session, dweller_obj, DeathCauseEnum.EXPLORATION, commit=False)
    else:
        # Just apply damage (cap at 1 to give player chance to recall)
        dweller_obj.health = max(1, new_health)
        db_session.add(dweller_obj)
        # Flush so follow-up healing sees updated health
        await db_session.flush()


async def apply_exploration_radiation(db_session: AsyncSession, exploration: Exploration, rads: int) -> None:
    """Apply radiation to a living explorer for timed events and site traps."""
    if rads <= 0:
        return
    dweller_obj = await dweller_crud.get(db_session, exploration.dweller_id)
    if dweller_obj.is_dead:
        return
    apply_radiation_gain(dweller_obj, rads)
    db_session.add(dweller_obj)
    await db_session.flush()


def apply_loot_find(
    exploration: Exploration,
    *,
    item_name: str,
    rarity: str,
    item_type: str,
    caps: int,
) -> bool:
    """Record one loot find: stash the item, add caps, count medical supplies.

    A full pack refuses the find whole and logs it; the game tick owns sending the dweller home.
    """
    added = exploration.add_loot(
        item_name=item_name,
        quantity=1,
        rarity=rarity,
        item_type=item_type,
    )

    # Update stats
    exploration.total_caps_found += caps

    if not added:
        exploration.add_event(
            event_type=ExplorationEventType.PACK_FULL,
            description=f"Pack full — the {item_name} stays behind.",
        )
        return False

    # Counter only: the find is already logged by the single loot entry above
    if item_type == "stimpak":
        exploration.stimpaks += 1
    elif item_type == "radaway":
        exploration.radaways += 1
    return True


async def auto_use_supplies(db_session: AsyncSession, exploration: Exploration) -> list[dict]:
    """Auto-use a RadAway then a Stimpak when the explorer needs them; returns the item_use records.

    RadAway fires first once radiation cuts the ceiling by radaway_auto_use_threshold_pct of max health, raising
    it so the Stimpak can heal into it; the Stimpak gate uses FULL max health so radiation never hides a wound.
    """
    dweller_obj = await dweller_crud.get(db_session, exploration.dweller_id)
    if dweller_obj.is_dead:
        return []
    records: list[dict] = []
    max_health = dweller_obj.max_health

    radaway_floor = max_health * game_config.health.radaway_auto_use_threshold_pct
    if (
        exploration.radaways > 0
        and dweller_obj.radiation > 0
        and can_use_radaway(dweller_obj)
        and dweller_obj.radiation >= radaway_floor
    ):
        reduction = radiation_removal_amount(dweller_obj.radiation, max_health)
        dweller_obj.radiation -= reduction
        exploration.radaways -= 1
        records.append(
            exploration.add_event(
                event_type=ExplorationEventType.ITEM_USE,
                description=f"Dweller used a RadAway. Removed {reduction} radiation. {exploration.radaways} left.",
                radiation_removed=reduction,
            )
        )
        db_session.add(dweller_obj)
        db_session.add(exploration)

    if exploration.stimpaks > 0 and dweller_obj.health < min(max_health * 0.5, dweller_obj.effective_max_health):
        old_health = dweller_obj.health
        actual_healing = apply_health_gain(dweller_obj, stimpack_heal_amount(max_health)) - old_health
        if actual_healing > 0:
            exploration.stimpaks -= 1
            records.append(
                exploration.add_event(
                    event_type=ExplorationEventType.ITEM_USE,
                    description=f"Dweller used a Stimpak. Healed {actual_healing} HP. {exploration.stimpaks} left.",
                    health_restored=actual_healing,
                )
            )
            db_session.add(dweller_obj)
            db_session.add(exploration)
    return records


class EventService:
    """Applies generated wasteland events to explorations and dwellers."""

    async def process_event(self, db_session: AsyncSession, exploration: Exploration) -> Exploration:
        """Generate and process an event for an active exploration."""
        db_session.info.pop(_PENDING_EQUIP_NOTIFICATIONS, None)
        # Drop death notifications parked by a failed earlier operation on this session; the current operation's are
        # delivered after its commit.
        db_session.info.pop("deferred_notification_deliveries", None)
        dweller_with_equipment = await dweller_crud.get_with_equipment(db_session, exploration.dweller_id)
        profile = None
        if dweller_with_equipment is not None and not dweller_with_equipment.is_dead:
            profile = expedition_combat_profile(dweller_with_equipment)
        event = await asyncio.to_thread(event_generator.generate_event, exploration, profile)

        if not event:
            return exploration
        if isinstance(event, CombatEventSchema):
            event = await _meet_fallen(db_session, exploration, event)

        # Resolve the discovery's world-map location before persisting so the event carries location_id+coordinates.
        # Spatial runs claim an existing place within the fog's site radius in place, else snap a new place near the
        # current position; legacy runs keep name-derived registry placement.
        location_name = getattr(event, "location_name", None)
        location = await _register_event_discovery(db_session, exploration, location_name)
        location_id = location.id if location else None
        coord_x = location.coord_x if location else None
        coord_y = location.coord_y if location else None
        if location is not None:
            # The journal, map, and bio all describe the resolved place — never the generated name when it pointed
            # somewhere else.
            location_name = location.name
            description = describe_discovery(location.name)
        else:
            description = event.description

        # Convert loot schema to dict for JSON storage
        loot_dict = None
        loot_event = event if isinstance(event, LootEventSchema) else None
        if loot_event is not None and loot_event.loot:
            loot_dict = loot_event.loot.model_dump()

        event_record = exploration.add_event(
            event_type=event.type,
            description=description,
            loot=loot_dict,
            location_name=location_name,
            location_id=location_id,
            coord_x=coord_x,
            coord_y=coord_y,
            health_loss=getattr(event, "health_loss", None),
            health_restored=getattr(event, "health_restored", None),
            radiation_gain=getattr(event, "radiation_gain", None),
        )
        if isinstance(event, CombatEventSchema):
            event_record["victory"] = event.victory
        db_session.add(exploration)
        event_records = [event_record]

        # Handle event-specific logic
        if loot_event is not None and loot_event.loot:
            event_records.extend(await self._handle_loot_event(db_session, exploration, event))

        if isinstance(event, (CombatEventSchema, DangerEventSchema)) and event.health_loss:
            await self._apply_health_loss(db_session, exploration, event.health_loss)

        if isinstance(event, DangerEventSchema) and event.radiation_gain:
            await self._apply_radiation_gain(db_session, exploration, event.radiation_gain)

        if isinstance(event, RestEventSchema) and event.health_restored:
            actual_healing = await self._apply_health_restoration(db_session, exploration, event.health_restored)
            if actual_healing != event.health_restored:
                # Radiation reduced the heal: the journey log must record what the dweller actually received, not the
                # requested amount.
                event_record["health_restored"] = actual_healing
                event_record["description"] = event_record["description"].replace(
                    str(event.health_restored), str(actual_healing), 1
                )
                orm.attributes.flag_modified(exploration, "events")

        # Trigger auto-heal check (if health low or radiation high)
        event_records.extend(await auto_use_supplies(db_session, exploration))

        # Update distance traveled for all events
        exploration.total_distance += random.randint(1, 3)

        # Track combat encounters
        if event.type == ExplorationEventType.COMBAT:
            exploration.enemies_encountered += 1

        # Commit changes
        db_session.add(exploration)
        await db_session.commit()
        await db_session.refresh(exploration)

        # Death notifications parked by mark_as_dead(commit=False) ride the caller's commit; deliver them now that the
        # death is durable.
        await notification_service.deliver_deferred_notifications(db_session)

        dweller_obj = await dweller_crud.get(db_session, exploration.dweller_id)

        if location_name and location is not None and dweller_obj is not None:
            try:
                from app.services.bio_service import bio_service

                await bio_service.record_visit(db_session, exploration.dweller_id, location_name)
            except Exception:
                logger.exception(
                    "Failed to record bio visit: dweller=%s location=%r",
                    exploration.dweller_id,
                    location_name,
                )

        sse_extra: dict[str, Any] = {}
        if dweller_obj is not None:
            sse_extra = {"health": dweller_obj.health, "radiation": dweller_obj.radiation}

        progress_payload = {
            "progress": exploration.progress_percentage(),
            "stimpaks": exploration.stimpaks,
            "radaways": exploration.radaways,
            "total_caps_found": exploration.total_caps_found,
            "enemies_encountered": exploration.enemies_encountered,
            "total_distance": exploration.total_distance,
        }

        for record in event_records:
            await self.publish_sse(
                exploration,
                event_type=record["type"],
                description=record["description"],
                event=record,
                **progress_payload,
                **sse_extra,
            )

        await self._notify_equips(db_session, exploration)

        return exploration

    async def _handle_loot_event(self, db_session: AsyncSession, exploration: Exploration, event) -> list[dict]:
        """Handle loot found in event; returns follow-up event records (e.g. auto-equip)."""
        loot_data = event.loot
        item = loot_data.item
        item_type = loot_data.item_type
        caps = loot_data.caps

        # Add item to collected loot
        added = apply_loot_find(
            exploration,
            item_name=item.name,
            rarity=item.rarity,
            item_type=item_type,
            caps=caps,
        )
        exploration.total_distance += random.randint(1, 5)

        # A find left behind because the pack was full cannot also be worn. Its refusal is the
        # record add_event just appended, so hand it back: the batch is what gets published live.
        if not added:
            return [exploration.events[-1]] if exploration.events else []

        followups: list[dict] = []
        if item_type in {"weapon", "outfit"}:
            record = await self._handle_auto_equip(db_session, exploration, item, item_type)
            if record is not None:
                followups.append(record)
        return followups

    async def _get_living_dweller(self, db_session: AsyncSession, exploration: Exploration) -> Dweller | None:
        """Fetch the explorer, or None when already dead (damage/healing are no-ops)."""
        dweller_obj = await dweller_crud.get(db_session, exploration.dweller_id)
        return None if dweller_obj.is_dead else dweller_obj

    async def _apply_health_loss(self, db_session: AsyncSession, exploration: Exploration, damage: int) -> None:
        """Apply health loss to dweller.

        If damage would be fatal (health <= 0), the dweller dies from exploration.
        """
        await apply_exploration_damage(db_session, exploration, damage)

    async def _apply_radiation_gain(self, db_session: AsyncSession, exploration: Exploration, rads: int) -> None:
        """Apply radiation gain to dweller."""
        await apply_exploration_radiation(db_session, exploration, rads)

    async def _apply_health_restoration(self, db_session: AsyncSession, exploration: Exploration, healing: int) -> int:
        """Apply health restoration to dweller; return the HP actually restored."""
        dweller_obj = await dweller_crud.get(db_session, exploration.dweller_id)
        old_health = dweller_obj.health
        new_health = apply_health_gain(dweller_obj, healing)
        db_session.add(dweller_obj)
        return new_health - old_health

    async def _handle_auto_equip(
        self,
        db_session: AsyncSession,
        exploration: Exploration,
        item_schema: WeaponSchema | OutfitSchema,
        item_type: str,
    ) -> dict | None:
        """Equip a found weapon/outfit immediately when it beats the equipped one.

        The displaced item is held on the exploration and its loot entry marked equipped so settlement skips it.
        """
        if await self._get_living_dweller(db_session, exploration) is None:
            return None

        from app.crud import outfit as outfit_crud
        from app.crud import weapon as weapon_crud

        item_crud = weapon_crud if item_type == "weapon" else outfit_crud
        current = await item_crud.get_equipped(db_session, exploration.dweller_id)
        current_score = self._item_score(current)

        match item_type:
            case "weapon" if isinstance(item_schema, WeaponSchema):
                new_score = (weapon_average_damage(item_schema),)
            case _:
                new_score = (self._rarity_priority(item_schema.rarity), item_schema.value or 0)

        if new_score <= current_score:
            return None

        weapons_data = await asyncio.to_thread(data_loader.load_weapons)
        outfits_data = await asyncio.to_thread(data_loader.load_outfits)
        new_item = build_catalog_item(
            item_type,
            item_schema.name,
            item_schema.rarity,
            weapons_data=weapons_data,
            outfits_data=outfits_data,
        )
        if new_item is None:
            return None

        db_session.add(new_item)
        await db_session.flush()

        await item_crud.equip(
            db_session=db_session,
            item_id=new_item.id,
            dweller_id=exploration.dweller_id,
            held_exploration_id=exploration.id,
            commit=False,
        )

        for entry in reversed(exploration.loot_collected):
            if entry.get("item_type") == item_type and entry.get("item_name") == item_schema.name:
                entry["equipped"] = True
                entry["equipped_item_id"] = str(new_item.id)
                break
        orm.attributes.flag_modified(exploration, "loot_collected")
        db_session.info.setdefault(_PENDING_EQUIP_NOTIFICATIONS, []).append((item_type, item_schema.name))

        record = exploration.add_event(
            ExplorationEventType.EQUIP,
            f"Equipped a better {item_type}: {item_schema.name}.",
        )
        db_session.add(exploration)
        return record

    async def _notify_equips(self, db_session: AsyncSession, exploration: Exploration) -> None:
        """Best-effort bell entries for gear equipped mid-run (progression visibility)."""
        equipped = db_session.info.pop(_PENDING_EQUIP_NOTIFICATIONS, [])
        if not equipped:
            return

        async def send(user_id: UUID) -> None:
            dweller_obj = await dweller_crud.get(db_session, exploration.dweller_id)
            dweller_name = f"{dweller_obj.first_name} {dweller_obj.last_name or ''}".strip()
            for item_type, item_name in equipped:
                await notification_service.notify_exploration_update(
                    db_session,
                    user_id=user_id,
                    vault_id=exploration.vault_id,
                    dweller_id=exploration.dweller_id,
                    dweller_name=dweller_name,
                    event_description=f"equipped a better {item_type} found in the wasteland: {item_name}",
                    meta_data={
                        "dweller_id": str(exploration.dweller_id),
                        "item_name": item_name,
                        "item_type": item_type,
                    },
                )

        await notification_service.notify_owner(
            db_session,
            exploration.vault_id,
            sender=send,
            context=f"exploration equips vault={exploration.vault_id} exploration={exploration.id}",
        )

    def _item_score(self, item: Weapon | Outfit | None) -> tuple:
        """Comparable strength score so weapon and outfit candidates rank uniformly."""
        match item:
            case Weapon():
                return (weapon_average_damage(item),)
            case Outfit():
                return (self._rarity_priority(item.rarity), item.value or 0)
            case _:
                return ()

    @staticmethod
    def _rarity_priority(rarity: str | RarityEnum) -> int:
        """Map a rarity (string or enum) to its numeric priority; unknown → 0."""
        raw = rarity.value if isinstance(rarity, RarityEnum) else rarity
        return game_config.exploration.get_rarity_priority(raw)

    @staticmethod
    async def publish_sse(
        exploration: Exploration,
        event_type: str,
        **extra: Any,
    ) -> None:
        """Publish an exploration event to SSE. Best-effort."""
        try:
            await connection_manager.publish_sse(
                exploration.vault_id,
                "exploration",
                {
                    "event_id": str(exploration.id),
                    "type": event_type,
                    "vault_id": str(exploration.vault_id),
                    "exploration_id": str(exploration.id),
                    "dweller_id": str(exploration.dweller_id),
                    **extra,
                },
            )
        except Exception:
            logger.exception("Failed to publish SSE for exploration %s", event_type)


# Singleton instance
event_service = EventService()
