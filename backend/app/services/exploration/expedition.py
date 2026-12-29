"""Resolution engine for interactive expedition sites (experimental).

Hand-authored multi-room sites reuse combat_calculator/loot_calculator and the shared appliers so numbers stay
consistent with timed events. Each resolution appends a site record to the event log; run state lives in
expedition_run rows.
"""

import logging
from dataclasses import dataclass
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import ExpeditionRunStatus, NotificationType
from app.crud import dweller as dweller_crud
from app.models.dweller import Dweller
from app.models.exploration import CONSUMING_STATUSES, ExpeditionRun, Exploration
from app.schemas.expedition import (
    AvailableSiteView,
    EnemySpec,
    ExpeditionResolveRequest,
    SiteDefinition,
    SiteRoom,
    SiteRoomView,
)
from app.schemas.exploration_event import CombatOutcomeSchema, EnemySchema
from app.services import catalog_service as data_loader
from app.services.exploration.checks import stat_value
from app.services.exploration.combat_calculator import combat_calculator
from app.services.exploration.dungeon import BranchResult, fight_pack, pay_reward_vault, resolve_room
from app.services.exploration.event_service import (
    apply_exploration_damage,
    apply_exploration_radiation,
    apply_loot_find,
    auto_use_supplies,
)
from app.services.exploration.expedition_views import build_view
from app.services.exploration.journey_state import close_open_site_run
from app.services.exploration.locking import lock_exploration_with_vault_claim
from app.services.exploration.runs import rooms_for_run
from app.services.exploration.site_combat_service import encounter_threat, initial_combat, resolve_turn
from app.services.exploration.site_offers import (
    JourneyOfferContext,
    journey_offer_context,
    site_block_reason,
    site_is_offered,
    uses_single_scene,
)
from app.services.exploration.trivia import (
    pick_trivia_questions,
    pick_trivia_raiders,
    trivia_answered,
    trivia_question,
    trivia_question_total,
    trivia_raider,
)
from app.services.notification_service import notification_service
from app.utils import world_terrain
from app.utils.exceptions import ResourceConflictException, ValidationException, ensure_found
from app.utils.time import utcnow

logger = logging.getLogger(__name__)

ALL_SITES_SCENARIO_EVENT = "scenario_all_sites"


@dataclass
class ExplorationDungeonAdapter:
    """Map room effects to the solo scout, their carried haul and the journey clock."""

    session: AsyncSession
    exploration: Exploration

    @property
    def party(self) -> tuple[UUID, ...]:
        return (self.exploration.dweller_id,)

    @property
    def caps(self) -> int:
        return self.exploration.total_caps_found

    def stat(self, name: str) -> int:
        return stat_value(self.exploration, name)

    def fight(self, enemy: EnemySchema) -> CombatOutcomeSchema:
        return combat_calculator.calculate_combat_outcome(self.exploration, enemy)

    async def apply_damage(self, damage: int) -> bool:
        await apply_exploration_damage(self.session, self.exploration, damage)
        dweller = await dweller_crud.get(self.session, self.party[0])
        return dweller.is_dead

    async def apply_radiation(self, amount: int) -> None:
        await apply_exploration_radiation(self.session, self.exploration, amount)

    def change_caps(self, delta: int) -> None:
        self.exploration.total_caps_found = max(0, self.caps + delta)

    def credit_item(self, name: str, rarity: str, item_type: str) -> None:
        apply_loot_find(self.exploration, item_name=name, rarity=rarity, item_type=item_type, caps=0)

    async def log_event(self, description: str, *, health_loss: int = 0) -> None:
        self.exploration.add_event(event_type="site", description=description, health_loss=health_loss or None)
        self.session.add(self.exploration)
        await self.session.flush()

    async def pause(self) -> None:
        from app.services.exploration_service import exploration_service

        await exploration_service.pause_for_encounter(self.session, self.exploration)

    def on_terminal(self) -> None:
        from app.services.exploration_service import exploration_service

        exploration_service.resume_from_encounter(self.exploration)


