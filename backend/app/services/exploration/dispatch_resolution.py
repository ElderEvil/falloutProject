"""Arrival resolution for targeted dispatch runs (issue 772, phases 2-3).

A dispatch run suppresses random events and resolves exactly once on arrival:
the party fights as a unit against the tier threat, a win rolls the place's
single shared haul, deaths trim the haul proportionally, then the return leg
carries it home.
"""

import logging
import random
from datetime import timedelta
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import EncounterBand, ExplorationPurpose, NotificationPriority, NotificationType
from app.core.event_bus import GameEvent, event_bus
from app.core.game_config import game_config
from app.crud import dweller as dweller_crud
from app.crud import world_location as crud_world_location
from app.crud.team import team_crud
from app.crud.vault import vault as vault_crud
from app.models.exploration import Exploration
from app.models.world_location import VaultLocationState, WorldLocation
from app.schemas.exploration_event import LootItemSchema
from app.services.collectible_service import CollectibleAward, collectible_service
from app.services.exploration.caravan_merchants import StockLine, merchant_for, stock_for
from app.services.exploration.coordinator import exploration_coordinator
from app.services.exploration.event_service import apply_exploration_damage, apply_loot_find
from app.services.exploration.locking import lock_exploration_with_vault_claim
from app.services.exploration.loot_calculator import loot_calculator
from app.services.exploration.party_resolution import (
    apply_party_haul_loss,
    distribute_damage,
    resolve_party_combat,
)
from app.services.notification_service import notification_service
from app.utils.collectibles import collectible_for_location, salvage_ready
from app.utils.place_groups import effective_place_group, location_xp_for, trade_entry, trade_terms
from app.utils.place_loot import loot_table
from app.utils.time import utcnow

logger = logging.getLogger(__name__)


