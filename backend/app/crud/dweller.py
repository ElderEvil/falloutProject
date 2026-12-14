import random
from collections.abc import Mapping, Sequence
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import Float, Row, String, case, cast, exists, func, literal, union_all, update
from sqlalchemy.orm import joinedload, selectinload
from sqlmodel import and_, col, or_, select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import (
    ADULT_AGE_GROUPS,
    AWAY_STATUSES,
    AgeGroupEnum,
    AvailabilityEnum,
    ContentProvenanceEnum,
    DwellerRosterFocus,
    DwellerStatusEnum,
    GenderEnum,
    LifecycleEnum,
    RaceEnum,
    RarityEnum,
    RoomTypeEnum,
)
from app.core.game_config import game_config
from app.crud.base import CRUDBase
from app.models.dweller import Dweller
from app.models.pet import Pet
from app.models.room import Room
from app.models.vault import Vault
from app.models.world_location import DwellerLocation
from app.options.pet_modifiers import PET_EFFECT_BY_NAME
from app.schemas.dweller import (
    DwellerCreate,
    DwellerCreateCommonOverride,
    DwellerReadFull,
    DwellerTemplate,
    DwellerUpdate,
)
from app.services.room_assignment_policy import adult_assignment_conditions
from app.utils.dweller_generation import create_dweller_from_template, create_random_common_dweller
from app.utils.dweller_lifecycle import (
    excluded_from_public_offers_conditions,
    graveyard_conditions,
    not_memorial_conditions,
    pool_eligible_conditions,
)
from app.utils.dwellers import clamp_level_for_rarity, level_progress
from app.utils.exceptions import ResourceConflictException, ensure_found
from app.utils.static_data import game_data_store
from app.utils.time import utcnow

#: Eager-load weapon/outfit — the shared baseline; callers that need pets add selectinload(Dweller.pet).
_WEAPON_OUTFIT_LOADS = (
    selectinload(Dweller.weapon),
    selectinload(Dweller.outfit),
)
#: Mirror of the frontend needs-care threshold.
NEEDS_CARE_HEALTH_PERCENT = 50


def determine_status_for_room(room_category: RoomTypeEnum | None, room_name: str | None = None) -> DwellerStatusEnum:
    """Determine the dweller status for a room category (None when unassigning)."""
    if room_category is None:
        return DwellerStatusEnum.IDLE
    if room_category == RoomTypeEnum.TRAINING:
        return DwellerStatusEnum.TRAINING
    if room_category == RoomTypeEnum.ARENA:
        return DwellerStatusEnum.IDLE
    if room_category == RoomTypeEnum.CAPACITY and "living" in (room_name or "").lower():
        return DwellerStatusEnum.RESTING
    # Default to WORKING for PRODUCTION, CAPACITY, CRAFTING, MISC, QUESTS, THEME
    return DwellerStatusEnum.WORKING