async def _get_exploration(db_session: AsyncSession, exploration_id: UUID) -> Exploration:
    exploration = await crud.exploration.get(db_session, exploration_id)
    return ensure_found(exploration, Exploration, identifier=exploration_id)


async def _get_open_run(db_session: AsyncSession, exploration_id: UUID) -> ExpeditionRun:
    run = await crud.expedition_run.get_open_for_exploration_for_update(db_session, exploration_id)
    if run is None:
        raise ValidationException("No open expedition run for this exploration")
    return run


async def _require_payable(db_session: AsyncSession, exploration: Exploration, site: SiteDefinition) -> None:
    """Refuse a site payout (finale, cleared trivia, won combat) while another run keeps the site quiet.

    Entry already applies the vault cooldown; this catches a run opened before it, or one that outlived a terminal
    sibling, before it pays. The caller has not committed, so raising leaves nothing paid.
    """
    if not _is_all_sites_scenario(exploration) and await site_block_reason(
        db_session, exploration.vault_id, site.id, include_open=False, other_than=_journey(exploration)
    ):
        raise ValidationException(f"{site.name} is quiet after a recent expedition")


async def _refresh_run(db_session: AsyncSession, run: ExpeditionRun) -> ExpeditionRun:
    db_session.add(run)
    await db_session.flush()
    await db_session.refresh(run)
    return run


async def _reopen_run(db_session: AsyncSession, run: ExpeditionRun) -> ExpeditionRun:
    """Resume a retreated run at its saved cursor, clearing the terminal stamp."""
    run.status = ExpeditionRunStatus.IN_ROOM
    run.finished_at = None
    return await _refresh_run(db_session, run)


def _journey(exploration: Exploration) -> UUID | None:
    """A spatial journey's id, whose own runs never block it; legacy runs keep the plain vault gate."""
    return exploration.id if exploration.heading_degrees is not None else None


def _arrived_home(exploration: Exploration) -> bool:
    return (
        exploration.is_returning()
        and exploration.paused_at is None
        and exploration.return_completes_at is not None
        and exploration.return_completes_at <= utcnow()
    )


def _is_all_sites_scenario(exploration: Exploration) -> bool:
    return any(event.get("event") == ALL_SITES_SCENARIO_EVENT for event in exploration.events or [])


def _scenario_single_scene_only(exploration: Exploration) -> bool:
    for event in exploration.events or []:
        if event.get("event") == ALL_SITES_SCENARIO_EVENT:
            return bool(event.get("single_scene_only", False))
    return False


def _scenario_site_id(exploration: Exploration) -> str | None:
    for event in exploration.events or []:
        if event.get("event") == ALL_SITES_SCENARIO_EVENT:
            site_id = event.get("scenario_site_id")
            return str(site_id) if site_id else None
    return None


def _scenario_choice_only(exploration: Exploration) -> bool:
    for event in exploration.events or []:
        if event.get("event") == ALL_SITES_SCENARIO_EVENT:
            return bool(event.get("choice_only", False))
    return False


async def _scene_party(db_session: AsyncSession, exploration: Exploration) -> list[Dweller] | None:
    """Only server-provisioned scenarios may attach a party to a site encounter."""
    if exploration.team_id is None:
        return None
    if not _is_all_sites_scenario(exploration):
        raise ValidationException("Party dispatches cannot enter expedition sites")
    team = await crud.team_crud.get(db_session, exploration.team_id)
    if team.exploration_id != exploration.id or team.vault_id != exploration.vault_id:
        raise ValidationException("Invalid encounter team")
    party = await crud.team_crud.get_exploration_team_dwellers(db_session, exploration.id)
    if (
        not 1 <= len(party) <= 3
        or party[0].id != exploration.dweller_id
        or len({d.id for d in party}) != len(party)
        or any(d.vault_id != exploration.vault_id or d.is_deleted or d.is_dead for d in party)
    ):
        raise ValidationException("Invalid encounter party")
    return party


