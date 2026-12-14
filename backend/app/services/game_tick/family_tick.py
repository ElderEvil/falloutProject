"""Family and vault-event tick logic for the game loop; GameLoopService keeps same-named thin delegates.

Orchestration helpers dispatch through the service instance so existing GameLoopService test patches keep
intercepting.
"""

import logging
from datetime import timedelta
from types import ModuleType
from typing import TYPE_CHECKING
from uuid import UUID

from sqlalchemy.exc import SQLAlchemyError
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.config import settings
from app.core.enums import PARTNER_LINKED_STAGES, RelationshipTypeEnum
from app.core.game_config import game_config
from app.crud import dweller as crud_dweller
from app.crud.notification import notification as notification_crud
from app.crud.relationship import relationship_crud as crud_relationship
from app.crud.social_event import canonical_pair, social_event_crud
from app.crud.vault import vault as vault_crud
from app.models.dweller import Dweller
from app.models.game_state import GameState
from app.models.relationship import Relationship
from app.options.petitions import CASE_COOLDOWN_HOURS
from app.services.family.adoption_service import adoption_service
from app.services.game_tick.guard import recover_session
from app.services.game_tick.tick_results import (
    AgeStats,
    BreedingStats,
    EventsStats,
    PregnancyStats,
    RelationshipsStats,
)
from app.services.vault_service import vault_service
from app.utils.dweller_availability import DwellerAction, purposeful_action_error
from app.utils.dweller_roster import group_dwellers_by_room
from app.utils.exceptions import NoLivingSpaceError
from app.utils.time import as_utc, utcnow

if TYPE_CHECKING:
    from app.models.social_event import SocialEvent
    from app.services.game_loop_service import GameLoopService

logger = logging.getLogger(__name__)

# The journal sweep runs once per this many vault ticks; journal rows are weekly-pruned, not per-tick pruned.
_SOCIAL_SWEEP_EVERY_N_VAULT_TICKS = 100
_social_sweep_state = {"countdown": _SOCIAL_SWEEP_EVERY_N_VAULT_TICKS}


def _should_enqueue_voice_line(kind: str | None) -> bool:
    """Gate the async voice-line enqueue: dark flag + kind allowlist + a real kind."""
    return (
        settings.SOCIAL_VOICE_LINES_ENABLED
        and kind is not None
        and kind in settings.SOCIAL_VOICE_KINDS
    )


_pending_voice_events: dict[UUID, list[UUID]] = {}


def _queue_voice_event(vault_id: UUID, event_id: UUID) -> None:
    """Record a journal transition whose line should be generated after this tick commits.

    The service layer must not import ``app.api``, and the row does not exist for other
    sessions until the tick commits, so the API-layer tick entrypoint drains this and
    dispatches the actor after the commit.
    """
    _pending_voice_events.setdefault(vault_id, []).append(event_id)


def drain_pending_voice_events(vault_id: UUID) -> list[UUID]:
    """Pop the voice-line event ids a tick recorded; the caller owns dispatching them."""
    return _pending_voice_events.pop(vault_id, [])


def social_sweep_due() -> bool:
    """True on every Nth vault tick, so the journal sweep is cadence-gated, not per-tick."""
    _social_sweep_state["countdown"] -= 1
    if _social_sweep_state["countdown"] > 0:
        return False
    _social_sweep_state["countdown"] = _SOCIAL_SWEEP_EVERY_N_VAULT_TICKS
    return True


async def sweep_old_social_events(db_session: AsyncSession) -> int:
    """Delete one bounded batch of journal rows older than ``SOCIAL_EVENT_RETENTION_DAYS``."""
    cutoff = utcnow() - timedelta(days=settings.SOCIAL_EVENT_RETENTION_DAYS)
    rows = await social_event_crud.get_older_than(db_session, cutoff, settings.CLEANUP_BATCH_SIZE)
    for row in rows:
        await db_session.delete(row)
    return len(rows)