class CRUDDweller(CRUDBase[Dweller, DwellerCreate, DwellerUpdate]):
    def _living_conditions(self, vault_id: UUID | None = None) -> list[Any]:
        """WHERE predicates for non-deleted, non-dead dwellers, optionally vault-scoped."""
        if vault_id is None:
            return [~self.model.is_deleted, ~self.model.is_dead]
        return [self.model.vault_id == vault_id, ~self.model.is_deleted, ~self.model.is_dead]

    def _vault_query(self, vault_id: UUID, *conditions: Any) -> Any:
        """Start a vault-scoped dweller SELECT; callers chain filters/options as needed."""
        return select(self.model).where(self.model.vault_id == vault_id, *conditions)

    async def get(self, db_session: AsyncSession, id: UUID, include_deleted: bool = False) -> Dweller:
        """Override to eager load weapon, outfit and pet relationships."""
        query = (
            select(self.model)
            .where(self.model.id == id)
            .options(
                selectinload(Dweller.vault),
                selectinload(Dweller.room),
                *_WEAPON_OUTFIT_LOADS,
                selectinload(Dweller.pet),
            )
        )

        if not include_deleted:
            query = query.where(~self.model.is_deleted)

        response = await db_session.execute(query)
        db_obj = response.scalar_one_or_none()
        return ensure_found(db_obj, self.model, identifier=id)

    async def get_ancestry_rows(self, db_session: AsyncSession, dweller_ids: Sequence[UUID]) -> list[tuple]:
        """Parent links for dweller_ids: (id, vault_id, parent_1_id, parent_2_id, is_deleted).

        Generation counting walks only these, so no relationship loads are needed.
        """
        if not dweller_ids:
            return []
        query = select(
            self.model.id,
            self.model.vault_id,
            self.model.parent_1_id,
            self.model.parent_2_id,
            self.model.is_deleted,
        ).where(self.model.id.in_(dweller_ids))
        return [tuple(row) for row in (await db_session.execute(query)).all()]

    async def get_many_with_relations(self, db_session: AsyncSession, dweller_ids: Sequence[UUID]) -> list[Dweller]:
        """Live dwellers among dweller_ids with the detail graph eager-loaded.

        One query per relationship regardless of id count, so rendering N relatives costs the
        same as rendering one.
        """
        if not dweller_ids:
            return []
        query = (
            select(self.model)
            .where(self.model.id.in_(dweller_ids), ~self.model.is_deleted)
            .options(
                selectinload(Dweller.vault),
                selectinload(Dweller.room),
                *_WEAPON_OUTFIT_LOADS,
                selectinload(Dweller.pet),
            )
        )
        return list((await db_session.execute(query)).scalars().all())

    async def get_with_equipment(self, db_session: AsyncSession, dweller_id: UUID) -> Dweller | None:
        """One dweller with weapon, outfit and pet eager-loaded, or None when absent (live combat
        reads must not raise on a missing row).
        """
        query = (
            select(self.model)
            .where(self.model.id == dweller_id)
            .options(*_WEAPON_OUTFIT_LOADS, selectinload(Dweller.pet))
        )
        result = await db_session.execute(query)
        return result.scalar_one_or_none()

    async def has_other_apprentice(self, db_session: AsyncSession, *, room_id: UUID, exclude_dweller_id: UUID) -> bool:
        query = select(self.model.id).where(
            self.model.room_id == room_id,
            self.model.id != exclude_dweller_id,
            self.model.apprentice_started_at.is_not(None),
            ~self.model.is_deleted,
        )
        response = await db_session.execute(query)
        return response.scalars().first() is not None

    async def get_multi(
        self, db_session: AsyncSession, skip: int = 0, limit: int = 100, include_deleted: bool = False
    ) -> Sequence[Dweller]:
        """Override to eager load weapon, outfit and pet (needed for weapon_type, combat_power and pet bonuses)."""
        query = (
            select(self.model)
            .offset(skip)
            .limit(limit)
            .order_by(self.model.id)
            .options(*_WEAPON_OUTFIT_LOADS, selectinload(Dweller.pet))
        )
        if not include_deleted:
            query = query.where(~self.model.is_deleted)
        response = await db_session.execute(query)
        return response.scalars().all()

    async def get_all_by_vault(self, db_session: AsyncSession, vault_id: UUID) -> Sequence[Dweller]:
        """Every dweller in a vault. Vault population reaches 200, so the 100-row default page is not a roster."""
        page = 200
        dwellers: list[Dweller] = []
        skip = 0
        while True:
            batch = await self.get_multi_by_vault(db_session, vault_id=vault_id, skip=skip, limit=page)
            dwellers.extend(batch)
            if len(batch) < page:
                return dwellers
            skip += page

    async def get_multi_by_vault(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        skip: int = 0,
        limit: int = 100,
        status: DwellerStatusEnum | None = None,
        focus: DwellerRosterFocus | None = None,
        age_group: AgeGroupEnum | None = None,
        gender: GenderEnum | None = None,
        rarity: RarityEnum | None = None,
        search: str | None = None,
        race: str | None = None,
        faction: str | None = None,
        sort_by: str = "created_at",
        order: str = "desc",
        include_deleted: bool = False,
    ) -> Sequence[Dweller]:
        query = self._vault_query(vault_id)

        if not include_deleted:
            query = query.where(~self.model.is_deleted)

        care_health_ratio = None
        if focus is not None:
            query = query.where(
                ~self.model.is_deleted, ~self.model.is_dead, self.model.status != DwellerStatusEnum.DEAD
            )
            if focus == DwellerRosterFocus.LOW_HAPPINESS:
                query = query.where(self.model.happiness < 50)
            else:
                pet_health_bonus = case(
                    {name: effect.max_health for name, effect in PET_EFFECT_BY_NAME.items() if effect.max_health},
                    value=func.lower(func.trim(Pet.name)),
                    else_=0,
                )
                equipped_bonus = func.coalesce(
                    select(pet_health_bonus).where(Pet.dweller_id == self.model.id).limit(1).scalar_subquery(), 0
                )
                health_ceiling = self.model.max_health + equipped_bonus - self.model.radiation
                effective_max_health = case((health_ceiling > 1, health_ceiling), else_=1)
                care_health_ratio = cast(self.model.health, Float) / effective_max_health
                query = query.where(
                    or_(
                        self.model.radiation > 0,
                        self.model.health * 100 < effective_max_health * NEEDS_CARE_HEALTH_PERCENT,
                    )
                )

        if status:
            query = query.where(self.model.status == status)

        if age_group:
            query = query.where(self.model.age_group == age_group)

        if gender:
            query = query.where(self.model.gender == gender)

        if rarity is not None:
            query = query.where(self.model.rarity == rarity)

        # Race and faction live in the visual_attributes JSONB, so filter through the column.
        identity_attrs = self.model.__table__.c.visual_attributes
        if race:
            query = query.where(identity_attrs["race"].as_string() == race)
        if faction:
            query = query.where(identity_attrs["faction"].as_string() == faction)

        if search:
            search_pattern = f"%{search}%"
            query = query.where(
                (self.model.first_name.ilike(search_pattern)) | (self.model.last_name.ilike(search_pattern))
            )

        if sort_by == "health" and care_health_ratio is not None:
            sort_column = care_health_ratio
            if order.lower() == "asc":
                query = query.order_by(sort_column.asc(), self.model.id.asc())
            else:
                query = query.order_by(sort_column.desc(), self.model.id.asc())
        elif sort_by == "name":
            if order.lower() == "asc":
                query = query.order_by(self.model.first_name.asc(), self.model.last_name.asc())
            else:
                query = query.order_by(self.model.first_name.desc(), self.model.last_name.desc())
        elif hasattr(self.model, sort_by):
            sort_column = getattr(self.model, sort_by)
            query = query.order_by(sort_column.asc()) if order.lower() == "asc" else query.order_by(sort_column.desc())

        query = query.offset(skip).limit(limit).options(*_WEAPON_OUTFIT_LOADS, selectinload(Dweller.pet))
        response = await db_session.execute(query)
        return response.scalars().all()

    async def get_by_room(
        self, db_session: AsyncSession, room_id: UUID, *, with_equipment: bool = False
    ) -> Sequence[Dweller]:
        """Dwellers assigned to one room, excluding soft-deleted."""
        query = select(self.model).where(self.model.room_id == room_id, ~self.model.is_deleted)
        if with_equipment:
            query = query.options(*_WEAPON_OUTFIT_LOADS, selectinload(Dweller.pet))
        return (await db_session.execute(query)).scalars().all()

    async def reassign_dwellers_between_rooms(
        self,
        db_session: AsyncSession,
        *,
        vault_id: UUID,
        from_room_ids: list[UUID],
        to_room_id: UUID,
    ) -> int:
        if not from_room_ids:
            return 0
        dwellers = await self.get_by_room_ids(db_session, vault_id=vault_id, room_ids=from_room_ids)
        for dweller in dwellers:
            dweller.room_id = to_room_id
            db_session.add(dweller)
        return len(dwellers)

    async def get_aging_youth(
        self, db_session: AsyncSession, vault_id: UUID, age_group: AgeGroupEnum, born_before: datetime
    ) -> Sequence[Dweller]:
        """Dwellers of one young age group born before the threshold (ready to age up)."""
        query = (
            select(self.model)
            .where(self.model.vault_id == vault_id)
            .where(self.model.age_group == age_group)
            .where(self.model.birth_date.is_not(None))
            .where(self.model.birth_date <= born_before)
        )
        return list((await db_session.execute(query)).scalars().all())

    async def get_children_of(
        self, db_session: AsyncSession, *, vault_id: UUID, parent_ids: Sequence[UUID], exclude_id: UUID | None = None
    ) -> Sequence[Dweller]:
        """Live dwellers in a vault whose parent_1 or parent_2 is one of the given ids."""
        query = (
            select(self.model)
            .where(*self._living_conditions(vault_id))
            .where(or_(self.model.parent_1_id.in_(parent_ids), self.model.parent_2_id.in_(parent_ids)))
        )
        if exclude_id is not None:
            query = query.where(self.model.id != exclude_id)
        return list((await db_session.execute(query)).scalars().all())

    async def get_reciprocal_partners(
        self, db_session: AsyncSession, vault_id: UUID, dweller_id: UUID
    ) -> Sequence[Dweller]:
        """Live dwellers in a vault whose partner_id points at this dweller."""
        query = select(self.model).where(*self._living_conditions(vault_id)).where(self.model.partner_id == dweller_id)
        return list((await db_session.execute(query)).scalars().all())

    async def count_death_stats(self, db_session: AsyncSession, vault_ids: Sequence[UUID]) -> tuple[int, int]:
        """(revivable, permanently_dead) dead-dweller counts across the given vaults."""
        revivable_query = (
            select(self.model)
            .where(self.model.vault_id.in_(vault_ids))
            .where(self.model.is_dead)
            .where(~self.model.is_permanently_dead)
        )
        revivable = len((await db_session.execute(revivable_query)).scalars().all())

        permanent_query = (
            select(self.model).where(self.model.vault_id.in_(vault_ids)).where(self.model.is_permanently_dead)
        )
        permanent = len((await db_session.execute(permanent_query)).scalars().all())
        return revivable, permanent

    async def get_permanently_dead_before(self, db_session: AsyncSession, cutoff: datetime) -> Sequence[Dweller]:
        """Dead, not-yet-permanent dwellers whose death predates the cutoff."""
        query = (
            select(self.model)
            .where(self.model.is_dead)
            .where(~self.model.is_permanently_dead)
            .where(self.model.death_timestamp <= cutoff)
        )
        return list((await db_session.execute(query)).scalars().all())

    async def get_by_room_ids(
        self, db_session: AsyncSession, vault_id: UUID, room_ids: list[UUID]
    ) -> Sequence[Dweller]:
        """Assigned dwellers of a vault filtered to the given rooms, excluding soft-deleted."""
        query = (
            select(self.model)
            .where(self.model.vault_id == vault_id)
            .where(self.model.room_id.in_(room_ids))
            .where(~self.model.is_deleted)
        )
        return (await db_session.execute(query)).scalars().all()

    async def count_alive_in_vault(
        self, db_session: AsyncSession, vault_id: UUID, *, min_level: int | None = None
    ) -> int:
        conditions = self._living_conditions(vault_id)
        if min_level is not None:
            conditions.append(self.model.level >= min_level)
        result = await db_session.execute(select(func.count(self.model.id)).where(and_(*conditions)))
        return result.scalar_one()

    async def get_max_level(self, db_session: AsyncSession, vault_id: UUID) -> int | None:
        """Highest level among a vault's non-deleted dwellers, or None when the vault has none."""
        result = await db_session.execute(select(func.max(self.model.level)).where(*self._living_conditions(vault_id)))
        return result.scalar_one_or_none()

    async def count_alive_with_weapon_attack(self, db_session: AsyncSession, vault_id: UUID, min_attack: int) -> int:
        """Count living dwellers whose equipped weapon's average damage is at least ``min_attack``."""
        from app.models.weapon import Weapon

        query = (
            select(func.count(self.model.id))
            .join(Weapon, Weapon.dweller_id == self.model.id)
            .where(*self._living_conditions(vault_id), (Weapon.damage_min + Weapon.damage_max) >= 2 * min_attack)
        )
        return int((await db_session.execute(query)).scalar_one())

    async def count_living_with_effective_stat(
        self, db_session: AsyncSession, vault_id: UUID, stat: str, min_value: int
    ) -> int:
        from app.options.identity_modifiers import effective_stat

        result = await db_session.execute(
            select(self.model)
            .options(selectinload(self.model.outfit), selectinload(self.model.pet))
            .where(*self._living_conditions(vault_id))
        )
        return sum(1 for dweller in result.scalars().all() if effective_stat(dweller, stat) >= min_value)

    async def count_living_in_vault(self, db_session: AsyncSession, vault_id: UUID) -> int:
        """Count dwellers still alive in a vault (soft-deleted and dead excluded)."""
        return await self.count_alive_in_vault(db_session, vault_id)

    async def count_living_dimensions(self, db_session: AsyncSession, vault_id: UUID) -> dict[tuple[str, str], int]:
        """Every population slice in one statement, so a total and its buckets share one snapshot.

        The summary pairs a total with five breakdowns; read as six statements under READ COMMITTED
        they can disagree the moment a dweller is born, dies or leaves between them. One UNION ALL
        statement takes one snapshot and one round trip.
        """
        parts = [
            select(
                literal(dimension).label("dimension"),
                cast(column, String).label("value"),
                func.count(self.model.id).label("count"),
            )
            .where(*self._living_conditions(vault_id))
            .group_by(cast(column, String))
            for dimension, column in (
                ("age_group", self.model.age_group),
                ("gender", self.model.gender),
                ("race", self.model.visual_attributes["race"].as_string()),
                ("rarity", self.model.rarity),
                ("status", self.model.status),
            )
        ]
        rows = (await db_session.execute(union_all(*parts))).all()
        counts: dict[tuple[str, str], int] = {}
        for dimension, value, count in rows:
            key = (str(dimension), str(value.value if hasattr(value, "value") else value))
            counts[key] = counts.get(key, 0) + int(count)
        return counts

    async def count_living_by_gender(self, db_session: AsyncSession, vault_id: UUID) -> dict[str, int]:
        """Count living dwellers per gender in one vault."""
        query = (
            select(self.model.gender, func.count(self.model.id))
            .where(*self._living_conditions(vault_id))
            .group_by(self.model.gender)
        )
        rows = (await db_session.execute(query)).all()
        return {str(gender.value if hasattr(gender, "value") else gender): int(count) for gender, count in rows}

    async def count_living_grouped(self, db_session: AsyncSession, vault_id: UUID, column: Any) -> dict[str, int]:
        """Count living dwellers per distinct value of one column or JSON path.

        ``column`` is an unpacked column (`Dweller.age_group`) or a JSON accessor
        (`visual_attributes["race"].as_string()`); the caller owns which dimension.
        """
        query = select(column, func.count(self.model.id)).where(*self._living_conditions(vault_id)).group_by(column)
        rows = (await db_session.execute(query)).all()
        # Distinct raw values can normalise to one key (NULL and the string "None"), so add up.
        counts: dict[str, int] = {}
        for value, count in rows:
            key = str(value.value if hasattr(value, "value") else value)
            counts[key] = counts.get(key, 0) + int(count)
        return counts

    async def count_living_by_race(self, db_session: AsyncSession, vault_id: UUID) -> dict[str, int]:
        """Count living dwellers per race; race lives in the visual_attributes JSONB, not a column."""
        race = self.model.__table__.c.visual_attributes["race"].as_string()
        return await self.count_living_grouped(db_session, vault_id, race)

    async def count_wounded_and_rad_sick(self, db_session: AsyncSession, vault_id: UUID) -> tuple[int, int]:
        """(wounded, rad_sick) living dwellers; the 40% thresholds match voice_cast.conditions_for."""
        wounded = func.sum(case((self.model.health * 10 < self.model.max_health * 4, 1), else_=0))
        rad_sick = func.sum(case((self.model.radiation * 10 >= self.model.max_health * 4, 1), else_=0))
        query = select(wounded, rad_sick).where(*self._living_conditions(vault_id))
        row = (await db_session.execute(query)).one()
        return int(row[0] or 0), int(row[1] or 0)

    async def get_pending_exit_requests(self, db_session: AsyncSession, vault_id: UUID) -> Sequence[Dweller]:
        """Living dwellers who have asked to leave and are still waiting."""
        query = (
            select(self.model)
            .where(*self._living_conditions(vault_id))
            .where(self.model.exit_requested_at.is_not(None))
        )
        return (await db_session.execute(query)).scalars().all()

    async def get_living_in_vault(self, db_session: AsyncSession, vault_id: UUID) -> Sequence[Dweller]:
        """Every living (non-deleted, non-dead) dweller in a vault."""
        query = self._vault_query(vault_id, *self._living_conditions())
        return (await db_session.execute(query)).scalars().all()

    async def get_living_with_equipment(self, db_session: AsyncSession, vault_id: UUID) -> Sequence[Dweller]:
        """Living dwellers with weapon, outfit and pet eagerly loaded in a single statement.

        Batch requirement evaluation reads effective_stat and weapon damage for every
        dweller, so the modifiers must already be loaded.
        """
        query = (
            self._vault_query(vault_id, *self._living_conditions())
            .options(
                joinedload(Dweller.weapon),
                joinedload(Dweller.outfit),
                joinedload(Dweller.pet),
            )
            .order_by(Dweller.id)
        )
        return (await db_session.execute(query)).unique().scalars().all()

    async def get_party(
        self, db_session: AsyncSession, vault_id: UUID, dweller_ids: list[UUID] | None = None
    ) -> Sequence[Dweller]:
        """Living dwellers of one vault, optionally narrowed to ids, with gear eagerly loaded.

        The raid snapshots read power from the equipped weapon and outfit, so both must arrive
        in this query rather than as lazy loads.
        """
        query = self._vault_query(vault_id, *self._living_conditions()).options(*_WEAPON_OUTFIT_LOADS)
        if dweller_ids is not None:
            query = query.where(col(Dweller.id).in_(dweller_ids))
        return (await db_session.execute(query)).scalars().all()

    async def get_equipment_recipients(self, db_session: AsyncSession, vault_id: UUID) -> Sequence[Dweller]:
        """Living dwellers with their room and equipped gear eagerly loaded, best first.

        The gear plan compares each candidate item with what a dweller already has
        equipped and reads the room ability an outfit would serve, so all three
        relationships must arrive in this read rather than as lazy loads. Rows come back
        level-descending (ties by name, then id): the plan hands gear out in this order,
        so ordering here is the allocation rule, not a display preference.
        """
        query = (
            self._vault_query(vault_id, *self._living_conditions())
            .options(
                selectinload(Dweller.room),
                selectinload(Dweller.weapon),
                selectinload(Dweller.outfit),
            )
            .order_by(col(self.model.level).desc(), self.model.first_name, self.model.last_name, self.model.id)
        )
        return (await db_session.execute(query)).scalars().all()

    async def get_exit_requests_above_happiness(
        self, db_session: AsyncSession, vault_id: UUID, threshold: int
    ) -> Sequence[Dweller]:
        """Living dwellers who asked to leave but are no longer below the despair threshold."""
        query = (
            select(self.model)
            .where(*self._living_conditions(vault_id))
            .where(self.model.exit_requested_at.is_not(None))
            .where(self.model.happiness > threshold)
        )
        return (await db_session.execute(query)).scalars().all()

    async def count_room_names_by_type(self, db_session: AsyncSession, vault_id: UUID) -> list[str]:
        """Room names of a vault (for callers that classify them by normalized type)."""
        from app.crud.room import room as room_crud

        return await room_crud.get_names_by_vault(db_session, vault_id)

    async def count_in_room(
        self,
        db_session: AsyncSession,
        room_id: UUID,
        *,
        include_apprentices: bool = True,
        exclude_dweller_id: UUID | None = None,
    ) -> int:
        """Count room occupants, optionally excluding the dedicated apprentice slot or one dweller.

        ``exclude_dweller_id`` answers "would this dweller fit?" for a row the session has already
        flushed into the room — the count would otherwise include them.
        """
        conditions = [self.model.room_id == room_id]
        if not include_apprentices:
            conditions.append(self.model.apprentice_started_at.is_(None))
        if exclude_dweller_id is not None:
            conditions.append(self.model.id != exclude_dweller_id)
        result = await db_session.execute(select(func.count(self.model.id)).where(and_(*conditions)))
        return int(result.scalar_one())

    async def get_seek_candidates(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        *,
        statuses: Sequence[DwellerStatusEnum],
        max_happiness: int,
    ) -> Sequence[Dweller]:
        """Living dwellers in the given statuses at or below the happiness threshold (seeking pool)."""
        query = (
            self._vault_query(vault_id, *self._living_conditions())
            .where(
                col(self.model.status).in_(statuses),
                col(self.model.happiness) <= max_happiness,
            )
            .order_by(col(self.model.happiness).asc())
        )
        return list((await db_session.execute(query)).scalars().all())

    async def get_room_occupancy(self, db_session: AsyncSession, vault_id: UUID) -> list[Row]:
        """One (room_id, dweller_id, is_apprentice) row per living assigned dweller.

        The candidate-room capacity scan reads this once per tick instead of one count per room;
        ``is_apprentice`` mirrors ``count_in_room``'s ``include_apprentices`` rule so the scan can
        exclude apprentices from a production room's worker capacity while still scoring affinity
        on every occupant.
        """
        query = select(
            col(self.model.room_id),
            col(self.model.id),
            col(self.model.apprentice_started_at).is_not(None).label("is_apprentice"),
        ).where(
            *self._living_conditions(vault_id), col(self.model.room_id).is_not(None)
        )
        return (await db_session.execute(query)).all()

    async def get_unassigned_adults(
        self, db_session: AsyncSession, vault_id: UUID, age_group: AgeGroupEnum | None = None
    ) -> Sequence[Dweller]:
        """Idle adults without a room, optionally narrowed to one age group."""
        query = self._vault_query(
            vault_id,
            *self._living_conditions(),
            self.model.status == DwellerStatusEnum.IDLE,
            self.model.room_id.is_(None),
            *adult_assignment_conditions(),
        )
        if age_group:
            query = query.where(self.model.age_group == age_group)
        return list((await db_session.execute(query)).scalars().all())

    async def get_unassigned_youth(self, db_session: AsyncSession, vault_id: UUID) -> Sequence[Dweller]:
        """Idle non-adult dwellers without a room (apprentice candidates)."""
        query = (
            select(self.model)
            .where(*self._living_conditions(vault_id))
            .where(self.model.status == DwellerStatusEnum.IDLE)
            .where(self.model.room_id.is_(None))
            .where(~self.model.age_group.in_(ADULT_AGE_GROUPS))
        )
        result = await db_session.execute(query)
        return list(result.scalars().all())

    async def get_all_in_vault(self, db_session: AsyncSession, vault_id: UUID) -> Sequence[Dweller]:
        """Every dweller row of a vault, no status/deleted filters (tick processing)."""
        query = self._vault_query(vault_id).options(selectinload(self.model.outfit), selectinload(self.model.pet))
        result = await db_session.execute(query)
        return result.scalars().all()

    async def get_tick_snapshot(self, db_session: AsyncSession, vault_id: UUID) -> Sequence[Row]:
        """One-row-per-dweller projection for the tick SSE snapshot (single SELECT).

        The equipped pet name comes from a scalar subquery, not an outer join: Pet.dweller_id is
        not unique, so a join could fan out rows.
        """
        pet_name = select(Pet.name).where(Pet.dweller_id == Dweller.id).limit(1).scalar_subquery().label("pet_name")
        query = select(
            Dweller.id,
            Dweller.health,
            Dweller.max_health,
            Dweller.radiation,
            Dweller.happiness,
            Dweller.level,
            Dweller.experience,
            Dweller.status,
            Dweller.room_id,
            Dweller.is_dead,
            pet_name,
        ).where(Dweller.vault_id == vault_id, ~Dweller.is_deleted)
        result = await db_session.execute(query)
        return result.all()

    async def count_in_vault(self, db_session: AsyncSession, vault_id: UUID) -> int:
        """Count every dweller row of a vault (no status/deleted filters)."""
        result = await db_session.execute(select(func.count(self.model.id)).where(self.model.vault_id == vault_id))
        return int(result.scalar_one())

    async def get_active_apprentices(self, db_session: AsyncSession, vault_id: UUID) -> Sequence[Dweller]:
        query = select(self.model).where(
            *self._living_conditions(vault_id),
            self.model.apprentice_stat.is_not(None),
            self.model.apprentice_started_at.is_not(None),
        )
        return (await db_session.execute(query)).scalars().all()

    async def get_living_quarters_dwellers(self, db_session: AsyncSession, vault_id: UUID) -> Sequence[Dweller]:
        """Dwellers assigned to living-quarter (capacity) rooms of a vault."""
        query = (
            select(self.model)
            .options(selectinload(self.model.outfit), selectinload(self.model.pet))
            .join(Room, self.model.room_id == Room.id)
            .where(
                self.model.vault_id == vault_id,
                self.model.room_id.is_not(None),
                ~self.model.is_deleted,
                Room.name.ilike("%living%"),
                Room.category == RoomTypeEnum.CAPACITY,
            )
        )
        return (await db_session.execute(query)).scalars().all()

    @staticmethod
    def _healthy_adult_conditions() -> list[Any]:
        """Shared WHERE-conditions for a healthy adult: alive, grown-up, not soft-deleted."""
        return [
            Dweller.health > 0,
            ~Dweller.is_dead,
            Dweller.age_group.in_(ADULT_AGE_GROUPS),
            ~Dweller.is_deleted,
        ]

    async def get_healthy_adults_in_room(self, db_session: AsyncSession, room_id: UUID) -> Sequence[Dweller]:
        """Adult dwellers with positive health in a room, weapon/outfit/pet eager-loaded."""
        query = (
            select(self.model)
            .options(*_WEAPON_OUTFIT_LOADS, selectinload(Dweller.pet))
            .where(self.model.room_id == room_id, *self._healthy_adult_conditions())
        )
        return list((await db_session.execute(query)).scalars().all())

    async def get_healthy_adults_by_vault(self, db_session: AsyncSession, vault_id: UUID) -> Sequence[Dweller]:
        """Adult dwellers with positive health in a vault, weapon/outfit/pet eager-loaded."""
        query = self._vault_query(vault_id, *self._healthy_adult_conditions()).options(
            *_WEAPON_OUTFIT_LOADS, selectinload(Dweller.pet)
        )
        return list((await db_session.execute(query)).scalars().all())

    async def get_by_ids_in_vault(
        self, db_session: AsyncSession, ids: list[UUID], vault_id: UUID, *, include_deleted: bool = False
    ) -> Sequence[Dweller]:
        """Dwellers by ids scoped to one vault (no status filters; soft-deleted excluded by default)."""
        query = (
            select(self.model)
            .options(selectinload(self.model.outfit), selectinload(self.model.pet))
            .where(self.model.id.in_(ids), self.model.vault_id == vault_id)
        )
        if not include_deleted:
            query = query.where(~self.model.is_deleted)
        return (await db_session.execute(query)).scalars().all()

    @staticmethod
    def _arena_fighter_conditions(room_id: UUID, *, require_alive: bool = True) -> list[Any]:
        conditions = [
            Dweller.room_id == room_id,
            Dweller.age_group.in_(ADULT_AGE_GROUPS),
        ]
        if require_alive:
            conditions.append(Dweller.health > 0)
        return conditions

    async def get_arena_fighters(
        self, db_session: AsyncSession, room_id: UUID, *, ids: Sequence[UUID] | None = None
    ) -> Sequence[Dweller]:
        """Adult, alive dwellers assigned to a room (arena fighters), weapon/outfit/pet eager-loaded."""
        query = (
            select(self.model)
            .options(*_WEAPON_OUTFIT_LOADS, selectinload(Dweller.pet))
            .where(*self._arena_fighter_conditions(room_id))
        )
        if ids is not None:
            query = query.where(self.model.id.in_(ids))
        return (await db_session.execute(query)).scalars().all()

    async def get_arena_candidates(
        self, db_session: AsyncSession, vault_id: UUID, room_ids: Sequence[UUID]
    ) -> dict[UUID, list[Dweller]]:
        """Load healthy vault adults once, retaining each Arena's own busy fighters."""
        available_statuses = (
            DwellerStatusEnum.IDLE,
            DwellerStatusEnum.WORKING,
            DwellerStatusEnum.TRAINING,
            DwellerStatusEnum.RESTING,
        )
        query = (
            self._vault_query(vault_id, *self._healthy_adult_conditions())
            .where(self.model.status.in_(available_statuses) | self.model.room_id.in_(room_ids))
            .options(*_WEAPON_OUTFIT_LOADS, selectinload(self.model.room), selectinload(self.model.pet))
            .order_by(self.model.created_at)
        )
        candidates = (await db_session.execute(query)).scalars().all()
        return {
            room_id: [
                dweller for dweller in candidates if dweller.status in available_statuses or dweller.room_id == room_id
            ]
            for room_id in room_ids
        }

    async def get_arena_roster(self, db_session: AsyncSession, room_id: UUID) -> Sequence[Dweller]:
        """Adult, alive dwellers assigned to a room, oldest first (arena roster)."""
        query = (
            select(self.model)
            .options(selectinload(self.model.pet))
            .where(*self._arena_fighter_conditions(room_id))
            .order_by(self.model.created_at)
        )
        return (await db_session.execute(query)).scalars().all()

    async def get_first_active_apprentice(self, db_session: AsyncSession, vault_id: UUID) -> Dweller | None:
        """The vault's longest-standing active apprentice, if any."""
        query = (
            select(self.model)
            .where(
                *self._living_conditions(vault_id),
                self.model.apprentice_stat.is_not(None),
                self.model.apprentice_started_at.is_not(None),
            )
            .order_by(self.model.apprentice_started_at)
        )
        return (await db_session.execute(query)).scalars().first()

    async def get_bio_without_locations(
        self, db_session: AsyncSession, vault_id: UUID, limit: int | None = None
    ) -> Sequence[Dweller]:
        """Dwellers with a bio but no DwellerLocation links, oldest first."""
        query = (
            select(self.model)
            .where(self.model.vault_id == vault_id)
            .where(~self.model.is_deleted)
            .where(self.model.bio.is_not(None))
            .where(self.model.bio != "")
            .where(~exists().where(DwellerLocation.dweller_id == self.model.id))
            .order_by(self.model.created_at)
        )
        if limit is not None:
            query = query.limit(limit)
        return (await db_session.execute(query)).scalars().all()

    async def get_by_status(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        status: DwellerStatusEnum,
        skip: int = 0,
        limit: int = 100,
        include_deleted: bool = False,
    ) -> Sequence[Dweller]:
        query = self._vault_query(vault_id, self.model.status == status)

        if not include_deleted:
            query = query.where(~self.model.is_deleted)

        query = query.offset(skip).limit(limit)
        response = await db_session.execute(query)
        return response.scalars().all()

    async def get_adults_with_partners_in_rooms(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        room_ids: list[UUID],
    ) -> Sequence[Dweller]:
        """Breeding-eligible adults (elders excluded) with a partner in any of the given rooms."""
        query = (
            select(self.model)
            .where(self.model.vault_id == vault_id)
            .where(self.model.partner_id.is_not(None))
            .where(self.model.room_id.in_(room_ids))
            .where(self.model.age_group == AgeGroupEnum.ADULT)
            .where(~self.model.is_deleted)
        )
        return list((await db_session.execute(query)).scalars().all())

    async def prepare_random_dweller(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        obj_in: DwellerCreateCommonOverride | None = None,
        seed: int | None = None,
        rarity: RarityEnum = RarityEnum.COMMON,
    ) -> dict[str, Any]:
        """Build the random-dweller payload (template reservation included) for the caller to persist.

        The payload carries _bio_places map metadata the caller registers via the map service;
        seed makes the output deterministic for dev/QA seeding.
        """
        gender = obj_in.gender if obj_in else None
        has_custom_name = bool(obj_in and (obj_in.first_name is not None or obj_in.last_name is not None))
        if has_custom_name and rarity in (RarityEnum.RARE, RarityEnum.LEGENDARY):
            # A player-chosen name reserves no template, so the finite pool cannot bound a tier it
            # never supplied: curated rarity comes only from the pool (GAME_MECHANICS "Radio").
            rarity = RarityEnum.COMMON
        if rarity in (RarityEnum.RARE, RarityEnum.LEGENDARY):
            rng = random.Random(seed) if seed is not None else None
            active_names = await self.lock_vault_for_template(db_session, vault_id)
            template = game_data_store.pick_template(
                rarity.value, rng=rng, exclude_names=active_names or None, gender=gender
            )
            if template is not None:
                return await self.prepare_template_dweller(db_session, vault_id, template.template_id, seed=seed)
            # The named pool is finite and per-vault: an exhausted legendary set downgrades to a
            # generic rare rather than a common, so the achieved tier is never a silent downgrade.
            rarity = RarityEnum.RARE if rarity is RarityEnum.LEGENDARY else RarityEnum.COMMON
        dweller_data = create_random_common_dweller(gender=gender, seed=seed, rarity=rarity)
        if obj_in:
            new_dweller_data = obj_in.model_dump(exclude_unset=True, exclude={"gender"})
            if stat := new_dweller_data.get("special_boost"):
                dweller_data[stat.value.lower()] = game_config.dweller.boosted_stat_value
                new_dweller_data.pop("special_boost")
            dweller_data.update(new_dweller_data)
        dweller_data["content_provenance"] = (
            ContentProvenanceEnum.PLAYER_EDITED if has_custom_name else ContentProvenanceEnum.GENERATED
        )
        return dweller_data

    async def prepare_template_dweller(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        template_id: str,
        *,
        seed: int | None = None,
        overrides: Mapping[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Build a curated-template payload, enforcing per-vault reservation.

        The vault row is locked and the template's canonical name checked against active
        dwellers, so no caller can bypass per-vault uniqueness.
        """
        template = ensure_found(game_data_store.get_dweller(template_id), DwellerTemplate, template_id)
        active_names = await self.lock_vault_for_template(db_session, vault_id)
        canonical = f"{template.first_name} {template.last_name or ''}".strip().casefold()
        if canonical in active_names:
            raise ResourceConflictException(detail=f"Template dweller '{canonical}' is already active in this vault")
        data = create_dweller_from_template(template, seed=seed)
        if overrides:
            for field in ("level", "experience", "happiness", "health", "max_health"):
                if (value := overrides.get(field)) is not None:
                    data[field] = value
        rarity = RarityEnum(template.rarity)
        if rarity in (RarityEnum.RARE, RarityEnum.LEGENDARY):
            level = clamp_level_for_rarity(rarity, data.get("level", 1))
            max_health, experience = level_progress(level)
            data["level"] = level
            data["max_health"] = max_health
            data["health"] = min(int(data.get("health") or max_health), max_health)
            data["experience"] = experience
        return data

    async def get_active_template_names(self, db_session: AsyncSession, vault_id: UUID) -> set[str]:
        """Return names that reserve curated templates in a vault."""
        rows = (
            await db_session.execute(
                select(Dweller.first_name, Dweller.last_name)
                .where(Dweller.vault_id == vault_id)
                .where(~Dweller.is_deleted)
            )
        ).all()
        return {f"{first_name} {last_name or ''}".strip().casefold() for first_name, last_name in rows}

    async def get_name_backfill_candidates(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        *,
        for_update: bool = False,
    ) -> Sequence[Dweller]:
        """Living, in-vault super mutants and synths whose provenance was never classified.

        Only NULL provenance rows are candidates, so a completed backfill makes re-runs
        no-ops; for_update locks them until the caller commits.
        """
        identity_attrs = self.model.__table__.c.visual_attributes
        query = (
            select(self.model)
            .where(*self._living_conditions(vault_id))
            .where(~self.model.is_permanently_dead)
            .where(
                or_(
                    self.model.availability == AvailabilityEnum.VAULT,
                    and_(
                        self.model.availability.is_(None),
                        self.model.status.notin_(tuple(AWAY_STATUSES)),
                    ),
                )
            )
            .where(self.model.content_provenance.is_(None))
            .where(
                or_(
                    identity_attrs["race"].as_string() == RaceEnum.SUPER_MUTANT.value,
                    identity_attrs["race"].as_string() == RaceEnum.SYNTH.value,
                )
            )
            .order_by(self.model.created_at, self.model.id)
        )
        if for_update:
            query = query.with_for_update()
        return (await db_session.execute(query)).scalars().all()

    async def lock_vault(self, db_session: AsyncSession, vault_id: UUID) -> None:
        """Take a row lock on the vault so a check-then-claim flow is atomic; held until the
        caller's next commit/rollback. SQLite ignores FOR UPDATE; PostgreSQL enforces it.
        """
        await db_session.execute(select(Vault).where(Vault.id == vault_id).with_for_update())

    async def lock_vault_for_template(self, db_session: AsyncSession, vault_id: UUID) -> set[str]:
        """Take a row lock on the vault so template reservation is atomic, then return active names.

        Held until the caller's next commit, making check-then-insert atomic.
        """
        await self.lock_vault(db_session, vault_id)
        return await self.get_active_template_names(db_session, vault_id)

    @staticmethod
    async def persist_new_dweller(
        db_session: AsyncSession, vault_id: UUID, dweller_data: dict[str, Any], *, commit: bool = True
    ) -> Dweller:
        """Insert a prepared dweller payload and refresh (bio-place registration is the caller's job)."""
        db_obj = Dweller(**dweller_data, vault_id=vault_id)
        db_session.add(db_obj)
        if commit:
            await db_session.commit()
        else:
            await db_session.flush()
        await db_session.refresh(db_obj)
        return db_obj

    @staticmethod
    def is_alive(dweller_obj: Dweller) -> bool:
        return dweller_obj.health > 0

    async def get_orphaned_youth(self, db_session: AsyncSession, vault_id: UUID) -> list[Dweller]:
        query = (
            select(Dweller)
            .where(Dweller.vault_id == vault_id)
            .where(~Dweller.is_deleted)
            .where(~Dweller.is_dead)
            .where(Dweller.age_group.in_((AgeGroupEnum.CHILD, AgeGroupEnum.TEEN)))
            .where(or_(Dweller.parent_1_id.is_not(None), Dweller.parent_2_id.is_not(None)))
            .order_by(Dweller.created_at, Dweller.id)
        )
        result = await db_session.execute(query)
        return list(result.scalars().all())

    async def mark_as_dead(self, db_session: AsyncSession, dweller_id: UUID) -> Dweller:
        """Mark dweller as dead (health=0, status=DEAD)."""
        return await self.update(db_session, dweller_id, DwellerUpdate(health=0, status=DwellerStatusEnum.DEAD))

    async def get_full_info(self, db_session: AsyncSession, dweller_id: UUID) -> DwellerReadFull:
        query = (
            select(self.model)
            .options(
                selectinload(self.model.vault),
                selectinload(self.model.room),
                *_WEAPON_OUTFIT_LOADS,
                selectinload(Dweller.pet),
            )
            .where(self.model.id == dweller_id)
        )
        response = await db_session.execute(query)
        dweller_obj = response.scalar_one_or_none()

        return DwellerReadFull.model_validate(dweller_obj)

    async def get_joined_since(self, db_session: AsyncSession, *, vault_id: UUID, since: datetime) -> list[Dweller]:
        """Dwellers that entered this vault after ``since``, oldest first."""
        query = (
            select(Dweller)
            .where(col(Dweller.vault_id) == vault_id, col(Dweller.created_at) > since)
            .order_by(col(Dweller.created_at).asc())
        )
        return list((await db_session.exec(query)).all())

    async def get_died_since(self, db_session: AsyncSession, *, vault_id: UUID, since: datetime) -> list[Dweller]:
        """Dwellers of this vault whose death was recorded after ``since``."""
        query = select(Dweller).where(
            col(Dweller.vault_id) == vault_id,
            col(Dweller.is_dead).is_(True),
            col(Dweller.death_timestamp) > since,
        )
        return list((await db_session.exec(query)).all())

    async def get_dead_dwellers(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        include_permanent: bool = False,
        skip: int = 0,
        limit: int = 100,
    ) -> Sequence[Dweller]:
        """Get dead dwellers for a vault; include_permanent adds permanently dead ones."""
        query = select(self.model).where(self.model.vault_id == vault_id).where(self.model.is_dead.is_(True))

        if not include_permanent:
            query = query.where(self.model.is_permanently_dead.is_(False))

        query = query.order_by(self.model.death_timestamp.desc()).offset(skip).limit(limit)
        response = await db_session.execute(query)
        return response.scalars().all()

    async def get_deleted_by_vault(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        skip: int = 0,
        limit: int = 100,
    ) -> Sequence[Dweller]:
        query = (
            select(self.model)
            .where(self.model.vault_id == vault_id)
            .where(self.model.is_deleted)
            .order_by(self.model.deleted_at.desc())
            .options(*_WEAPON_OUTFIT_LOADS, selectinload(Dweller.pet))
            .offset(skip)
            .limit(limit)
        )
        response = await db_session.execute(query)
        return response.scalars().all()

    async def get_tradable_by_id(self, db_session: AsyncSession, dweller_id: UUID) -> Dweller | None:
        """Soft-deleted, non-dead dweller by id (trading-post candidate)."""
        query = (
            select(self.model)
            .where(self.model.id == dweller_id)
            .where(self.model.is_deleted)
            .where(~self.model.is_dead)
            .where(*excluded_from_public_offers_conditions())
        )
        return (await db_session.execute(query)).scalars().one_or_none()

    async def get_tradable(
        self,
        db_session: AsyncSession,
        *,
        vault_id: UUID | None = None,
        exclude_vault_id: UUID | None = None,
        limit: int | None = None,
    ) -> Sequence[Dweller]:
        """Soft-deleted, non-dead dwellers, newest deletions first, weapon/outfit/pet eager-loaded.

        Optionally scoped to one vault (vault_id) or every other vault (exclude_vault_id),
        optionally capped at limit.
        """
        query = (
            select(self.model)
            .where(self.model.is_deleted)
            .where(~self.model.is_dead)
            .where(*excluded_from_public_offers_conditions())
            .order_by(self.model.deleted_at.desc())
            .options(*_WEAPON_OUTFIT_LOADS, selectinload(Dweller.pet))
        )
        if vault_id is not None:
            query = query.where(self.model.vault_id == vault_id)
        if exclude_vault_id is not None:
            query = query.where(self.model.vault_id != exclude_vault_id)
        if limit is not None:
            query = query.limit(limit)
        return (await db_session.execute(query)).scalars().all()

    async def get_pool_eligible(
        self,
        db_session: AsyncSession,
        *,
        exclude_vault_id: UUID | None = None,
        limit: int | None = None,
    ) -> Sequence[Dweller]:
        """Living departures eligible for the shared pool, newest departures first."""
        query = (
            select(self.model)
            .where(*pool_eligible_conditions(utcnow()))
            .order_by(self.model.departed_at.desc())
            .options(*_WEAPON_OUTFIT_LOADS, selectinload(Dweller.pet))
        )
        if exclude_vault_id is not None:
            query = query.where(self.model.previous_vault_id != exclude_vault_id)
        if limit is not None:
            query = query.limit(limit)
        return (await db_session.execute(query)).scalars().all()

    async def get_recyclable(
        self,
        db_session: AsyncSession,
        *,
        gender: GenderEnum | None = None,
        rarity: RarityEnum | None = None,
        exclude_rarity: RarityEnum | None = None,
        deleted_before: datetime | None = None,
        limit: int = 10,
    ) -> Sequence[Dweller]:
        """Soft-deleted dwellers eligible for recycling, newest deletions first."""
        query = (
            select(self.model)
            .where(self.model.is_deleted)
            .where(*not_memorial_conditions())
            .order_by(self.model.deleted_at.desc())
            .limit(limit)
        )
        if deleted_before is not None:
            query = query.where(self.model.deleted_at <= deleted_before)
        if gender is not None:
            query = query.where(self.model.gender == gender)
        if rarity is not None:
            query = query.where(self.model.rarity == rarity)
        if exclude_rarity is not None:
            query = query.where(self.model.rarity != exclude_rarity)
        return (await db_session.execute(query)).scalars().all()

    async def set_arena_status(
        self,
        db_session: AsyncSession,
        room_id: UUID,
        status: DwellerStatusEnum,
        ids: list[UUID] | None = None,
    ) -> None:
        """Update only living occupants still in this arena; never overwrite a move/death."""
        conditions = [
            self.model.room_id == room_id,
            ~col(self.model.is_deleted),
            or_(
                self.model.lifecycle == LifecycleEnum.ALIVE,
                and_(col(self.model.lifecycle).is_(None), ~col(self.model.is_dead)),
            ),
        ]
        if ids is not None:
            conditions.append(col(self.model.id).in_(ids))
        if status == DwellerStatusEnum.IDLE:
            conditions.append(self.model.status == DwellerStatusEnum.FIGHTING)
        await db_session.flush()
        await db_session.execute(update(self.model).where(*conditions).values(status=status))

    async def get_for_update(
        self, db_session: AsyncSession, dweller_id: UUID, include_deleted: bool = False
    ) -> Dweller | None:
        """Load fresh dweller state locked FOR UPDATE."""
        query = (
            select(self.model)
            .where(self.model.id == dweller_id)
            .options(
                selectinload(self.model.weapon),
                selectinload(self.model.outfit),
                selectinload(self.model.pet),
            )
        )
        if not include_deleted:
            query = query.where(~col(self.model.is_deleted))
        result = await db_session.execute(query.with_for_update().execution_options(populate_existing=True))
        return result.scalars().one_or_none()

    async def get_many_for_update(self, db_session: AsyncSession, dweller_ids: list[UUID]) -> list[Dweller]:
        """Load fresh dweller state locked FOR UPDATE, including quest-relevant equipment."""
        if not dweller_ids:
            return []
        result = await db_session.execute(
            select(self.model)
            .where(self.model.id.in_(dweller_ids), ~col(self.model.is_deleted))
            .options(
                selectinload(self.model.weapon),
                selectinload(self.model.outfit),
                selectinload(self.model.pet),
            )
            .order_by(self.model.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return list(result.scalars().all())

    async def get_soft_deleted_before(
        self, db_session: AsyncSession, cutoff: datetime, limit: int
    ) -> Sequence[Dweller]:
        """Soft-deleted dwellers deleted at or before the cutoff, oldest first."""
        query = (
            select(self.model)
            .where(self.model.is_deleted)
            .where(self.model.deleted_at <= cutoff)
            .where(*not_memorial_conditions())
            .order_by(self.model.deleted_at.asc())
            .limit(limit)
        )
        return (await db_session.execute(query)).scalars().all()

    async def count_soft_deleted(self, db_session: AsyncSession, deleted_before: datetime | None = None) -> int:
        """Count soft-deleted dwellers, optionally only those deleted at/before a cutoff."""
        conditions = [self.model.is_deleted]
        if deleted_before is not None:
            conditions.append(self.model.deleted_at <= deleted_before)
        result = await db_session.execute(select(func.count()).where(and_(*conditions)))
        return int(result.scalar_one())

    async def count_soft_deleted_grouped(self, db_session: AsyncSession, column: Any) -> list[tuple[Any, int]]:
        """Soft-deleted dweller counts grouped by a column (e.g. gender, rarity)."""
        query = select(column, func.count()).where(self.model.is_deleted).group_by(column)
        return [(row[0], row[1]) for row in (await db_session.execute(query)).all()]

    async def get_oldest_deleted_at(self, db_session: AsyncSession) -> datetime | None:
        """Earliest deletion timestamp among soft-deleted dwellers, or None."""
        result = await db_session.execute(select(func.min(self.model.deleted_at)).where(self.model.is_deleted))
        return result.scalar_one_or_none()

    async def get_graveyard(
        self,
        db_session: AsyncSession,
        vault_id: UUID,
        skip: int = 0,
        limit: int = 100,
    ) -> Sequence[Dweller]:
        query = (
            select(self.model)
            .where(self.model.vault_id == vault_id)
            .where(*graveyard_conditions())
            .order_by(self.model.death_timestamp.desc())
            .offset(skip)
            .limit(limit)
        )
        response = await db_session.execute(query)
        return response.scalars().all()

    async def list_storage_workers(self, db_session: AsyncSession, vault_id: UUID) -> list[Dweller]:
        """Eligible adults posted in storage, with all effective-END relationships loaded."""
        from app.core.enums import SPECIALEnum

        result = await db_session.execute(
            select(Dweller)
            .join(Room, Dweller.room_id == Room.id)
            .where(
                Dweller.vault_id == vault_id,
                Room.vault_id == vault_id,
                Room.category == RoomTypeEnum.CAPACITY,
                Room.ability == SPECIALEnum.ENDURANCE,
                col(Dweller.age_group).in_(ADULT_AGE_GROUPS),
                ~col(Dweller.is_dead),
                ~col(Dweller.is_deleted),
                Dweller.status == DwellerStatusEnum.WORKING,
            )
            .options(selectinload(Dweller.outfit), selectinload(Dweller.pet))
        )
        return list(result.scalars().all())


dweller = CRUDDweller(Dweller)