class ExpeditionService:
    """Enter, resolve, retreat, and inspect expedition site runs."""

    async def discover_sites(self, db_session: AsyncSession, exploration_id: UUID) -> None:
        """Persist trail discoveries and their inbox reports atomically, once per journey/site.

        Movement commits before this operation. This method owns the discovery
        transaction; vault -> exploration locks serialize ticks with site entry
        and return finalization. Transport delivery follows the commit.
        """
        exploration = await lock_exploration_with_vault_claim(db_session, exploration_id)
        if (
            not exploration.is_in_progress()
            or exploration.team_id is not None
            or exploration.heading_degrees is None
            or exploration.paused_at is not None
            or _arrived_home(exploration)
        ):
            return
        # Missing world data must not turn the legacy catalog fallback into discoveries.
        context = await journey_offer_context(db_session, exploration)
        if context is None:
            return
        found = {event.get("site_id") for event in exploration.events if event.get("event") == "site_found"}
        dweller_obj = await dweller_crud.get(db_session, exploration.dweller_id)
        if dweller_obj.is_dead:
            return
        sites = [
            site
            for site in await self._available_sites(db_session, exploration, dweller_obj, context)
            if site.id not in found
        ]
        if not sites:
            return
        vault = await crud.vault.get(db_session, exploration.vault_id)
        try:
            for site in sites:
                metadata = {
                    "event": "site_found",
                    "exploration_id": str(exploration.id),
                    "site_id": site.id,
                    "site_name": site.name,
                }
                message = f"{dweller_obj.first_name} found {site.name}. Enter before the dweller arrives home."
                record = exploration.add_event(event_type="site", description=message)
                record.update(metadata)
                await notification_service.create_and_send(
                    db_session,
                    vault.user_id,
                    NotificationType.EXPLORATION_UPDATE,
                    "Expedition site found",
                    message,
                    vault_id=exploration.vault_id,
                    from_dweller_id=exploration.dweller_id,
                    meta_data=metadata,
                    commit=False,
                )
            await db_session.commit()
            await notification_service.deliver_deferred_notifications(db_session)
        finally:
            notification_service.discard_deferred_notifications(db_session)

    async def _require_site_near_trail(self, db_session: AsyncSession, exploration: Exploration, site) -> None:
        """Reject a spatial entry whose site was never traveled past (list/enter parity)."""
        context = await journey_offer_context(db_session, exploration)
        if context is None:
            return
        if not world_terrain.path_passes_near(
            context.trail, (site.coord_x, site.coord_y), context.radius * site.offer_weight
        ):
            raise ValidationException(f"{site.name} is not on this journey's traveled path")

    async def enter_run(self, db_session: AsyncSession, exploration_id: UUID, site_id: str) -> SiteRoomView:
        """Start (or resume) a site run on an in-progress exploration.

        Re-entering the same open site is an idempotent reconnect; re-entering a
        retreated site resumes from its saved room cursor. A different site still
        conflicts with the one open run, and a consumed site stays spent.
        """
        exploration = await lock_exploration_with_vault_claim(db_session, exploration_id)
        if not exploration.is_in_progress():
            raise ValidationException("Expedition sites need an active exploration")
        party = await _scene_party(db_session, exploration)
        site = data_loader.get_expedition_site(site_id)
        if site is None:
            raise ValidationException(f"Unknown expedition site: {site_id!r}")
        if party and (site.encounter is None or site.encounter.node.kind != "combat"):
            raise ValidationException("Party scenarios require a combat encounter")
        scenario_site_id = _scenario_site_id(exploration)
        choice_only = _scenario_choice_only(exploration)
        if scenario_site_id is not None and site_id != scenario_site_id:
            raise ValidationException(f"This scenario is limited to {scenario_site_id}")
        if choice_only and (site.encounter is None or site.encounter.node.kind != "choice"):
            raise ValidationException("This scenario only offers stat-check encounters")
        if site.scenario_only and scenario_site_id != site_id and not choice_only:
            raise ValidationException(f"{site.name} is only available through its scenario")
        if _is_all_sites_scenario(exploration) and _scenario_single_scene_only(exploration) and len(site.rooms) > 1:
            raise ValidationException(f"{site.name} uses a multi-room encounter, disabled for this scenario")
        dweller_obj = await dweller_crud.get(db_session, exploration.dweller_id)
        if dweller_obj.is_dead:
            raise ValidationException("A dead dweller cannot enter an expedition site")
        if dweller_obj.level < site.min_dweller_level:
            raise ValidationException(
                f"{site.name} needs dweller level {site.min_dweller_level} (dweller is {dweller_obj.level})"
            )
        open_run = await crud.expedition_run.get_open_for_exploration_for_update(db_session, exploration_id)
        if open_run is not None:
            if open_run.site_id == site_id:
                return build_view(exploration_id, site, open_run, exploration, dweller=dweller_obj, party=party)
            raise ResourceConflictException("This exploration already has an open expedition run")
        if _arrived_home(exploration):
            raise ValidationException("The dweller has arrived home; this journey's site offers have expired")
        if exploration.pending_toll is not None:
            raise ValidationException("Answer the tollbooth first")
        if (
            await crud.expedition_run.get_consumed_for_exploration_site(
                db_session, exploration_id=exploration_id, site_id=site_id
            )
            is not None
        ):
            raise ResourceConflictException(f"{site.name} is already spent for this journey")
        if exploration.heading_degrees is not None:
            await self._require_site_near_trail(db_session, exploration, site)
        blocked = await site_block_reason(db_session, exploration.vault_id, site_id, other_than=_journey(exploration))
        if blocked == "open":
            raise ResourceConflictException(f"{site_id} already has an open expedition run")
        if blocked == "cooldown" and not _is_all_sites_scenario(exploration):
            raise ResourceConflictException(f"{site.name} is quiet after a recent expedition")

        latest = await crud.expedition_run.get_latest_for_exploration_site(
            db_session, exploration_id=exploration_id, site_id=site_id
        )
        if latest is not None and latest.status == ExpeditionRunStatus.RETREATED:
            run = await _reopen_run(db_session, latest)
        else:
            run = await crud.expedition_run.create_run(
                db_session,
                exploration_id=exploration_id,
                vault_id=exploration.vault_id,
                site_id=site_id,
            )
            spatial = exploration.heading_degrees is not None or party is not None
            single_scene = uses_single_scene(site, spatial=spatial)
            rooms = [site.encounter] if single_scene and site.encounter is not None else site.rooms
            flags = {
                **run.flags,
                "trivia_questions": pick_trivia_questions(rooms, target_difficulty=site.min_dweller_level),
                "trivia_raiders": pick_trivia_raiders(rooms),
            }
            if single_scene:
                flags["single_scene"] = True
                if site.encounter is not None and site.encounter.node.kind == "combat":
                    flags["combat"] = initial_combat(site, party)
            run.flags = flags

        ctx = ExplorationDungeonAdapter(db_session, exploration)
        await ctx.pause()
        await ctx.log_event(f"Entered {site.name}: {rooms_for_run(site, run)[0].flavor}")
        view = build_view(exploration_id, site, run, exploration, dweller=dweller_obj, party=party)
        await db_session.commit()
        return view

    async def list_available_sites(self, db_session: AsyncSession, exploration_id: UUID) -> list[AvailableSiteView]:
        """List expedition sites the dweller may currently enter.

        Spatial runs are offered the catalog sites near their traveled trail, legacy runs the whole catalog;
        both pass the vault's anti-farm gate, where a spatial journey's own runs never block it.
        """
        exploration = await _get_exploration(db_session, exploration_id)
        if not exploration.is_in_progress():
            raise ValidationException("Expedition sites need an active exploration")
        if (
            (exploration.team_id is not None and not _is_all_sites_scenario(exploration))
            or exploration.pending_toll is not None
            or _arrived_home(exploration)
        ):
            return []
        dweller_obj = await dweller_crud.get(db_session, exploration.dweller_id)
        if dweller_obj.is_dead:
            return []
        context = await journey_offer_context(db_session, exploration)
        sites = await self._available_sites(db_session, exploration, dweller_obj, context)
        party = await _scene_party(db_session, exploration)
        prefer_encounter = exploration.heading_degrees is not None or party is not None
        if party:
            sites = [site for site in sites if site.encounter and site.encounter.node.kind == "combat"]
        return [
            AvailableSiteView(
                id=site.id,
                name=site.name,
                flavor=site.flavor,
                min_dweller_level=site.min_dweller_level,
                room_total=1 if (single := uses_single_scene(site, spatial=prefer_encounter)) else len(site.rooms),
                scene_id=site.scene_id,
                enemy_names=[spec.name for spec in site.encounter.node.enemies] if single and site.encounter else [],
                threat=encounter_threat(site, dweller_obj)
                if not party and single and site.encounter and site.encounter.node.kind == "combat"
                else None,
            )
            for site in sites
        ]

    async def _available_sites(
        self,
        db_session: AsyncSession,
        exploration: Exploration,
        dweller: Dweller,
        context: JourneyOfferContext | None,
    ) -> list[SiteDefinition]:
        """Share eligibility inputs between the picker and discovery without rebuilding views."""
        consumed = (
            context.consumed_site_ids
            if context is not None
            else await crud.expedition_run.get_consumed_site_ids_for_exploration(
                db_session, exploration_id=exploration.id
            )
        )
        available = []
        scenario_site_id = _scenario_site_id(exploration)
        choice_only = _scenario_choice_only(exploration)
        for site in data_loader.load_expedition_sites():
            if site.scenario_only and scenario_site_id != site.id and not choice_only:
                continue
            if scenario_site_id is not None and site.id != scenario_site_id:
                continue
            if choice_only and (site.encounter is None or site.encounter.node.kind != "choice"):
                continue
            if dweller.level < site.min_dweller_level or site.id in consumed:
                continue
            if _is_all_sites_scenario(exploration) and _scenario_single_scene_only(exploration) and len(site.rooms) > 1:
                continue
            if context is not None and not site_is_offered(site, context):
                continue
            blocked = await site_block_reason(
                db_session, exploration.vault_id, site.id, other_than=_journey(exploration)
            )
            if blocked is not None and not (_is_all_sites_scenario(exploration) and blocked == "cooldown"):
                continue
            available.append(site)
        return available

    async def current_view(self, db_session: AsyncSession, exploration_id: UUID) -> SiteRoomView | None:
        """Return the open run view for reconnects, or None when there is none."""
        exploration = await _get_exploration(db_session, exploration_id)
        run = await crud.expedition_run.get_open_for_exploration(db_session, exploration_id)
        if run is None:
            return None
        site = data_loader.get_expedition_site(run.site_id)
        if site is None:
            raise ValidationException(f"Unknown expedition site: {run.site_id!r}")
        dweller_obj = await dweller_crud.get(db_session, exploration.dweller_id)
        party = await _scene_party(db_session, exploration)
        return build_view(exploration_id, site, run, exploration, dweller=dweller_obj, party=party)

    async def resolve_node(
        self, db_session: AsyncSession, exploration_id: UUID, request: ExpeditionResolveRequest
    ) -> SiteRoomView:
        """Resolve the current room node and advance the cursor (or finish the run)."""
        db_session.info.pop("deferred_notification_deliveries", None)
        exploration = await lock_exploration_with_vault_claim(db_session, exploration_id)
        if not exploration.is_in_progress():
            raise ValidationException("Expedition sites need an active exploration")
        run = await _get_open_run(db_session, exploration_id)
        dweller_obj = await dweller_crud.get(db_session, exploration.dweller_id)
        if dweller_obj.is_dead:
            run.status = ExpeditionRunStatus.DIED
            run.finished_at = utcnow()
            await _refresh_run(db_session, run)
            await db_session.commit()
            raise ValidationException("The exploring dweller is dead")
        site = data_loader.get_expedition_site(run.site_id)
        if site is None:
            raise ValidationException(f"Unknown expedition site: {run.site_id!r}")
        rooms = rooms_for_run(site, run)
        room = rooms[run.room_cursor]
        if run.flags.get("single_scene") and room.node.kind == "combat":
            try:
                return await self._resolve_scene_combat_transaction(
                    db_session, exploration, run, site, dweller_obj, request
                )
            finally:
                notification_service.discard_deferred_notifications(db_session)
        if room.node.kind == "trivia":
            try:
                if run.flags.get("combat"):
                    return await self._resolve_scene_combat_transaction(
                        db_session, exploration, run, site, dweller_obj, request
                    )
                return await self._resolve_trivia_transaction(
                    db_session, exploration, run, site, room, request, dweller_obj
                )
            finally:
                notification_service.discard_deferred_notifications(db_session)

        # The finale pays the reward vault; re-check eligibility under the claim so a run that outlived a terminal
        # sibling cannot pay into a locked site. Spatial runs also check their own journey's consumption.
        if room.node.kind == "finale":
            if exploration.heading_degrees is not None:
                consumed = await crud.expedition_run.get_consumed_for_exploration_site(
                    db_session, exploration_id=exploration_id, site_id=run.site_id
                )
                if consumed is not None:
                    raise ValidationException(f"{site.name} is already spent for this journey")
            await _require_payable(db_session, exploration, site)

        ctx = ExplorationDungeonAdapter(db_session, exploration)
        result = BranchResult()
        pending = run.flags.get("pending_fight")
        if pending is not None and pending.get("room_id") == room.id:
            # Push-on after a defeat: replay the recorded pack; never re-roll the original choice/check that led to
            # the failed branch.
            await fight_pack(ctx, [EnemySpec(**spec_dict) for spec_dict in pending["enemies"]], result)
            finale_paid = False
        else:
            finale_paid = await resolve_room(ctx, site, room, request.choice_id, result)
        outcome = result.to_outcome()
        await ctx.log_event(
            f"{site.name} — {room.name}: {outcome.text}",
            health_loss=result.damage_taken,
        )
        await auto_use_supplies(db_session, exploration)

        if not (result.dweller_died or result.defeated):
            flags = dict(run.flags)
            flags.pop("pending_fight", None)
            credited = flags.get("credited_rooms", [])
            if result.fought_enemies and room.id not in credited:
                exploration.enemies_encountered += len(result.fought_enemies)
                flags["credited_rooms"] = [*credited, room.id]
            run.flags = flags
        scene_cleared = (
            bool(run.flags.get("single_scene")) and not finale_paid and not result.defeated and not result.dweller_died
        )
        if result.dweller_died:
            run.status = ExpeditionRunStatus.DIED
            run.finished_at = utcnow()
        elif finale_paid:
            run.status = ExpeditionRunStatus.CLEARED
            run.finished_at = utcnow()
        elif result.defeated:
            # Defeat stops the pack: stay in the room, offer push-on/retreat.
            run.status = ExpeditionRunStatus.IN_ROOM
            flags = dict(run.flags)
            flags["pending_fight"] = {"room_id": room.id, "enemies": result.fought_enemies}
            run.flags = flags
        elif scene_cleared:
            run.status = ExpeditionRunStatus.CLEARED
            run.finished_at = utcnow()
        else:
            run.status = ExpeditionRunStatus.IN_ROOM
            run.room_cursor = min(run.room_cursor + 1, len(rooms) - 1)
        run = await _refresh_run(db_session, run)
        if run.status in CONSUMING_STATUSES:
            ctx.on_terminal()
        await db_session.commit()
        await notification_service.deliver_deferred_notifications(db_session)
        return build_view(
            exploration_id,
            site,
            run,
            exploration,
            outcome=outcome,
            finale_paid=finale_paid,
            defeated=result.defeated,
            dweller=dweller_obj,
        )

    async def _resolve_trivia_transaction(
        self,
        db_session: AsyncSession,
        exploration: Exploration,
        run: ExpeditionRun,
        site: SiteDefinition,
        room: SiteRoom,
        request: ExpeditionResolveRequest,
        dweller: Dweller,
    ) -> SiteRoomView:
        """Judge one trivia answer: a correct answer pays once, a wrong one starts the fight.

        The question was pinned in ``run.flags`` at entry, so a repeat or reconnect
        judges the same question and the same answer key. A cleared run has no open
        row, so a duplicate submission cannot pay the vault twice.
        """
        question = trivia_question(room, run)
        if question is None:
            raise ValidationException("This trivia encounter has no persisted question")
        if request.question_id is None:
            raise ValidationException("This room needs the current question id")
        if request.question_id != question.id:
            raise ResourceConflictException("This question has already advanced")
        if request.choice_id is None:
            raise ValidationException("This room needs an answer: pass choice_id")
        if request.choice_id not in {option.id for option in question.options}:
            raise ValidationException(f"Unknown answer {request.choice_id!r} for this question")

        ctx = ExplorationDungeonAdapter(db_session, exploration)
        result = BranchResult()
        raider = trivia_raider(room, run)
        correct = request.choice_id == question.correct_option_id
        cleared = False
        if correct:
            answered = trivia_answered(room, run) + 1
            run.flags = {
                **run.flags,
                "trivia_answered": {**run.flags.get("trivia_answered", {}), room.id: answered},
            }
            cleared = answered >= trivia_question_total(room, run)
            result.texts.insert(
                0,
                f"Correct answer — {raider.name} {raider.correct_line}."
                if raider is not None
                else "Correct answer — the raider hands over the toll stash.",
            )
            if cleared:
                await _require_payable(db_session, exploration, site)
                pay_reward_vault(ctx, site, full=True, result=result)
                run.status = ExpeditionRunStatus.CLEARED
                run.finished_at = utcnow()
                ctx.on_terminal()
            else:
                result.texts.append("Next question.")
        else:
            result.texts.append(
                f"Wrong answer — {raider.name} {raider.wrong_line}."
                if raider is not None
                else "Wrong answer — the raider attacks!"
            )
            combat = initial_combat(site)
            if raider is not None and combat["opponents"]:
                combat["opponents"][0]["name"] = raider.name
                combat["opponents"][0]["image_url"] = raider.alt_image_url or raider.image_url
            run.flags = {**run.flags, "combat": combat}

        outcome = result.to_outcome()
        await ctx.log_event(f"{site.name}: {outcome.text}")
        await auto_use_supplies(db_session, exploration)
        run = await _refresh_run(db_session, run)
        if cleared:
            vault = await crud.vault.get(db_session, exploration.vault_id)
            raider_name = raider.name if raider is not None else "the raider"
            await notification_service.create_and_send(
                db_session,
                vault.user_id,
                NotificationType.EXPLORATION_UPDATE,
                "Expedition site cleared",
                f"{dweller.first_name} answered {raider_name} and secured {site.name}. Rewards added to the expedition haul.",
                vault_id=exploration.vault_id,
                from_dweller_id=dweller.id,
                meta_data={"event": "site_cleared", "exploration_id": str(exploration.id), "site_id": site.id},
                commit=False,
            )
        await db_session.commit()
        await notification_service.deliver_deferred_notifications(db_session)
        return build_view(
            exploration.id,
            site,
            run,
            exploration,
            outcome=outcome,
            finale_paid=cleared,
            defeated=False,
            dweller=dweller,
        )

    async def _resolve_scene_combat_transaction(
        self,
        db_session: AsyncSession,
        exploration: Exploration,
        run: ExpeditionRun,
        site: SiteDefinition,
        dweller: Dweller,
        request: ExpeditionResolveRequest,
    ) -> SiteRoomView:
        """Own one locked combat turn, including the final reward/defeat and travel-clock update."""
        if request.choice_id is not None:
            raise ValidationException("Combat encounters do not accept a stat-check choice")
        if (
            await crud.expedition_run.get_consumed_for_exploration_site(
                db_session, exploration_id=exploration.id, site_id=site.id
            )
            is not None
        ):
            raise ValidationException(f"{site.name} is already spent for this journey")
        party = await _scene_party(db_session, exploration)
        current = run.flags.get("combat") or initial_combat(site, party)
        if request.expected_round is not None and request.expected_round != current["round"]:
            raise ResourceConflictException("Combat has advanced; refresh the encounter before attacking again")
        state, won, lost, damage = resolve_turn(
            current, party or dweller, use_skill=request.use_skill, fighter_id=request.fighter_id
        )
        members = party or [dweller]
        ctx = ExplorationDungeonAdapter(db_session, exploration)
        result = BranchResult(damage_taken=damage)
        if won:
            await _require_payable(db_session, exploration, site)
            pay_reward_vault(ctx, site, full=True, result=result)
            result.texts.insert(0, "Encounter won.")
            exploration.enemies_encountered += len(state["opponents"])
            run.status = ExpeditionRunStatus.CLEARED
        elif lost:
            run.status = ExpeditionRunStatus.DEFEATED
            subject = "The party" if len(members) > 1 else "The dweller"
            result.texts.append(
                f"Overpowered. {subject} escaped injured, without the site's supplies, and resumed travel."
            )
        else:
            result.texts.append("Combat continues.")
        run.flags = {**run.flags, "combat": state}
        db_session.add_all(members)
        if won or lost:
            run.finished_at = utcnow()
            ctx.on_terminal()
        # Flush the health mutation before the run row, all within this owner's transaction.
        await db_session.flush([*members, exploration])
        outcome = result.to_outcome()
        await ctx.log_event(f"{site.name}: {outcome.text}", health_loss=damage)
        run = await _refresh_run(db_session, run)
        if won:
            victor = "The party" if len(members) > 1 else dweller.first_name
            vault = await crud.vault.get(db_session, exploration.vault_id)
            await notification_service.create_and_send(
                db_session,
                vault.user_id,
                NotificationType.EXPLORATION_UPDATE,
                "Expedition site cleared",
                f"{victor} secured {site.name}. Rewards added to the expedition haul.",
                vault_id=exploration.vault_id,
                from_dweller_id=dweller.id,
                meta_data={"event": "site_cleared", "exploration_id": str(exploration.id), "site_id": site.id},
                commit=False,
            )
        await db_session.commit()
        await notification_service.deliver_deferred_notifications(db_session)
        return build_view(
            exploration.id,
            site,
            run,
            exploration,
            outcome=outcome,
            finale_paid=won,
            defeated=lost,
            party=party,
            dweller=dweller,
        )

    async def retreat_run(self, db_session: AsyncSession, exploration_id: UUID) -> SiteRoomView:
        """Abandon the run at a room boundary: room loot kept, finale forfeited."""
        exploration = await lock_exploration_with_vault_claim(db_session, exploration_id)
        if not exploration.is_in_progress():
            raise ValidationException("Expedition sites need an active exploration")
        run = await close_open_site_run(db_session, exploration_id)
        if run is None:
            raise ValidationException("No open expedition run for this exploration")
        site = data_loader.get_expedition_site(run.site_id)
        if site is None:
            raise ValidationException(f"Unknown expedition site: {run.site_id!r}")
        run = await _refresh_run(db_session, run)

        ctx = ExplorationDungeonAdapter(db_session, exploration)
        ctx.on_terminal()
        await ctx.log_event(f"Retreated from {site.name} with whatever was carried.")
        party = await _scene_party(db_session, exploration)
        dweller_obj = await dweller_crud.get(db_session, exploration.dweller_id)
        view = build_view(exploration_id, site, run, exploration, dweller=dweller_obj, party=party)
        await db_session.commit()
        return view


expedition_service = ExpeditionService()
