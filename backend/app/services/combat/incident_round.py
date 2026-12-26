"""Incident round engine: defender-less outcomes, damage, victory, and XP."""

import logging
import random
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app.core import db_locks
from app.core.enums import HazardTeam, IncidentObjective, IncidentStatus, IncidentType
from app.core.event_bus import GameEvent, event_bus
from app.core.game_config import game_config
from app.crud.dweller import dweller as crud_dweller
from app.crud.incident import incident_crud
from app.crud.incident_participant import incident_participant_crud
from app.crud.user_profile import profile_crud
from app.crud.vault import vault as vault_crud
from app.models.dweller import Dweller
from app.models.incident import Incident, effects_for_incident_type, get_incident_definition, hazard_team_for
from app.options.races import RaceEnum, race_of
from app.schemas.combat import CombatAction, CombatImpact
from app.schemas.incident import IncidentRoundResult
from app.services.combat import incident_math, incident_publishing
from app.services.combat.incident_spawning import push_incident, spread_incident
from app.services.combat.weapon_skill import attack_effect, combat_body
from app.services.hazard_team_service import TEAM_HAZARD_RESIST, TEAM_RESPONSE_BONUS
from app.services.notification_service import notification_service
from app.utils.combat import combat_power
from app.utils.damage_reductions import damage_reductions
from app.utils.radiation import apply_radiation_gain
from app.utils.reward_delivery import defer_reward_delivery
from app.utils.state_exposure import expose_to_dose
from app.utils.time import utcnow

logger = logging.getLogger(__name__)

# Journal actor names: one attacker line and one target line per hit, mirroring the Arena's "X hits Y for N" phrasing.
THREAT_ACTOR: dict[IncidentType, str] = {
    IncidentType.FIRE: "Fire",
    IncidentType.RADROACH_INFESTATION: "Radroach",
    IncidentType.MOLE_RAT_ATTACK: "Mole rat",
    IncidentType.RADSCORPION_ATTACK: "Radscorpion",
    IncidentType.FERAL_GHOUL_ATTACK: "Feral ghoul",
    IncidentType.RAIDER_ATTACK: "Raider",
    IncidentType.SYNTH_RAID: "Synth",
    IncidentType.DEATHCLAW_ATTACK: "Deathclaw",
}

# Threats that carry weapons shoot; the rest claw and bite.
ARMED_THREATS = {IncidentType.RAIDER_ATTACK, IncidentType.SYNTH_RAID}

THREAT_GROUP: dict[IncidentType, str] = {
    IncidentType.FIRE: "the fire",
    IncidentType.RADROACH_INFESTATION: "the radroaches",
    IncidentType.MOLE_RAT_ATTACK: "the mole rats",
    IncidentType.RADSCORPION_ATTACK: "the radscorpions",
    IncidentType.FERAL_GHOUL_ATTACK: "the feral ghouls",
    IncidentType.RAIDER_ATTACK: "the raiders",
    IncidentType.SYNTH_RAID: "the synths",
    IncidentType.DEATHCLAW_ATTACK: "the deathclaw",
}


async def push_on(db_session: AsyncSession, incident: Incident, *, contested: bool) -> bool:
    """Commit and announce a push into the next room; True when that settles this round.

    An unopposed group must never lose or win the vault on a guess: when another change holds the vault, or someone
    reached the room meanwhile, the round waits and the next one decides.
    """
    can_advance = incident.spread_count < game_config.incident.door_push_count
    if contested and (not can_advance or incident.time_since_spread() < game_config.incident.door_push_seconds):
        return False
    if not await db_locks.try_advisory_xact_lock(db_session, f"incident-spawn:{incident.vault_id}"):
        return not contested
    # The row lock settles a helper being sent right now before the group (and that helper) moves.
    await incident_crud.get_for_update(db_session, incident.id)
    if not contested and await crud_dweller.get_healthy_adults_in_room(db_session, incident.room_id):
        await db_session.commit()
        return True
    room = await push_incident(db_session, incident, contested=contested) if can_advance else None
    if room is None:
        return False
    room_name = room.name
    await db_session.commit()
    await incident_publishing.publish_sse(incident, "incident_spreading", room_name=room_name)
    return True