async def process_events(
    db_session: AsyncSession,
    vault_id: UUID,
    seconds_passed: int,
    game_state: GameState | None = None,
    *,
    rng: ModuleType,
) -> EventsStats:
    """Fire weighted random vault events (raider scout, resource cache, wanderer).

    ``rng`` is the ``random`` module passed in by the facade so tests can keep
    patching ``app.services.game_loop_service.random``.
    """
    # Import here to avoid circular import
    from app.core.enums import IncidentType, NotificationPriority, NotificationType
    from app.services.combat.incident_service import incident_service
    from app.services.notification_service import notification_service

    stats: EventsStats = {"triggered": 0, "events": []}

    # Events do not punish players for time away from the vault
    if game_state and not game_state.is_user_online():
        return stats

    # Minimum population gate
    population = await crud_dweller.count_in_vault(db_session, vault_id)
    if population < game_config.vault_event.min_vault_population:
        return stats

    # Time-based spawn chance (capped like incidents)
    hours_passed = min(seconds_passed / 3600, 2.0)
    if rng.random() >= game_config.vault_event.spawn_chance_per_hour * hours_passed:
        return stats

    # Pick weighted event type
    weights = {
        "resource_cache": game_config.vault_event.weight_resource_cache,
        "wanderer": game_config.vault_event.weight_wanderer,
        "raider_scout": game_config.vault_event.weight_raider_scout,
    }
    event_type = rng.choices(list(weights), weights=list(weights.values()), k=1)[0]

    vault = await vault_crud.get(db_session, vault_id)
    if not vault or not vault.user_id:
        return stats

    if event_type == "raider_scout":
        # Fail fast: the raider event can only fire when an incident can spawn. Check blocking states before the
        # service call (it raises on them, and the tick boundary handler would log a disabled vault as an error every
        # tick).
        if not vault.incidents_disabled:
            from app.crud.incident import incident_crud

            active_incidents = await incident_crud.get_active_by_vault(db_session, vault_id)
            if len(active_incidents) < game_config.incident.max_active_incidents:
                incident = await incident_service.spawn_incident(db_session, vault_id, IncidentType.RADSCORPION_ATTACK)
                if incident:
                    stats["triggered"] = 1
                    stats["events"].append({"type": "raider_scout", "incident_id": str(incident.id)})
        return stats

    # Positive events award caps
    if event_type == "resource_cache":
        caps = rng.randint(
            game_config.vault_event.resource_cache_caps_min, game_config.vault_event.resource_cache_caps_max
        )
        title, message = "Resource Cache Found!", f"Dwellers found a hidden cache worth {caps} caps!"
    else:  # wanderer
        caps = rng.randint(game_config.vault_event.wanderer_caps_min, game_config.vault_event.wanderer_caps_max)
        title, message = "Wanderer at the Door", f"A wanderer gifted the vault {caps} caps before moving on!"

    # Re-read the vault under the same row lock revivals use: deposit_caps writes an absolute balance, so an unlocked
    # read could overwrite a concurrent revival deduction (1000 + 100 award vs -250 revive must land on 850, not
    # 1100). Lock held until the deposit commits.
    vault = await vault_crud.lock_for_update(db_session, vault_id)
    await vault_service.deposit_caps(db_session=db_session, vault_obj=vault, amount=caps)
    await notification_service.create_and_send(
        db_session,
        user_id=vault.user_id,
        vault_id=vault_id,
        notification_type=NotificationType.ACHIEVEMENT_UNLOCKED,
        priority=NotificationPriority.NORMAL,
        title=title,
        message=message,
        meta_data={"event_type": event_type, "caps": caps},
    )
    stats["triggered"] = 1
    stats["events"].append({"type": event_type, "caps": caps})
    logger.info(f"Vault event {event_type} triggered in vault {vault_id}")
    return stats


async def fetch_existing_relationships(db_session: AsyncSession, dweller_ids: set[UUID]) -> list[Relationship]:
    """Batch fetch all relationships for a set of dweller IDs."""
    return await crud_relationship.get_involving_any(db_session, dweller_ids)


def build_relationships_map(relationships: list[Relationship]) -> dict[tuple[UUID, UUID], Relationship]:
    """Build a bidirectional lookup map for relationships."""
    relationships_map = {}
    for rel in relationships:
        key1 = (rel.dweller_1_id, rel.dweller_2_id)
        key2 = (rel.dweller_2_id, rel.dweller_1_id)
        relationships_map[key1] = rel
        relationships_map[key2] = rel
    return relationships_map


