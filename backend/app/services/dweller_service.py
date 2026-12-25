"""General dweller business logic service."""

import logging
import random
from collections.abc import Mapping, Sequence
from typing import TYPE_CHECKING, Any, cast
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.ai_constants import JEV_PROFILE_OPERATION
from app.core.enums import (
    AgeGroupEnum,
    ContentProvenanceEnum,
    DwellerStatusEnum,
    RarityEnum,
    RoomTypeEnum,
)
from app.core.event_bus import GameEvent, event_bus
from app.core.game_config import game_config
from app.crud import training as training_crud
from app.crud.combat_zone import combat_zone_crud
from app.crud.dweller import determine_status_for_room
from app.crud.storage import storage as storage_crud
from app.models.dweller import Dweller
from app.models.room import Room
from app.models.storage import Storage
from app.options.appearance import (
    background_options,
    body_type_options,
    expression_options,
    eye_color_options,
    hair_color_options,
    haircuts,
    headgear_options,
    height_options,
    pose_options,
    skin_tone_options,
)
from app.options.factions import faction_restrictions
from app.options.races import STATE_OF_BEING_VALUES, RaceOption, is_ageless, race_of
from app.schemas.dweller import (
    DwellerAppearanceOptions,
    DwellerCreate,
    DwellerCreateCommonOverride,
    DwellerHealthRead,
    DwellerIdentityOptions,
    DwellerReadFull,
    DwellerReadWithRoomID,
    DwellerRosterFilters,
    DwellerUpdate,
    DwellerUpdateRequest,
    DwellerVisualAttributes,
)
from app.services.chat.guardrail import screen_input
from app.services.exploration.event_service import event_service
from app.services.exploration.journey_state import (
    close_open_site_run,
    delete_journey_team,
    restore_journey_dwellers,
)
from app.services.exploration.locking import lock_exploration_with_vault_claim
from app.services.leveling_service import leveling_service
from app.services.map import bio_registration
from app.services.resource_manager_service import compute_medical_capacity
from app.services.room_assignment_policy import (
    calculate_room_capacity,
    get_highest_special,
    validate_automatic_assignment,
    validate_room_assignment,
)
from app.services.training_service import training_service
from app.services.user_service import user_service
from app.utils.appearance_roll import complete_appearance
from app.utils.dweller_availability import DwellerAction, purposeful_action_error
from app.utils.dweller_lifecycle import is_permanently_dead
from app.utils.dwellers import elder_birth_threshold
from app.utils.exceptions import (
    ContentNoChangeException,
    FeatureDisabledException,
    InvalidVaultTransferException,
    NoLivingSpaceError,
    ResourceConflictException,
    ValidationException,
    VaultOperationException,
    ensure_found,
)
from app.utils.reward_delivery import persist_reward_change
from app.utils.time import utcnow

if TYPE_CHECKING:
    from app.services.map.bio_registration import _MapDwellerLike

logger = logging.getLogger(__name__)

#: Fields a player may write that end up as dweller prompt material.
PROFILE_TEXT_FIELDS = ("first_name", "last_name", "bio")

#: Every field ``update_player_dweller`` may write; everything else is loop/AI-produced game state.
_PLAYER_EDITABLE_FIELDS = frozenset(
    {
        "first_name",
        "last_name",
        "bio",
        "bio_entries",
        "visual_attributes",
        "image_url",
        "thumbnail_url",
        "room_id",
    }
)


async def _screen_player_profile(
    db_session: AsyncSession,
    *,
    user_id: UUID,
    data: dict[str, Any],
    age_group: AgeGroupEnum | str | None = None,
) -> None:
    """Judge player-written profile text before it becomes dweller prompt material.

    Covers the plain bio, its structured ``bio_entries`` (compiled into the prompt bio), and names.
    Fail-open and advisory like chat screening; a blocked verdict rejects the whole update so
    nothing is applied. Model-written bios bypass this path by calling ``update_dweller`` directly.
    """
    parts = [str(data[field]) for field in PROFILE_TEXT_FIELDS if data.get(field)]
    entries = data.get("bio_entries")
    if isinstance(entries, list):
        parts += [
            str(entry["text"]) for entry in entries if isinstance(entry, dict) and str(entry.get("text") or "").strip()
        ]
    if not parts:
        return
    verdict = await screen_input(
        db_session,
        user_id=user_id,
        text="\n".join(parts),
        # The stored age wins: a payload omitting age_group must not skip the minor gate on a child's bio.
        age_group=age_group if age_group is not None else data.get("age_group"),
        kind="dweller profile",
        usage=JEV_PROFILE_OPERATION,
    )
    if verdict.blocked:
        raise ValidationException(detail=verdict.reason or "Profile blocked by content screening.")