async def resolve_dispatch_arrival(db_session: AsyncSession, exploration_id: UUID, *, arrived: bool = False) -> None:
    """Resolve a targeted run's arrival: party fight, loot, clear state, then return leg."""
    exploration = await lock_exploration_with_vault_claim(db_session, exploration_id)
    if exploration is None or not exploration.is_dispatch_run() or not exploration.is_active():
        return
    if exploration.pending_toll is not None:
        return  # Stopped at a tollbooth: neither arrived nor out of time until the player answers.
    if exploration.time_remaining_seconds() > 0 and not arrived:
        return

    target_location_id = exploration.target_location_id
    if target_location_id is None:
        return

    pair = await crud_world_location.get_state_with_location(db_session, exploration.vault_id, target_location_id)
    if pair is None:
        await exploration_coordinator.start_return(db_session, exploration_id, arrived=arrived)
        return
    location, state = pair
    snapshot = exploration.encounter_snapshot
    group = effective_place_group(location.group_key, location.kind)
    if exploration.purpose == ExplorationPurpose.TRADE:
        if group is None:
            await exploration_coordinator.start_return(db_session, exploration_id, arrived=arrived)
            return
        await _resolve_trade(db_session, exploration, location, state, group, arrived)
        return
    # A snapshotted clearance is routed by its departure contract, not by today's feature-gated
    # archetype lookup: toggling emergent_sites mid-run must not strand the saved encounter.
    if snapshot is None:
        if group is None:
            await exploration_coordinator.start_return(db_session, exploration_id, arrived=arrived)
            return
        if not group.get("clearable"):
            await _resolve_salvage(db_session, exploration, location, state, arrived)
            return
    now = utcnow()
    if not state.is_dispatchable(now):
        await exploration_coordinator.start_return(db_session, exploration_id, arrived=arrived)
        return

    # Dispatch always snapshots clear_tier; fall back to the escalation cap for legacy NULL rows.
    tier = (
        exploration.clear_tier
        if exploration.clear_tier is not None
        else min(state.clear_count, game_config.exploration.dispatch.escalation_cap)
    )
    if exploration.team_id is not None:
        members = await team_crud.get_exploration_team_dwellers(db_session, exploration.id)
    else:
        anchor = await dweller_crud.get_with_equipment(db_session, exploration.dweller_id)
        members = [anchor] if anchor is not None and not anchor.is_dead else []
    if not members:
        await exploration_coordinator.start_return(db_session, exploration_id, arrived=arrived)
        return
    party_size = len(members)

    if snapshot is not None:
        band = EncounterBand(snapshot["band"])
        victory = band in (EncounterBand.CLEAN, EncounterBand.COSTLY)
        lethal = snapshot["lethal"]
        damage_by_id = snapshot["damage"]
        shares = [int(damage_by_id[str(member.id)]) for member in members]
        total_damage = sum(shares)
        loot_table_key = snapshot["loot_table"]
        reclear_hours = snapshot["reclear_hours"]
        xp_reward = snapshot["location_xp"]
        band_value = snapshot["band"]
    else:
        if group is None:
            await exploration_coordinator.start_return(db_session, exploration_id, arrived=arrived)
            return
        difficulty = min(5, (group.get("base_difficulty") or 1) + tier)
        victory, total_damage = resolve_party_combat(members, difficulty)
        shares = distribute_damage(total_damage, party_size)
        lethal = tier >= game_config.exploration.dispatch.lethal_tier
        loot_table_key = group.get("loot_table")
        reclear_hours = group.get("reclear_hours")
        xp_reward = location_xp_for(group, tier)
        band_value = None

    caps, loot_rolls = _roll_dispatch_loot(members, exploration, loot_table_key, tier) if victory else (0, [])
    delete_held = party_size == 1
    for member, share in zip(members, shares, strict=True):
        await apply_exploration_damage(
            db_session,
            exploration,
            share,
            dweller_id=member.id,
            lethal=lethal,
            delete_held=delete_held,
        )

    deaths = 0
    survivors: list = []
    for member in members:
        fresh = await dweller_crud.get(db_session, member.id)
        if fresh is None or fresh.is_dead:
            deaths += 1
        else:
            survivors.append(fresh)

    collectible_payload = None
    # Snapshot before this arrival's haul lands: apply_party_haul_loss trims caps and loot in place,
    # so the arrival event has to report the remainder, not the roll.
    caps_before = exploration.total_caps_found
    loot_before = len(exploration.loot_collected)
    if victory:
        exploration.total_caps_found += caps
        for item, item_type in loot_rolls:
            apply_loot_find(
                exploration,
                item_name=item.name,
                rarity=item.rarity,
                item_type=item_type,
                caps=0,
            )
        if deaths:
            apply_party_haul_loss(exploration, party_size, deaths)
        # Aggregate power can clear the victory threshold while the lethal tier
        # still wipes the party, so a wipe means nobody is left to hold the
        # clear: the point stays uncleared and the loot rolls are dropped below.
        if deaths < party_size:
            state.cleared_at = now
            if reclear_hours is not None:
                state.reclear_available_at = now + timedelta(hours=reclear_hours)
            state.clear_count += 1
            db_session.add(state)
            # 0 is a real outcome (a clear with no XP reward); NULL stays reserved for "no clear".
            exploration.location_xp = xp_reward

            vault = await vault_crud.get_or_none(db_session, exploration.vault_id)
            if vault is not None:
                await notification_service.create_and_send(
                    db_session,
                    user_id=vault.user_id,
                    vault_id=vault.id,
                    notification_type=NotificationType.LOCATION_CLEARED,
                    priority=NotificationPriority.NORMAL,
                    title=f"{location.name} cleared",
                    message=f"{location.name} has been cleared. It will be ready to loot again soon.",
                    meta_data={
                        "location_id": str(state.location_id),
                        "location_name": location.name,
                    },
                    commit=False,
                )
            collectible_payload = await collectible_service.award_site_collectible(
                db_session, exploration=exploration, location=location, members=survivors
            )

    if victory and deaths < party_size:
        # The haul the run keeps: what the party carried back after the casualties took their share.
        retained_caps = exploration.total_caps_found - caps_before
        haul = [entry["item_name"] for entry in exploration.loot_collected[loot_before:]]
        band_suffix = f" [{band_value}]" if band_value else ""
        summary = f"Cleared {location.name}{band_suffix}: +{retained_caps} caps"
        if haul:
            summary += f" and {len(haul)} item(s)"
        if deaths:
            lost_caps = caps - retained_caps
            lost_items = len(loot_rolls) - len(haul)
            summary += (
                f"; casualties cost {lost_caps} caps and {lost_items} item(s)"
                if lost_caps or lost_items
                else "; casualties took no haul"
            )
        log_arrival_event(
            exploration,
            location,
            outcome="cleared",
            description=f"{summary}.",
            caps=retained_caps,
            items=haul,
            damage=total_damage,
            band=band_value,
        )
    elif victory:
        log_arrival_event(
            exploration,
            location,
            outcome="wiped",
            description=f"Wiped at {location.name}; the point stays uncleared.",
            damage=total_damage,
            band=band_value,
        )
    else:
        log_arrival_event(
            exploration,
            location,
            outcome="repelled",
            description=f"Repelled at {location.name}; no loot taken.",
            damage=total_damage,
            band=band_value,
        )

    db_session.add(exploration)
    # Flush the loot/clear-state work before the return leg re-locks the run:
    # start_return's vault claim re-reads the exploration with populate_existing,
    # which would otherwise discard the staged haul.
    await db_session.flush()
    await exploration_coordinator.start_return(db_session, exploration_id, arrived=arrived)
    # start_return commits (persisting the LOCATION_CLEARED row and any parked
    # death notice); drain the deferred queue so they also go out live, then publish
    # the collectible event only after that commit.
    await notification_service.deliver_deferred_notifications(db_session)
    if collectible_payload is not None:
        await event_bus.emit(
            GameEvent.COLLECTIBLE_FOUND, exploration.vault_id, _collectible_payload(collectible_payload)
        )