async def update_pair_affinity(
    db_session: AsyncSession,
    dweller1: Dweller,
    dweller2: Dweller,
    relationships_map: dict[tuple[UUID, UUID], Relationship],
    new_relationships: list[tuple[Relationship, int]],
    *,
    ambient_changes: list[tuple[UUID, UUID, int, Relationship]] | None = None,
) -> int:
    """Update affinity for a pair of dwellers, creating relationship if needed."""
    from app.services.relationship_service import affinity_change, relationship_service

    if (
        purposeful_action_error(dweller1, DwellerAction.SOCIAL) is not None
        or purposeful_action_error(dweller2, DwellerAction.SOCIAL) is not None
    ):
        return 0

    key = (dweller1.id, dweller2.id)
    relationship = relationships_map.get(key)

    if not relationship:
        # Create new relationship
        relationship = Relationship(
            dweller_1_id=dweller1.id,
            dweller_2_id=dweller2.id,
            relationship_type=RelationshipTypeEnum.ACQUAINTANCE,
            affinity=0,
        )
        new_relationships.append((relationship, affinity_change(dweller1, dweller2)))
        relationships_map[key] = relationship
        relationships_map[dweller2.id, dweller1.id] = relationship
        return 0

    if any(new_relationship is relationship for new_relationship, _ in new_relationships):
        return 0
    change = affinity_change(dweller1, dweller2)
    if change > 0:
        await relationship_service.increase_affinity(
            db_session,
            relationship.dweller_1_id,
            relationship.dweller_2_id,
            change,
            relationship=relationship,
            commit=False,
        )
    elif change < 0:
        await relationship_service.decrease_affinity(
            db_session,
            relationship.dweller_1_id,
            relationship.dweller_2_id,
            -change,
            relationship=relationship,
            commit=False,
        )
    if ambient_changes is not None:
        ambient_changes.append((dweller1.id, dweller2.id, change, relationship))
    return 1


async def create_new_relationships(db_session: AsyncSession, new_relationships: list[tuple[Relationship, int]]) -> int:
    """Bulk create new relationships and update their affinity."""
    from app.services.relationship_service import relationship_service

    if not new_relationships:
        return 0

    db_session.add_all([relationship for relationship, _ in new_relationships])
    await db_session.flush()

    for relationship, change in new_relationships:
        if change > 0:
            await relationship_service.increase_affinity(
                db_session,
                relationship.dweller_1_id,
                relationship.dweller_2_id,
                change,
                relationship=relationship,
                commit=False,
            )
        elif change < 0:
            await relationship_service.decrease_affinity(
                db_session,
                relationship.dweller_1_id,
                relationship.dweller_2_id,
                -change,
                relationship=relationship,
                commit=False,
            )
    return len(new_relationships)


async def notify_open_petition(db_session: AsyncSession, vault_id: UUID) -> bool:
    """Open one PETITION_OPENED notification for a derived case, at most once per cooldown.

    The newest notification of this type is the idempotency guard: no flag column, and no
    second ping while the same cooldown that gates rulings is still running.
    """
    from app.core.enums import NotificationPriority, NotificationType
    from app.services.notification_service import NotificationService
    from app.services.petition_service import petition_service

    case = next(iter(await petition_service.get_open_cases(db_session, vault_id, limit=1)), None)
    if case is None:
        return False
    last_notified = await notification_crud.latest_for_vault(
        db_session, vault_id, NotificationType.PETITION_OPENED.value
    )
    if last_notified is not None and as_utc(last_notified) > utcnow() - timedelta(hours=CASE_COOLDOWN_HOURS):
        return False

    vault = await vault_crud.get(db_session, vault_id)
    if not vault or not vault.user_id:
        return False
    await NotificationService.create_and_send(
        db_session,
        user_id=vault.user_id,
        notification_type=NotificationType.PETITION_OPENED,
        title="A petition awaits",
        message=case.quote,
        vault_id=vault_id,
        priority=NotificationPriority.NORMAL,
        meta_data={"relationship_id": str(case.relationship_id), "tier": case.tier},
        commit=False,
    )
    return True