class DwellerService:
    """Service for general dweller operations that span multiple CRUD modules."""

    @staticmethod
    def _require_vault_id(dweller: Dweller) -> UUID:
        if dweller.vault_id is None:
            raise VaultOperationException(detail="Dweller is no longer in this vault")
        return dweller.vault_id

    async def _require_population_slot(self, db_session: AsyncSession, vault_id: UUID) -> None:
        """Atomically verify a free population slot (row-locks the vault).

        A plain read-then-insert race lets two concurrent creations both pass
        and overflow the vault; serializing on the vault row lock (the same
        primitive radio recruitment, breeding and rewards use) closes that.
        The lock is held until the caller's commit/rollback.
        """
        vault, population = await crud.vault.lock_population_for_update(db_session, vault_id)
        if crud.vault.population_limit_reached(vault.population_max, population):
            raise NoLivingSpaceError(f"Vault population capacity reached ({population}/{vault.population_max})")

    async def delete_dweller(self, db_session: AsyncSession, dweller_id: UUID, *, soft: bool = True) -> None:
        """Delete a dweller and close any in-progress journey in one transaction.

        A shared party journey closes for every member. Lock order vault -> exploration -> run before the dweller row,
        matching site-combat resolution so the two paths cannot deadlock.
        """
        explorations = await crud.exploration.get_in_progress_for_dwellers(db_session, [dweller_id])
        for exploration in sorted(explorations, key=lambda item: str(item.id)):
            locked = await lock_exploration_with_vault_claim(db_session, exploration.id)
            await close_open_site_run(db_session, locked.id)

        dweller = await crud.dweller.get_for_update(db_session, dweller_id, include_deleted=True)
        dweller = ensure_found(dweller, Dweller, dweller_id)
        if not soft and await combat_zone_crud.get_party_by_dweller(db_session, dweller_id) is not None:
            raise ResourceConflictException(
                "This dweller is in the Combat Zone party and must be replaced before permanent deletion."
            )

        for exploration in explorations:
            exploration.abandon()
            db_session.add(exploration)
            await restore_journey_dwellers(db_session, exploration)
            await delete_journey_team(db_session, exploration)

        await crud.dweller.delete(db_session, dweller_id, soft=soft, commit=False)
        await db_session.commit()
        for exploration in explorations:
            await event_service.publish_sse(exploration, "exploration_deleted", status=exploration.status)

    async def get_dweller(self, db_session: AsyncSession, dweller_id: UUID) -> Dweller:
        """Dweller by id; missing rows raise ResourceNotFoundException."""
        return await crud.dweller.get(db_session, dweller_id)

    async def injured_in_vault(
        self, db_session: AsyncSession, vault_id: UUID, ids: set[UUID]
    ) -> dict[UUID, DwellerHealthRead]:
        """Current health for living residents below their radiation- and pet-adjusted ceiling."""
        if not ids:
            return {}
        roster = await crud.dweller.get_by_ids_in_vault(db_session, list(ids), vault_id)
        return {
            dweller.id: DwellerHealthRead.model_validate(dweller, from_attributes=True)
            for dweller in roster
            if not dweller.is_dead and 0 < dweller.health < dweller.effective_max_health
        }

    async def get_including_deleted(self, db_session: AsyncSession, dweller_id: UUID) -> Dweller:
        """Load a dweller even when soft-deleted; restore and exit decisions act on those."""
        return await crud.dweller.get(db_session, dweller_id, include_deleted=True)

    async def soft_delete_dweller(self, db_session: AsyncSession, dweller_id: UUID) -> Dweller:
        """Soft-delete for this HTTP entry point; journeys stay open (delete_dweller closes them)."""
        dweller = await crud.dweller.soft_delete(db_session, dweller_id, commit=False)
        await db_session.commit()
        await db_session.refresh(dweller)
        return dweller

    async def restore_dweller(self, db_session: AsyncSession, dweller_id: UUID) -> Dweller:
        """Bring a soft-deleted dweller back, if the vault still has a bed for them."""
        removed = await crud.dweller.get(db_session, dweller_id, include_deleted=True)
        if removed.is_deleted and removed.vault_id is not None and not is_permanently_dead(removed):
            await self._require_population_slot(db_session, removed.vault_id)
        dweller = await crud.dweller.restore(db_session, dweller_id, commit=False)
        await db_session.commit()
        await db_session.refresh(dweller)
        return dweller

    def get_identity_options(self) -> DwellerIdentityOptions:
        factions_by_race = (
            {}
            if not game_config.features.faction_mechanics
            else {
                race.value: [faction.value for faction in factions] for race, factions in faction_restrictions.items()
            }
        )
        return DwellerIdentityOptions(
            races=[race.value for race in RaceOption],
            factions_by_race=factions_by_race,
            states_by_race={race.value: states for race, states in STATE_OF_BEING_VALUES.items()},
        )

    def get_appearance_options(self) -> DwellerAppearanceOptions:
        return DwellerAppearanceOptions(
            skin_tones_by_race={race.value: tones for race, tones in skin_tone_options.items()},
            builds_by_race={race.value: builds for race, builds in body_type_options.items()},
            haircuts_by_race={race.value: cuts for race, cuts in haircuts.items()},
            headgear_by_race={race.value: gear for race, gear in headgear_options.items()},
            expressions=list(expression_options),
            poses=pose_options,
            backgrounds=background_options,
            heights=height_options,
            eye_colors=eye_color_options,
            hair_colors=hair_color_options,
        )

    async def create_dweller(
        self,
        db_session: AsyncSession,
        obj_in: DwellerCreate,
        *,
        commit: bool = True,
        content_provenance: ContentProvenanceEnum = ContentProvenanceEnum.PLAYER_EDITED,
        enforce_capacity: bool = True,
    ) -> Dweller:
        """Create a dweller and record the overseer's lifetime total.

        content_provenance defaults to private/player-authored; generators pass GENERATED, templates CURATED so
        backfills can exclude them. enforce_capacity=False is for vault bootstrap only. commit=False callers own the
        commit and must emit DWELLER_ADDED themselves after committing.
        """
        vault_id = obj_in.vault_id
        if vault_id is not None and enforce_capacity:
            await self._require_population_slot(db_session, vault_id)
        obj_in = obj_in.model_copy(update={"visual_attributes": complete_appearance(obj_in.model_dump())})
        dweller = await crud.dweller.create(db_session, obj_in, commit=False)
        dweller.content_provenance = content_provenance
        if commit:
            await db_session.commit()
            await db_session.refresh(dweller)
        vault_id = self._require_vault_id(dweller)
        await user_service.record_vault_statistic(db_session, vault_id, "total_dwellers_created", commit=commit)
        if commit:
            await event_bus.emit(GameEvent.DWELLER_ADDED, vault_id, {"dweller_id": str(dweller.id)})
        return dweller

    async def create_random_dweller(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        obj_in: DwellerCreateCommonOverride | None = None,
        seed: int | None = None,
        rarity: RarityEnum = RarityEnum.COMMON,
        register_bio_places: bool = True,
        enforce_capacity: bool = True,
        *,
        commit: bool = True,
        race: RaceOption | None = None,
    ) -> Dweller:
        """Create a random dweller, recording the overseer's total and registering bio places.

        Callers composing their OWN bio (e.g. pregen_service) pass ``register_bio_places=False``.
        Vault-bootstrap callers (seeding, pregen) pass ``enforce_capacity=False``. ``commit=False``
        callers own the commit and emit DWELLER_ADDED themselves after committing.
        """
        if enforce_capacity:
            await self._require_population_slot(db_session, vault_id)
        payload = await crud.dweller.prepare_random_dweller(
            db_session, vault_id, obj_in, seed=seed, rarity=rarity, race=race
        )
        payload["visual_attributes"] = complete_appearance(payload, random.Random(seed))
        return await self._persist_registered_dweller(db_session, vault_id, payload, register_bio_places, commit=commit)

    async def create_dweller_from_template(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        template_id: str,
        overrides: Mapping[str, Any] | None = None,
        enforce_capacity: bool = True,
        *,
        commit: bool = True,
    ) -> Dweller:
        """Instantiate a dweller from a named template, recording the overseer's total and bio places."""
        if enforce_capacity:
            await self._require_population_slot(db_session, vault_id)
        payload = await crud.dweller.prepare_template_dweller(db_session, vault_id, template_id, overrides=overrides)
        dweller = await self._persist_registered_dweller(
            db_session, vault_id, payload, register_bio_places=True, commit=commit
        )
        from app.services.family.known_relations import reconcile_known_parent_links

        await reconcile_known_parent_links(db_session, vault_id, template_id, commit=commit)
        return dweller

    async def _persist_registered_dweller(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        payload: dict[str, Any],
        register_bio_places: bool,
        *,
        commit: bool = True,
    ) -> Dweller:
        from app.services.bio_service import make_entry

        payload["visual_attributes"] = complete_appearance(payload)
        bio_places = payload.pop("_bio_places", None)
        if payload.get("bio") and not payload.get("bio_entries"):
            payload["bio_entries"] = [make_entry("template", payload["bio"])]
        dweller = await crud.dweller.persist_new_dweller(db_session, vault_id, payload, commit=commit)
        await user_service.record_vault_statistic(db_session, vault_id, "total_dwellers_created", commit=commit)
        if commit:
            await event_bus.emit(GameEvent.DWELLER_ADDED, vault_id, {"dweller_id": str(dweller.id)})
        if bio_places and register_bio_places:
            origin, visited = bio_places
            await bio_registration.register_bio_places(
                db_session,
                cast("_MapDwellerLike", dweller),
                origin_place=origin or "",
                visited_places=visited,
                commit=commit,
            )
        return dweller

    async def add_experience(
        self, db_session: AsyncSession, dweller_obj: Dweller, amount: int, *, commit: bool = True
    ) -> Dweller:
        old_level = dweller_obj.level
        dweller_obj.experience += amount
        await leveling_service.check_level_up(db_session, dweller_obj, commit=False)
        if commit:
            await persist_reward_change(db_session, dweller_obj, refresh=True)
        else:
            db_session.add(dweller_obj)
            await db_session.flush()

        if dweller_obj.level > old_level:
            await leveling_service.settle_level_up(
                db_session,
                dweller_obj,
                old_level=old_level,
                levels_gained=dweller_obj.level - old_level,
                commit=commit,
                stage_notification=not commit,
            )

        return dweller_obj

    async def list_vault_dwellers(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        *,
        skip: int = 0,
        limit: int = 100,
        filters: DwellerRosterFilters | None = None,
    ) -> Sequence[Dweller]:
        """The vault roster query.

        Identity filters are enum-typed at the boundary and translated to the stored
        ``visual_attributes`` values here, so the endpoint stays transport-only.
        """
        filters = filters or DwellerRosterFilters()
        if filters.faction is not None and not game_config.features.faction_mechanics:
            raise FeatureDisabledException("Faction filtering is disabled while the faction switch is off.")
        return await crud.dweller.get_multi_by_vault(
            db_session=db_session,
            vault_id=vault_id,
            skip=skip,
            limit=limit,
            status=filters.status,
            focus=filters.focus,
            age_group=filters.age_group,
            gender=filters.gender,
            rarity=filters.rarity,
            search=filters.search,
            race=filters.race.value if filters.race else None,
            faction=filters.faction.value if filters.faction else None,
            sort_by=filters.sort_by,
            order=filters.order,
        )

    async def list_all_dwellers(
        self, db_session: AsyncSession, *, skip: int = 0, limit: int = 100
    ) -> Sequence[Dweller]:
        """Unrestricted roster behind the superuser list endpoint."""
        return await crud.dweller.get_multi(db_session=db_session, skip=skip, limit=limit)

    async def get_full_info(self, db_session: AsyncSession, dweller_id: UUID) -> DwellerReadFull:
        """Dweller with its equipment graph for a full read."""
        return await crud.dweller.get_full_info(db_session, dweller_id)

    async def list_dead_dwellers(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        *,
        include_permanent: bool = False,
        skip: int = 0,
        limit: int = 100,
    ) -> Sequence[Dweller]:
        return await crud.dweller.get_dead_dwellers(
            db_session, vault_id, include_permanent=include_permanent, skip=skip, limit=limit
        )

    async def list_graveyard(
        self, db_session: AsyncSession, vault_id: UUID, *, skip: int = 0, limit: int = 100
    ) -> Sequence[Dweller]:
        return await crud.dweller.get_graveyard(db_session, vault_id, skip=skip, limit=limit)

    async def list_deleted_dwellers(
        self, db_session: AsyncSession, vault_id: UUID, *, skip: int = 0, limit: int = 100
    ) -> Sequence[Dweller]:
        return await crud.dweller.get_deleted_by_vault(db_session, vault_id, skip=skip, limit=limit)

    @staticmethod
    def _merge_player_visual_attributes(
        stored: Mapping[str, Any] | None, incoming: Mapping[str, Any]
    ) -> dict[str, Any]:
        """Merge an appearance edit over the stored JSONB, dropping identity keys a race change orphans."""
        current = dict(stored or {})
        merged = {**current, **incoming}
        if "race" in incoming and incoming["race"] != current.get("race"):
            # A faction or state carried over from the old race can be invalid for the new one. The
            # old whole-object replacement dropped them; keep that behavior for identity only.
            if "faction" not in incoming:
                merged.pop("faction", None)
            if "state_of_being" not in incoming:
                merged.pop("state_of_being", None)
        return merged

    async def update_player_dweller(
        self,
        db_session: AsyncSession,
        dweller_id: UUID,
        dweller_data: DwellerUpdate | DwellerUpdateRequest | dict[str, Any],
        *,
        user_id: UUID,
    ) -> Any:
        """Apply a player edit: screen player-written text, then update.

        The single entry point for player-editable fields, so name/bio screening cannot be
        enforced on one endpoint only — the same reason chat screening lives at a shared boundary.
        """
        data = dweller_data if isinstance(dweller_data, dict) else dweller_data.model_dump(exclude_unset=True)
        system_written = set(data) - _PLAYER_EDITABLE_FIELDS
        if system_written:
            # The request schema already forbids these, but in-process callers pass DwellerUpdate/dicts, which
            # carry level/experience/status. Progression must not ride in through that door either.
            raise ValidationException(
                detail=f"Fields are system-written and cannot be edited: {', '.join(sorted(system_written))}"
            )
        if "visual_attributes" in data:
            attributes = data["visual_attributes"]
            if not isinstance(attributes, dict):
                raise ValidationException(detail="Visual attributes must be an object.")
            if "progression" in attributes:
                raise ValidationException(detail="Visual attribute progression is system-written.")

        stored = await crud.dweller.get(db_session, dweller_id)
        if "visual_attributes" in data:
            try:
                normalized = DwellerVisualAttributes.model_validate(attributes).model_dump(exclude_unset=True)
                if "race" in normalized or "faction" in normalized:
                    DwellerVisualAttributes.model_validate(
                        self._merge_player_visual_attributes(stored.visual_attributes, normalized)
                    )
            except ValueError as exc:
                raise ValidationException(detail=f"Invalid visual attributes: {exc}") from exc
            data["visual_attributes"] = normalized

        await _screen_player_profile(
            db_session, user_id=user_id, data=data, age_group=stored.age_group if stored is not None else None
        )
        return await self.update_dweller(
            db_session, dweller_id, data, merge_player_visual_attributes="visual_attributes" in data
        )

    async def update_dweller(
        self,
        db_session: AsyncSession,
        dweller_id: UUID,
        dweller_data: DwellerUpdate | DwellerUpdateRequest | dict[str, Any],
        *,
        merge_player_visual_attributes: bool = False,
        commit: bool = True,
    ) -> Any:
        """Update a dweller, computing room-based status automatically from the target room's category."""
        data = dweller_data if isinstance(dweller_data, dict) else dweller_data.model_dump(exclude_unset=True)
        room_id = data.get("room_id")
        name_fields = ("first_name", "last_name")
        existing: Dweller | None = None
        if "room_id" in data or any(field in data for field in name_fields):
            existing = await crud.dweller.get(db_session, dweller_id)
        name_changed = existing is not None and any(
            field in data and data[field] != getattr(existing, field) for field in name_fields
        )
        room_changed = "room_id" in data and existing is not None and room_id != existing.room_id

        if room_changed:
            from app.services.combat.arena_service import arena_service

            # Arena state is locked before the dweller: match startup takes those locks in this
            # order, and the staged training cancel below also writes the dweller row.
            await arena_service.clear_fighter_slots_for_dweller(db_session, dweller_id, commit=False)

        if room_changed:
            active_training = await training_crud.training.get_active_by_dweller(db_session, dweller_id)
            if active_training:
                await training_service.cancel_training(db_session, active_training.id, dweller=existing, commit=False)

        # An unchanged posting must preserve the active match's busy status.
        if room_changed:
            if room_id is None:
                data["status"] = determine_status_for_room(None)
            else:
                room_obj = await crud.room.get(db_session, room_id)
                room_obj = ensure_found(room_obj, Room, identifier=room_id)
                data["status"] = determine_status_for_room(room_obj.category, room_obj.name)

        update: DwellerUpdate | dict[str, Any] = DwellerUpdate(**data)
        previous_race = None
        if merge_player_visual_attributes:
            # Lock at the last moment: the room/training/arena steps above may commit or take other
            # rows, and moderation has finished. This serializes the read-merge-write on PostgreSQL.
            update_data = update.model_dump(exclude_unset=True)
            incoming = update_data.get("visual_attributes")
            if incoming is not None:
                locked = ensure_found(
                    await crud.dweller.get_for_update(db_session, dweller_id), Dweller, identifier=dweller_id
                )
                previous_race = race_of(locked)
                merged = self._merge_player_visual_attributes(locked.visual_attributes, incoming)
                if "race" in incoming or "faction" in incoming:
                    try:
                        DwellerVisualAttributes.model_validate(merged)
                    except ValueError as exc:
                        raise ValidationException(detail=f"Invalid visual attributes: {exc}") from exc
                update_data["visual_attributes"] = merged
                update = update_data
        updated = await crud.dweller.update(db_session, dweller_id, update, commit=False)
        if name_changed:
            updated.content_provenance = ContentProvenanceEnum.PLAYER_EDITED

        if "visual_attributes" in data:
            if is_ageless(race_of(updated)):
                if not merge_player_visual_attributes or race_of(updated) != previous_race:
                    if updated.age_group == AgeGroupEnum.ELDER:
                        updated.age_group = AgeGroupEnum.ADULT
                    updated.radiation = 0
                    if updated.radaway > 0:
                        vault_id = self._require_vault_id(updated)
                        storage = await storage_crud.get_by_vault_for_update(db_session, vault_id)
                        if storage is None:
                            storage = Storage(vault_id=vault_id)
                        # The tick clamps storage to capacity and reports the cut as negative production, so
                        # only what fits may leave the dweller; the rest stays carried.
                        rooms = await crud.room.get_all_by_vault(db_session, vault_id)
                        free = max(0, compute_medical_capacity(rooms)["radaway"] - storage.radaway)
                        moved = min(updated.radaway, free)
                        if moved:
                            storage.radaway += moved
                            updated.radaway -= moved
                        db_session.add(storage)
            elif updated.age_group in (AgeGroupEnum.ADULT, AgeGroupEnum.ELDER):
                updated.age_group = (
                    AgeGroupEnum.ELDER
                    if updated.birth_date is not None
                    and updated.birth_date <= elder_birth_threshold(utcnow(), updated.rarity)
                    else AgeGroupEnum.ADULT
                )
            db_session.add(updated)

        if commit:
            await db_session.commit()
        else:
            await db_session.flush()
        return updated

    async def move_to_room(
        self, db_session: AsyncSession, dweller_id: UUID, room_id: UUID, *, commit: bool = True
    ) -> DwellerReadWithRoomID:
        dweller_obj = await crud.dweller.get_for_update(db_session, dweller_id)
        dweller_obj = ensure_found(dweller_obj, Dweller, identifier=dweller_id)

        if dweller_obj.status == DwellerStatusEnum.EXPLORING:
            raise ResourceConflictException(detail="Dweller is exploring and cannot be assigned to a room")
        if dweller_obj.status == DwellerStatusEnum.RAIDING:
            raise ResourceConflictException(detail="Dweller is raiding and cannot be assigned to a room")

        if dweller_obj.room_id == room_id:
            raise ResourceConflictException(detail="Dweller is already in the room")

        old_room_id = dweller_obj.room_id
        room_obj = await crud.room.get(db_session, room_id)

        if dweller_obj.vault_id != room_obj.vault_id:
            raise InvalidVaultTransferException

        await validate_room_assignment(db_session, dweller_obj, room_obj)

        # An adult posted to a training room trains: every path (drag, modal, chat, returns) gets a session, and a
        # room that cannot take them refuses before anything is staged. Children apprentice instead.
        trains = room_obj.category == RoomTypeEnum.TRAINING and dweller_obj.is_mature
        if trains and (
            refusal := purposeful_action_error(dweller_obj, DwellerAction.TRAIN)
            or await training_service.room_refusal(db_session, dweller_obj, room_obj)
        ):
            raise ResourceConflictException(detail=refusal)
        if active_training := await training_crud.training.get_active_by_dweller(db_session, dweller_id):
            await training_service.cancel_training(db_session, active_training.id, dweller=dweller_obj, commit=False)

        # Work assignment never changes population: the dweller is already counted, assigned or not. No capacity gate
        # here.

        new_status = determine_status_for_room(room_obj.category, room_obj.name)

        apprenticeship_update = (
            {"apprentice_stat": room_obj.ability, "apprentice_started_at": utcnow()}
            if not dweller_obj.is_mature
            else {"apprentice_stat": None, "apprentice_started_at": None, "apprentice_stat_gains": {}}
        )
        # Leaving an arena room must clear the stale fighter slot, or later fighter picks get rejected.
        if old_room_id is not None:
            from app.services.combat.arena_service import arena_service

            await arena_service.clear_fighter_slots_for_dweller(db_session, dweller_id, commit=False)

        dweller_obj = await crud.dweller.update(
            db_session, dweller_id, {"room_id": room_id, "status": new_status, **apprenticeship_update}, commit=False
        )
        if trains:
            await training_service.start_training(db_session, dweller_id, room_id, commit=False)
            dweller_obj = await crud.dweller.get(db_session, dweller_id)

        if commit:
            await db_session.commit()
            await self.publish_room_assignment(dweller_obj, room_obj)
        else:
            await db_session.flush()
        return DwellerReadWithRoomID.model_validate(dweller_obj)

    async def publish_room_assignment(self, dweller_obj: Dweller, room_obj: Room) -> None:
        """Deliver progression only after the transaction owning the move commits."""
        await event_bus.emit(
            GameEvent.DWELLER_ASSIGNED,
            self._require_vault_id(dweller_obj),
            {"dweller_id": str(dweller_obj.id), "room_type": room_obj.name},
        )

        if room_obj.ability and get_highest_special(dweller_obj) == room_obj.ability:
            await event_bus.emit(
                GameEvent.DWELLER_ASSIGNED_CORRECTLY,
                self._require_vault_id(dweller_obj),
                {"dweller_id": str(dweller_obj.id), "room_type": room_obj.name, "is_correct": True},
            )

    async def auto_assign_to_best_room(self, db_session: AsyncSession, dweller_id: UUID) -> DwellerReadWithRoomID:
        """Auto-assign dweller to the best matching production room based on their highest SPECIAL stat."""
        dweller_obj = await crud.dweller.get(db_session, dweller_id)
        validate_automatic_assignment(dweller_obj)

        best_stat = get_highest_special(dweller_obj)

        production_rooms = await crud.room.get_by_category(
            db_session, self._require_vault_id(dweller_obj), RoomTypeEnum.PRODUCTION
        )
        matching_rooms = [room for room in production_rooms if room.ability == best_stat]

        if not matching_rooms:
            raise ResourceConflictException(
                detail=f"No production rooms found matching {best_stat.value} stat in this vault"
            )

        if dweller_obj.room_id:
            current_room = await crud.room.get(db_session, dweller_obj.room_id)
            if current_room.category == RoomTypeEnum.PRODUCTION and current_room.ability == best_stat:
                raise ContentNoChangeException(
                    detail=f"Dweller is already assigned to the best matching room ({current_room.name})"
                )

        # Find room with available capacity (based on room size): 2 dwellers per 3 size units
        best_room = None
        for room in matching_rooms:
            dweller_count = await crud.dweller.count_in_room(db_session, room.id, include_apprentices=False)
            if dweller_count < calculate_room_capacity(room.size):
                best_room = room
                break

        if not best_room:
            raise ResourceConflictException(detail=f"All {best_stat.value} production rooms are at full capacity")

        return await self.move_to_room(db_session, dweller_id, best_room.id)


dweller_service = DwellerService()