def _roll_dispatch_loot(
    members: list, exploration: Exploration, loot_table_key: str | None, tier: int
) -> tuple[int, list[tuple[LootItemSchema, str]]]:
    """Roll the whole haul before combat writes stage, so a bad entry cannot leave a half-resolution."""
    table = loot_table(loot_table_key)
    if table is None:
        return 0, []
    caps = random.randint(table["caps"]["min"], table["caps"]["max"])
    caps = int(caps * (1 + game_config.exploration.dispatch.reward_per_tier * tier)) * len(members)
    best_luck = max([member.luck for member in members] + [exploration.dweller_luck])
    rolls = [
        (
            loot_calculator.roll_item(
                best_luck,
                entry["type"],
                entry["rarity"],
                junk_types=entry.get("junk_types"),
                weapon_types=entry.get("weapon_types"),
            ),
            entry["type"],
        )
        for entry in table["items"]
    ]
    return caps, rolls


def log_arrival_event(
    exploration: Exploration,
    location: WorldLocation,
    *,
    outcome: str,
    description: str,
    caps: int = 0,
    items: list[str] | None = None,
    damage: int = 0,
    band: str | None = None,
) -> None:
    """Record one dispatch arrival in the journey log.

    Arrival loot goes straight through ``apply_loot_find``, which only logs *refused* finds, so a
    successful dispatch used to finish with an empty event list — the report then read "0 events"
    over a run that cleared a location. One event per arrival fixes the narrative.
    """
    exploration.add_event(
        event_type="dispatch",
        description=description,
        loot={"outcome": outcome, "caps": caps, "items": items or [], "band": band},
        location_name=location.name,
        location_id=location.id,
        coord_x=location.coord_x,
        coord_y=location.coord_y,
        health_loss=damage or None,
    )


def _collectible_payload(award: CollectibleAward) -> dict:
    """Transport shape for the collectible event; the service keeps the domain object."""
    return {
        "collectible_key": award.collectible_key,
        "name": award.name,
        "stat": award.stat,
        "amount": award.amount,
        "dweller_id": str(award.dweller_id),
        "location_name": award.location_name,
    }


def _cart_summary(stock: list[StockLine]) -> str:
    """One line for the journey log: what the cart carried, in the form the player reads."""
    return ", ".join(f"{line.quantity} x {line.item_name}" for line in stock)