async def record_ambient_events(
    db_session: AsyncSession,
    vault_id: UUID,
    ambient_changes: list[tuple[UUID, UUID, int, Relationship]],
    last_events: dict[tuple[UUID, UUID], "SocialEvent"],
    dwellers_by_id: dict[UUID, Dweller],
) -> int:
    """Journal the ambient kind of pairs whose affinity moved, edge-triggered: a row only when the kind changed."""
    from app.options.ambient import ambient_kind

    written = 0
    for dweller1_id, dweller2_id, change, relationship in ambient_changes:
        kind = ambient_kind(
            delta=change,
            relationship_type=relationship.relationship_type,
            affinity=relationship.affinity,
            shares_room=True,
        )
        pair = canonical_pair(dweller1_id, dweller2_id)
        last = last_events.get(pair)
        if (last is None and kind is None) or (last is not None and last.kind == kind):
            continue
        dweller1 = dwellers_by_id.get(dweller1_id)
        last_events[pair] = await social_event_crud.create(
            db_session,
            vault_id=vault_id,
            dweller_1_id=pair[0],
            dweller_2_id=pair[1],
            kind=kind,
            delta=change,
            affinity_after=relationship.affinity,
            room_id=dweller1.room_id if dweller1 else None,
        )
        if _should_enqueue_voice_line(kind):
            _queue_voice_event(vault_id, last_events[pair].id)
        written += 1
    return written


async def record_apart_transitions(
    db_session: AsyncSession,
    vault_id: UUID,
    relationships_map: dict[tuple[UUID, UUID], Relationship],
    processed_pairs: set[tuple[UUID, UUID]],
    last_events: dict[tuple[UUID, UUID], "SocialEvent"],
) -> int:
    """One-shot ``kind=None`` journal row for pairs that left co-location.

    Independent of the decay filters (RIVAL/EX freeze, affinity floor): the read path
    reports ``ambient_kind=None`` for every apart pair, so the journal closes the last
    event for any pair no longer sharing a room.
    """

    written = 0
    seen: set[tuple[UUID, UUID]] = set()
    for (first_id, second_id), relationship in relationships_map.items():
        pair = canonical_pair(first_id, second_id)
        # ``processed_pairs`` is sorted by UUID ordering, ``canonical_pair`` by string.
        if pair in seen or pair in processed_pairs or (pair[1], pair[0]) in processed_pairs:
            continue
        seen.add(pair)
        last = last_events.get(pair)
        if last is None or last.kind is None:
            continue
        last_events[pair] = await social_event_crud.create(
            db_session,
            vault_id=vault_id,
            dweller_1_id=pair[0],
            dweller_2_id=pair[1],
            kind=None,
            delta=0,
            affinity_after=relationship.affinity,
        )
        written += 1
    return written