async def no_defender_outcome(db_session: AsyncSession, incident: Incident) -> IncidentRoundResult:
    """An active incident nobody responds to: grace, then spread it, keep waiting, or lose it."""
    grace = game_config.incident.response_grace_seconds
    # Once a group has moved on, the time its new room gets counts from the move.
    if incident.last_spread_time is None and incident.elapsed_time() < grace:
        # Fresh incident: give the player time to respond instead of failing on the first no-defender round. Nothing
        # mutated, nothing to commit.
        return IncidentRoundResult(no_defenders=True)
    # The escalation clock restarts at each spread, so an incident escalates once per duration rather than once per
    # round; a round inside the window changes nothing.
    if incident.time_since_spread() < incident.duration:
        return IncidentRoundResult(no_defenders=True)
    if game_config.incident.pushes_inward(incident.type):
        if await push_on(db_session, incident, contested=False):
            return IncidentRoundResult(no_defenders=True)
    elif incident.spread_count < game_config.incident.max_spread_count and await spread_incident(db_session, incident):
        await db_session.commit()
        await incident_publishing.publish_sse(incident, "incident_spreading")
        return IncidentRoundResult(no_defenders=True)

    # The window closed and the incident could not grow: spread cap reached or no room left to take.
    incident.resolve(success=False)
    incident_publishing.record_event(
        db_session,
        incident,
        "failed",
        f"Failed to {get_incident_definition(incident.type).objective.value} before escalation.",
    )
    db_session.add(incident)
    vault = await vault_crud.get(db_session, incident.vault_id)
    if vault is not None:
        await profile_crud.increment_statistic(db_session, vault.user_id, "total_incidents_lost", commit=False)
    await db_session.commit()
    await incident_publishing.publish_sse(incident, "incident_resolved", success=False)
    await incident_publishing.notify_resolution(db_session, incident, success=False)
    return IncidentRoundResult(no_defenders=True)