async def _resolve_trade(
    db_session: AsyncSession,
    exploration: Exploration,
    location: WorldLocation,
    state: VaultLocationState,
    group: dict,
    arrived: bool,
) -> None:
    """Settle a shopping trip: a guaranteed shipment from whoever is visiting, no combat, no XP.

    One cart per run, not per dweller — scaling with the party would let two dwellers out-haul a
    two-dweller clear, which is the rule this feature exists to respect. The merchant and the cart both
    come from the visit window (``shopping_available_at``) the map already showed, so the offer is the
    delivery; that stamp is read before it is advanced below. The cooldown starts on arrival because the
    run holds the destination until it is home. Recalled or blocked trips never reach this branch: no
    shipment, no cooldown, fee forfeited.
    """
    entry = trade_entry(location.name)
    now = utcnow()
    if entry is None or (state.shopping_available_at is not None and now < state.shopping_available_at):
        await exploration_coordinator.start_return(db_session, exploration.id, arrived=arrived)
        return
    if exploration.team_id is not None:
        members = list(await team_crud.get_exploration_team_dwellers(db_session, exploration.id))
    else:
        anchor = await dweller_crud.get_with_equipment(db_session, exploration.dweller_id)
        members = [anchor] if anchor is not None and not anchor.is_dead else []
    stock = stock_for(location.name, state.shopping_available_at, entry)
    if not members:
        await exploration_coordinator.start_return(db_session, exploration.id, arrived=arrived)
        return

    merchant = merchant_for(location.name, state.shopping_available_at)
    for line in stock:
        for _ in range(line.quantity):
            apply_loot_find(exploration, item_name=line.item_name, rarity=line.rarity, item_type=line.item_type, caps=0)
    log_arrival_event(
        exploration,
        location,
        outcome="trade",
        description=f"Traded with {merchant.name} at {location.name}: {_cart_summary(stock)}.",
        items=[line.item_name for line in stock for _ in range(line.quantity)],
    )
    state.shopping_available_at = now + timedelta(hours=trade_terms(group)[1])
    db_session.add(state)
    db_session.add(exploration)
    # Flush before the return leg re-locks the run, exactly as the clearing branch does.
    await db_session.flush()
    await exploration_coordinator.start_return(db_session, exploration.id, arrived=arrived)


async def _resolve_salvage(
    db_session: AsyncSession,
    exploration: Exploration,
    location: WorldLocation,
    state: VaultLocationState,
    arrived: bool,
) -> None:
    """Resolve a one-dweller salvage at an inert site: the collectible, a small find, a spent site.

    Runs under the vault lock acquired by the caller; the claim, the finder's boon and the site
    marker are staged and ``start_return`` remains the transaction owner. No combat: salvaging never
    damages the dweller. Every salvage collectible is a one-time find, so the place is stamped
    ``searched_at`` and closes — a magazine included, its effect being a permanent boon rather than
    a repeatable read.
    """
    now = utcnow()
    entry = collectible_for_location(location.name, action="salvage")
    if not game_config.features.collectibles or entry is None or not salvage_ready(searched_at=state.searched_at):
        await exploration_coordinator.start_return(db_session, exploration.id, arrived=arrived)
        return
    if exploration.team_id is not None:
        members = list(await team_crud.get_exploration_team_dwellers(db_session, exploration.id))
    else:
        anchor = await dweller_crud.get_with_equipment(db_session, exploration.dweller_id)
        members = [anchor] if anchor is not None else []
    if len(members) != 1 or members[0].is_dead:
        await exploration_coordinator.start_return(db_session, exploration.id, arrived=arrived)
        return

    state.searched_at = now
    db_session.add(state)
    payload = await collectible_service.award_site_collectible(
        db_session, exploration=exploration, location=location, members=members, action="salvage"
    )
    find = random.randint(5, 20)
    if payload is not None:
        exploration.total_caps_found += find
    log_arrival_event(
        exploration,
        location,
        outcome="salvage",
        description=(f"Salvaged {location.name}: {payload.name if payload else 'nothing recoverable'}."),
        caps=find if payload is not None else 0,
    )
    db_session.add(exploration)
    await db_session.flush()
    await exploration_coordinator.start_return(db_session, exploration.id, arrived=arrived)
    await notification_service.deliver_deferred_notifications(db_session)
    if payload is not None:
        await event_bus.emit(GameEvent.COLLECTIBLE_FOUND, exploration.vault_id, _collectible_payload(payload))