async def update_room_relationships(
    service: "GameLoopService", db_session: AsyncSession, vault_id: UUID
) -> RelationshipsStats:
    """Update relationship affinity: living-quarters pairs change, apart pairs decay.

    Relationship helpers are reached through ``service`` so patches on the
    ``GameLoopService`` instance keep intercepting (existing test contract).
    """
    stats: RelationshipsStats = {"relationships_updated": 0}

    try:
        living_dwellers = await crud_dweller.get_living_in_vault(db_session, vault_id)
        dwellers_by_id = {dweller.id: dweller for dweller in living_dwellers}

        # Ambient journal: the last event per pair is read once per tick, never per pair.
        ambient_changes: list[tuple[UUID, UUID, int, Relationship]] = []
        last_events = (
            await social_event_crud.get_latest_by_vault(db_session, vault_id)
            if settings.SOCIAL_EVENTS_ENABLED
            else None
        )
        if last_events is not None and social_sweep_due():
            swept = await sweep_old_social_events(db_session)
            if swept:
                stats["social_events_swept"] = swept

        # Co-located affinity applies only to pairs sharing Living Quarters.
        lq_dwellers = await crud_dweller.get_living_quarters_dwellers(db_session, vault_id)
        room_dwellers = group_dwellers_by_room(list(lq_dwellers))

        # Batch fetch all existing relationships for this vault's dwellers
        existing_relationships = await service._fetch_existing_relationships(db_session, set(dwellers_by_id))

        relationships_map = service._build_relationships_map(existing_relationships)

        # Any pair sharing a room of any kind counts as together this tick.
        # Roomless dwellers (exploring, questing, idle) are apart from everyone.
        processed_pairs: set[tuple[UUID, UUID]] = {
            tuple(sorted((d1.id, d2.id)))
            for group in group_dwellers_by_room(
                [dweller for dweller in living_dwellers if dweller.room_id is not None]
            ).values()
            for i, d1 in enumerate(group)
            for d2 in group[i + 1 :]
        }
        new_relationships: list[tuple[Relationship, int]] = []
        for room_dweller_list in room_dwellers.values():
            if len(room_dweller_list) < 2:
                continue

            for i, dweller1 in enumerate(room_dweller_list):
                for dweller2 in room_dweller_list[i + 1 :]:
                    updated = await service._update_pair_affinity(
                        db_session,
                        dweller1,
                        dweller2,
                        relationships_map,
                        new_relationships,
                        ambient_changes=ambient_changes if last_events is not None else None,
                    )
                    stats["relationships_updated"] += updated

        stats["relationships_updated"] += await service._create_new_relationships(db_session, new_relationships)
        if last_events is not None:
            stats["social_events"] = await record_ambient_events(
                db_session, vault_id, ambient_changes, last_events, dwellers_by_id
            )
        stats["relationships_updated"] += await service._update_apart_relationships(
            db_session, processed_pairs, relationships_map, dwellers_by_id
        )
        if last_events is not None:
            stats["social_events"] = stats.get("social_events", 0) + await record_apart_transitions(
                db_session, vault_id, relationships_map, processed_pairs, last_events
            )
        notified = await notify_open_petition(db_session, vault_id)
        if notified or stats["relationships_updated"] or stats.get("social_events") or stats.get("social_events_swept"):
            await db_session.commit()
            from app.services.notification_service import NotificationService

            await NotificationService.deliver_deferred_notifications(db_session)

        # Deadline: grade the derived board once both affinity passes have run.
        vault = await vault_crud.get_or_none(db_session, vault_id)
        if vault is not None:
            from app.services.petition_service import petition_service

            stats["neglect"] = await petition_service.tick_neglect(db_session, vault)

    except SQLAlchemyError as e:
        await recover_session(db_session)
        logger.error(f"Database error updating relationships for vault {vault_id}: {e}", exc_info=True)
    except ValueError as e:
        logger.error(f"Validation error updating relationships for vault {vault_id}: {e}", exc_info=True)

    return stats


async def update_apart_relationships(
    db_session: AsyncSession,
    processed_pairs: set[tuple[UUID, UUID]],
    relationships_map: dict[tuple[UUID, UUID], Relationship],
    dwellers_by_id: dict[UUID, Dweller],
) -> int:
    """Decay affinity for established pairs that did not share a room this tick.

    Pairs with a dead member are frozen (living fetch); RIVAL and EX pairs freeze too — their dynamics play out
    through co-location, not distance.
    """
    from app.services.relationship_service import relationship_service

    decay = game_config.relationship.apart_affinity_decay_per_tick
    if decay <= 0:
        return 0

    updated = 0
    for (first_id, second_id), relationship in relationships_map.items():
        if (first_id, second_id) != (relationship.dweller_1_id, relationship.dweller_2_id):
            continue
        sorted_pair = sorted((relationship.dweller_1_id, relationship.dweller_2_id))
        if (sorted_pair[0], sorted_pair[1]) in processed_pairs:
            continue
        if relationship.relationship_type in {RelationshipTypeEnum.RIVAL, RelationshipTypeEnum.EX}:
            continue
        dweller1 = dwellers_by_id.get(relationship.dweller_1_id)
        dweller2 = dwellers_by_id.get(relationship.dweller_2_id)
        if dweller1 is None or dweller2 is None:
            continue
        if (
            purposeful_action_error(dweller1, DwellerAction.SOCIAL) is not None
            or purposeful_action_error(dweller2, DwellerAction.SOCIAL) is not None
        ):
            continue
        if relationship.affinity <= (0 if relationship.relationship_type in PARTNER_LINKED_STAGES else -100):
            continue
        await relationship_service.decrease_affinity(
            db_session,
            relationship.dweller_1_id,
            relationship.dweller_2_id,
            decay,
            relationship=relationship,
            commit=False,
        )
        updated += 1
    return updated