async def apply_damage(
    db_session: AsyncSession,
    incident: Incident,
    dwellers: list[Dweller],
    damage_to_dwellers: float,
    active_member_ids: frozenset[UUID] = frozenset(),
    *,
    hits: list[tuple[str, CombatImpact]] | None = None,
) -> tuple[int, int, int]:
    """Distribute incoming damage across responders; deaths stay pending for the round commit.

    Returns (damaged_count, deaths_count, damage_taken): the third value is what the
    responders actually took after their response perk, so callers report the same
    number the health bars moved by — and a fully mitigated round reads as zero.
    """
    from app.core.enums import DeathCauseEnum
    from app.services.family.death_service import death_service

    damaged_count = 0
    deaths_count = 0
    damage_taken = 0
    incoming_damage = max(0, int(damage_to_dwellers))
    split = incident_math.split_damage(incoming_damage, len(dwellers))
    effects = effects_for_incident_type(incident.type)
    for index, dweller in enumerate(dwellers):
        display_name = dweller.display_name if hits is not None else ""
        target_id = str(dweller.id) if hits is not None else ""
        # Death settlement may unequip/expire relationships; retain the body that received the hit.
        body = combat_body(dweller) if hits is not None else "human"
        health_before = dweller.health
        dweller_damage = split[index]
        is_active_member = active_member_ids and getattr(dweller, "id", None) in active_member_ids
        team_share = TEAM_HAZARD_RESIST if is_active_member else 0.0
        reductions = damage_reductions(dweller, effects.damage, team_share=team_share)
        dweller_damage = reductions.apply(dweller_damage)
        damage_taken += dweller_damage
        new_health = max(0, dweller.health - dweller_damage)
        ghoul_heal = 0

        if effects.irradiates and dweller_damage > 1:
            radiation_damage = min(dweller_damage - 1, dweller_damage // 2)
            if race_of(dweller) is RaceEnum.GHOUL:
                # Immunity zeroes the RAD, but the dose still advances the ladder; the glow then heals.
                expose_to_dose(dweller, radiation_damage)
                fraction = game_config.incident.ghoul_glow_heal_fraction
                ghoul_heal = max(1, round(radiation_damage * fraction)) if fraction > 0 else 0
            else:
                apply_radiation_gain(dweller, radiation_damage, team_share=team_share)
            db_session.add(dweller)

        new_health = min(new_health, dweller.effective_max_health)
        # Fold the heal into the round's single health write; a separate write would be overwritten below.
        if ghoul_heal:
            new_health = min(dweller.effective_max_health, new_health + ghoul_heal)

        if new_health != dweller.health:
            # Direct update - SQLAlchemy session tracks the object, no need to refresh
            dweller.health = new_health
            db_session.add(dweller)
            damaged_count += 1

            # Check for death from incident
            if new_health <= 0 and not dweller.is_dead:
                await death_service.mark_as_dead(db_session, dweller, DeathCauseEnum.INCIDENT, commit=False)
                deaths_count += 1
                logger.info(f"Dweller {dweller.first_name} {dweller.last_name} died during incident")

            if hits is not None and dweller_damage > 0:
                hits.append(
                    (
                        display_name,
                        CombatImpact(
                            target_id=target_id,
                            body=body,
                            damage=dweller_damage,
                            health_before=health_before,
                            health_after=new_health,
                        ),
                    )
                )

    return damaged_count, deaths_count, damage_taken


async def resolve_victory(db_session: AsyncSession, incident: Incident, dwellers: list[Dweller]) -> int:
    """Generate loot, hand it to the vault, mark the incident resolved, and award XP."""
    from app.crud import storage as crud_storage
    from app.services.loot_overflow_service import loot_overflow_service
    from app.services.rewards import items
    from app.services.rewards.pet_carrier import PET_CARRIER_ITEM_TYPE, PET_CARRIER_NAME
    from app.services.world_event_service import world_event_service
    from app.utils.exceptions import ResourceConflictException

    week = await world_event_service.active_week(db_session)
    boosted = week is not None and week.win_type == incident.type
    win_caps, win_xp = (week.win_caps, week.win_xp) if week is not None and boosted else (1, 1)
    loot = incident_math.generate_loot(incident.difficulty, incident.type)
    loot["caps"] = round(loot["caps"] * win_caps)
    found_pet = week is not None and random.random() < week.pet_carrier_chance
    if found_pet:
        loot["items"].append({"item_type": PET_CARRIER_ITEM_TYPE, "name": PET_CARRIER_NAME, "rarity": "common"})
    incident.loot = loot
    incident.resolve(success=True)

    # Credit inside this round's transaction so counter and resolution commit together; process_incident
    # only calls this for ACTIVE/SPREADING incidents, which is what makes it credit once.
    await world_event_service.record_contribution(
        db_session, incident.vault_id, 1, kind="incident", incident_type=incident.type
    )
    if found_pet:
        await world_event_service.record_contribution(db_session, incident.vault_id, 1, kind="pet_carrier")

    vault = await vault_crud.get(db_session, incident.vault_id)
    if vault is not None:
        await profile_crud.increment_statistic(db_session, vault.user_id, "total_incidents_won", commit=False)

    caps_earned = incident.loot.get("caps", 0)
    storage = await loot_overflow_service.storage_for(db_session, incident.vault_id)
    available_space = await crud_storage.get_available_space(db_session, storage.id) if storage else 0
    granted, held = loot_overflow_service.grant_or_hold(incident.loot.get("items", []), available_space)

    stored_items: list[dict] = []
    # Deferred: the items ride the round's single commit, and process_incident announces them after it.
    async with defer_reward_delivery(db_session):
        for item in granted:
            try:
                await items.grant_item(db_session, incident.vault_id, item)
            except ResourceConflictException:
                # A full vault must not turn a win into a stuck incident: the fight still resolves and the item
                # waits for a take/sell decision.
                held.append(item)
                continue
            stored_items.append(item)
    incident.loot = {**incident.loot, "items": stored_items}
    incident.unclaimed_loot = held
    if held:
        incident_publishing.record_event(
            db_session,
            incident,
            "overflow",
            f"Storage full — {len(held)} item(s) held for your decision.",
        )

    if incident.spread_count:
        # Everyone who fought the group on its way here shares the win, not just the last room.
        present = {dweller.id for dweller in dwellers}
        earlier = await incident_participant_crud.get_credited_dweller_ids(db_session, incident.id) - present
        fought = await crud_dweller.get_by_ids_in_vault(db_session, list(earlier), incident.vault_id)
        dwellers = [dweller for dweller in (*dwellers, *fought) if dweller.health > 0 and not dweller.is_dead]
    experience_earned = await award_combat_xp(db_session, incident, dwellers, win_xp)
    incident.loot = {**incident.loot, "experience": experience_earned}

    logger.info(f"Incident {incident.id} resolved successfully! Loot: {incident.loot}")
    incident_publishing.record_event(
        db_session, incident, "resolved", f"{get_incident_definition(incident.type).progress_label}."
    )
    return caps_earned


async def process_incident(db_session: AsyncSession, incident: Incident, seconds_passed: int) -> IncidentRoundResult:
    """Process one round of an active incident (apply damage, check victory)."""
    if utcnow() < incident.start_time or incident.status not in [
        IncidentStatus.ACTIVE,
        IncidentStatus.SPREADING,
    ]:
        return IncidentRoundResult(skipped=True)

    # Get dwellers in affected room with equipment preloaded (N+1 optimization)
    dwellers = list(await crud_dweller.get_healthy_adults_in_room(db_session, incident.room_id))
    if not dwellers:
        return await no_defender_outcome(db_session, incident)
    if game_config.incident.pushes_inward(incident.type) and await push_on(db_session, incident, contested=True):
        return IncidentRoundResult()

    # Credit the round's defenders before any damage lands; the ledger and any team place it earns ride this round's
    # single commit, so a failed round leaves no participation behind.
    from app.services.hazard_team_service import hazard_team_service

    team_result = await hazard_team_service.record_participation(db_session, incident, dwellers)

    # Active members of the team matching this incident's hazard respond with extra power and take less damage;
    # bench/reserve members get nothing.
    team = hazard_team_for(incident.type)
    active_ids = team_result.active_ids

    # The declared objective picks the flow: containment suppresses a hazard rather than defeating enemies. Combat
    # objectives keep the combat loop.
    definition = get_incident_definition(incident.type)
    dweller_power = incident_math.dweller_combat_power(dwellers)
    if active_ids:
        dweller_power = int(dweller_power * (1 + TEAM_RESPONSE_BONUS * len(active_ids)))
    threat_power = incident_math.raider_power(incident.difficulty)
    effective_threat = incident_math.threat_health(incident.type, threat_power)
    if definition.objective == IncidentObjective.CONTAIN:
        containment_threat = max(
            effective_threat, incident_math.containment_threat_floor(dweller_power, seconds_passed)
        )
        damage_to_dwellers = incident_math.containment_damage(threat_power, seconds_passed)
        response_progress = incident_math.containment_progress(dweller_power, containment_threat, seconds_passed)
        damage_to_raiders = 0.0
    else:
        damage_to_dwellers = incident_math.damage_to_dwellers(threat_power, seconds_passed)
        response_progress = incident_math.damage_to_raiders(dweller_power, seconds_passed) / effective_threat
        damage_to_raiders = response_progress * effective_threat

    # Journal lines are built before apply_damage: a death expires the dweller instance, so reading its power or name
    # afterwards would trigger lazy IO.
    round_entries: list[tuple[str, str, dict | None]] = []
    if definition.objective == IncidentObjective.CONTAIN:
        round_entries.append(("turn", "Responders contain the hazard", None))
        if response_progress > 0:
            if team == HazardTeam.FIRE:
                containment_label = "Fire containment"
            elif team == HazardTeam.RADIATION:
                containment_label = "Radiation containment"
            else:
                containment_label = "Containment"
            round_entries.append(
                (
                    "containment",
                    f"{containment_label} increased by {max(1, int(response_progress * 100))}%.",
                    {"target": "hazard", "amount": response_progress},
                )
            )
    else:
        round_entries.append(("turn", "Responders attack", None))
        # The team bonus is already inside damage_to_raiders (it scales the total power), so the per-attacker
        # breakdown stays proportional to raw power.
        shares = incident_math.split_proportional(
            damage_to_raiders,
            [combat_power(dweller) for dweller in dwellers],
        )
        for dweller, share in zip(dwellers, shares, strict=True):
            if share <= 0:
                continue
            round_entries.append(
                (
                    "hit",
                    f"{dweller.display_name} hits {THREAT_GROUP[incident.type]} for {share}",
                    {
                        "target": "combat",
                        "damage_to_threat": share,
                        "action": CombatAction(
                            actor_id=str(dweller.id),
                            actor_body=combat_body(dweller),
                            effect=attack_effect(dweller),
                            targets=[CombatImpact(target_id="threat", damage=share)],
                        ).model_dump(),
                    },
                )
            )

    hits: list[tuple[str, CombatImpact]] = []
    damaged_count, deaths_count, total_damage = await apply_damage(
        db_session, incident, dwellers, damage_to_dwellers, active_member_ids=active_ids, hits=hits
    )
    for name, impact in hits:
        suffix = " — down" if impact.health_after == 0 else ""
        round_entries.append(
            (
                "hit",
                f"{THREAT_ACTOR[incident.type]} hits {name} for {impact.damage}{suffix}",
                {
                    "target": "dweller",
                    "damage_to_dwellers": impact.damage,
                    "action": CombatAction(
                        actor_id="threat",
                        effect="shot" if incident.type in ARMED_THREATS else "strike",
                        targets=[impact],
                    ).model_dump(),
                },
            )
        )
    incident_publishing.record_events(db_session, incident, round_entries)

    # Track total damage dealt by raiders
    incident.damage_dealt += total_damage

    # Track enemies defeated — accumulate fractional kills so weak defenders still make progress instead of stalling
    # at int() == 0 every tick.
    expected_raider_count = incident.difficulty * 2  # Each difficulty = 2 raiders
    enemies_this_tick = 0
    if threat_power > 0:
        previous_kills = incident.enemies_defeated
        incident.combat_progress += response_progress
        if definition.objective != IncidentObjective.CONTAIN:
            # One hard round can be worth more than the enemies left.
            incident.enemies_defeated = min(int(incident.combat_progress), expected_raider_count)
        enemies_this_tick = incident.enemies_defeated - previous_kills

    # Check victory condition (defeated enough raiders based on difficulty)
    resolved = (
        incident.combat_progress >= 1
        if definition.objective == IncidentObjective.CONTAIN
        else incident.enemies_defeated >= expected_raider_count
    )
    caps_earned = 0
    if resolved:
        caps_earned = await resolve_victory(db_session, incident, dwellers)

    db_session.add(incident)
    await db_session.commit()
    # Death notifications parked by mark_as_dead(commit=False) deliver only once the round actually persisted.
    await notification_service.deliver_deferred_notifications(db_session)
    # Incident level-ups parked the same way: emit and notify post-commit.
    from app.services.leveling_service import leveling_service

    await leveling_service.deliver_deferred_level_ups(db_session)

    if resolved:
        for item in (incident.loot or {}).get("items", []):
            await event_bus.emit(
                GameEvent.ITEM_COLLECTED,
                incident.vault_id,
                {"item_type": item["item_type"], "amount": item.get("quantity", 1)},
            )
        experience_earned = (incident.loot or {}).get("experience", 0)
        await incident_publishing.notify_resolution(
            db_session, incident, success=True, caps_earned=caps_earned, experience_earned=experience_earned
        )
        await incident_publishing.publish_sse(
            incident, "incident_resolved", success=True, caps_earned=caps_earned, experience_earned=experience_earned
        )

    # Auto-equip runs last, after the round committed: outfit_crud.equip commits internally and must not ride the
    # round's transaction. Its failure rollback expires loaded instances, so nothing may read the round's ORM objects
    # once this has run.
    if team and team_result.active_gainers:
        await hazard_team_service.equip_hazard_outfits(db_session, incident.vault_id, team_result.active_gainers, team)

    return IncidentRoundResult(
        damage_to_dwellers=damage_to_dwellers,
        damage_to_raiders=damage_to_raiders,
        dwellers_damaged=damaged_count,
        dwellers_killed=deaths_count,
        enemies_defeated=enemies_this_tick,
        caps_earned=caps_earned,
    )


async def award_combat_xp(
    db_session: AsyncSession, incident: Incident, dwellers: list[Dweller], multiplier: float = 1
) -> int:
    """Award experience to dwellers who participated in combat; a world week may multiply it."""

    if not dwellers:
        return 0

    from app.services.leveling_service import leveling_service

    # Base XP from difficulty
    base_xp = incident.difficulty * game_config.combat.xp_per_difficulty

    # Check for perfect combat (no damage taken)
    perfect_combat = incident.damage_dealt == 0

    if perfect_combat:
        base_xp = int(base_xp * game_config.combat.perfect_bonus_multiplier)

    # Distribute XP among participants
    xp_per_dweller = round(base_xp * multiplier) // len(dwellers)

    for dweller in dwellers:
        dweller.experience = max(0, dweller.experience + xp_per_dweller)
        db_session.add(dweller)

        # The level-up write and its notification ride the round's single commit; process_incident drains the parked
        # deliveries afterwards.
        leveled_up, levels_gained = await leveling_service.check_level_up(db_session, dweller, commit=False)
        if leveled_up:
            await leveling_service.settle_level_up(
                db_session,
                dweller,
                old_level=dweller.level - levels_gained,
                levels_gained=levels_gained,
                commit=False,
            )

    return xp_per_dweller * len(dwellers)