async def _deliver_due_baby(db_session: AsyncSession, vault_id: UUID, pregnancy_id: UUID) -> bool:
    """Deliver one due pregnancy; per-delivery errors are logged, not raised."""
    from app.services.family.breeding_service import breeding_service

    try:
        babies = await breeding_service.deliver_baby(db_session, pregnancy_id)
    except NoLivingSpaceError:
        logger.info("Vault at population capacity; deferring due pregnancy")
        return False
    except (SQLAlchemyError, ValueError) as e:
        if isinstance(e, SQLAlchemyError):
            await recover_session(db_session)
        logger.exception("Error delivering baby in vault %s", vault_id)
        return False
    if babies:
        logger.info("Babies born in vault %s: count=%d", vault_id, len(babies))
    return bool(babies)


async def process_pregnancies_and_births(db_session: AsyncSession, vault_id: UUID) -> PregnancyStats:
    """Check for conception and process due pregnancies."""
    from app.services.family.breeding_service import breeding_service

    stats: PregnancyStats = {"conceptions": 0, "births": 0}

    # Check for conception
    try:
        new_pregnancies = await breeding_service.check_for_conception(db_session, vault_id)
        stats["conceptions"] = len(new_pregnancies)
        if new_pregnancies:
            logger.info(f"New pregnancies in vault {vault_id}: {len(new_pregnancies)}")
    except SQLAlchemyError as e:
        await recover_session(db_session)
        logger.error(f"Database error checking for conception in vault {vault_id}: {e}", exc_info=True)
    except ValueError as e:
        logger.error(f"Validation error checking for conception in vault {vault_id}: {e}", exc_info=True)

    # Check for due pregnancies and deliver babies
    try:
        due_pregnancies = await breeding_service.check_due_pregnancies(db_session, vault_id)
        # Deliver by id: a failed delivery recovers the session, which expires the remaining ORM instances.
        for pregnancy_id in [pregnancy.id for pregnancy in due_pregnancies]:
            if await _deliver_due_baby(db_session, vault_id, pregnancy_id):
                stats["births"] += 1
    except SQLAlchemyError as e:
        await recover_session(db_session)
        logger.error(f"Database error checking due pregnancies in vault {vault_id}: {e}", exc_info=True)

    return stats


async def age_children(db_session: AsyncSession, vault_id: UUID) -> AgeStats:
    """Age children to adults if they're ready."""
    from app.services.family.breeding_service import breeding_service

    stats: AgeStats = {"children_aged": 0}

    try:
        aged_children = await breeding_service.age_children(db_session, vault_id)
        stats["children_aged"] = len(aged_children)
        if aged_children:
            logger.info(f"Children aged to adults in vault {vault_id}: {len(aged_children)}")
    except SQLAlchemyError as e:
        await recover_session(db_session)
        logger.error(f"Database error aging children in vault {vault_id}: {e}", exc_info=True)
    except ValueError as e:
        logger.error(f"Validation error aging children in vault {vault_id}: {e}", exc_info=True)

    return stats


async def process_breeding(
    service: "GameLoopService", db_session: AsyncSession, vault_id: UUID, *, seconds_passed: int = 0
) -> BreedingStats:
    """Process relationships and breeding for a vault."""
    # Update relationship affinity
    relationship_stats = await service._update_room_relationships(db_session, vault_id)

    # Process pregnancies and births
    pregnancy_stats = await service._process_pregnancies_and_births(db_session, vault_id)

    # Age children first: a teen reaching adulthood mid-tick is no longer adoptable
    aging_stats = await service._age_children(db_session, vault_id)

    # Adopt orphaned youth into committed couples
    try:
        adopted = await adoption_service.process_adoptions(db_session, vault_id, seconds_passed=seconds_passed)
    except SQLAlchemyError:
        await recover_session(db_session)
        logger.exception("Database error processing adoptions in vault %s", vault_id)
        adopted = []

    # Combine stats
    return {
        "relationships_updated": relationship_stats["relationships_updated"],
        "conceptions": pregnancy_stats["conceptions"],
        "births": pregnancy_stats["births"],
        "children_aged": aging_stats["children_aged"],
        "adoptions": len(adopted),
        "neglect": relationship_stats.get("neglect", {"ignored": 0, "soured": 0, "cleared": 0}),
    }
