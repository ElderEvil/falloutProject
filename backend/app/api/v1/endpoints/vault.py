"""Vault endpoints."""

from collections.abc import Sequence
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from redis.asyncio import Redis

from app.api.deps import (
    CurrentActiveUser,
    CurrentSuperuser,
    DBSession,
    PaginationParams,
    get_redis_client,
    get_user_vault_or_403,
)
from app.core.enums import AgeGroupEnum
from app.models.vault import Vault
from app.schemas.vault import (
    AutoAssignResponse,
    UnassignResponse,
    VaultCreate,
    VaultNumber,
    VaultPass,
    VaultReadWithNumbers,
    VaultReadWithUser,
    VaultScenarioRead,
    VaultUpdateRequest,
    VaultVisitRead,
)
from app.services.dweller_assignment_service import dweller_assignment_service
from app.services.vault import visits
from app.services.vault.scenario_service import vault_scenario_service
from app.services.vault_service import vault_service

router = APIRouter(prefix="/vaults", tags=["Vault"])


@router.post("/", response_model=Vault, status_code=201)
async def create_vault(
    *,
    vault_data: VaultCreate,
    db_session: DBSession,
    admin: CurrentSuperuser,
) -> Vault:
    """Create a new vault."""
    # The service owns the create and its commit; the endpoint never touches the transaction.
    return await vault_service.create_vault(db_session=db_session, obj_in=vault_data, user_id=admin.id)


@router.get("/", response_model=list[VaultReadWithUser])
async def read_vault_list(
    *,
    db_session: DBSession,
    _: CurrentSuperuser,
    pagination: PaginationParams,
) -> Sequence[Vault]:
    """Retrieve a paginated list of all vaults (admin only)."""
    return await vault_service.list_vaults(db_session, skip=pagination.skip, limit=pagination.limit)


@router.get("/my", response_model=list[VaultReadWithNumbers])
async def read_my_vaults(
    *,
    db_session: DBSession,
    user: CurrentActiveUser,
) -> list[VaultReadWithNumbers]:
    """Retrieve vaults owned by the current user."""
    return await vault_service.get_vaults_with_room_and_dweller_count(db_session=db_session, user_id=user.id)


@router.get("/reserved-numbers", response_model=list[int])
async def list_reserved_vault_numbers(_: CurrentActiveUser) -> list[int]:
    """Vault numbers claimed by seeded wasteland signals; creation refuses them."""
    return vault_service.reserved_vault_numbers()


@router.get("/scenarios", response_model=list[VaultScenarioRead])
async def list_scenario_options(
    *,
    _: CurrentActiveUser,
) -> list[VaultScenarioRead]:
    """List opt-in scenario starts available for new vaults."""
    return [
        VaultScenarioRead(
            number=scenario.number,
            key=scenario.key,
            title=scenario.title,
            description=scenario.description,
            requires_boosted=scenario.requires_boosted,
            default_boosted=scenario.default_boosted,
            default_on=scenario.default_on,
            expedition=scenario.expedition,
        )
        for scenario in vault_scenario_service.list_options()
    ]


@router.get("/{vault_id}", response_model=VaultReadWithNumbers)
async def read_vault(
    *,
    vault_id: UUID,
    db_session: DBSession,
    _: Annotated[Vault, Depends(get_user_vault_or_403)],
) -> VaultReadWithNumbers:
    """Retrieve a vault by ID with room and dweller counts."""
    return await vault_service.get_vault_with_room_and_dweller_count(db_session=db_session, vault_id=vault_id)


@router.put("/{vault_id}", response_model=VaultReadWithUser)
async def update_vault(
    *,
    vault_id: UUID,
    vault_data: VaultUpdateRequest,
    db_session: DBSession,
    _: Annotated[Vault, Depends(get_user_vault_or_403)],
) -> Vault:
    """Update the player-owned vault settings; economy columns are server-derived."""
    return await vault_service.update_vault(db_session, vault_id, vault_data)


@router.delete("/{vault_id}", status_code=204)
async def delete_vault(
    *,
    vault_id: UUID,
    db_session: DBSession,
    _: Annotated[Vault, Depends(get_user_vault_or_403)],
    hard_delete: Annotated[bool, Query(description="If True, permanently delete. Otherwise soft delete.")] = False,
) -> None:
    """Delete a vault. By default performs soft delete to preserve data.

    Use hard_delete=True to permanently remove the vault.
    """
    await vault_service.delete_vault(db_session, vault_id, soft=not hard_delete)


@router.post("/initiate", response_model=Vault, status_code=201)
async def start_vault(
    *,
    vault_data: VaultNumber,
    db_session: DBSession,
    user: CurrentActiveUser,
) -> Vault:
    """Initiate a new vault for the current user."""
    return await vault_service.initiate_vault(
        db_session=db_session,
        obj_in=vault_data,
        user_id=user.id,
        is_boosted=vault_data.boosted,
    )


@router.post("/update_resources", response_model=Vault, status_code=200)
async def update_vault_resources(
    *,
    vault_id: UUID,
    db_session: DBSession,
    _: CurrentSuperuser,
) -> Vault:
    """Update vault resources (admin only)."""
    return await vault_service.update_vault_resources(db_session=db_session, vault_id=vault_id)


@router.post("/{vault_id}/dwellers/unassign-all", response_model=UnassignResponse)
async def unassign_all_dwellers(
    vault: Annotated[Vault, Depends(get_user_vault_or_403)],
    db_session: DBSession,
) -> UnassignResponse:
    """Unassign all dwellers from their rooms in the specified vault."""
    result = await dweller_assignment_service.unassign_all_dwellers(db_session, vault.id)
    return UnassignResponse(**result)


@router.post("/{vault_id}/dwellers/auto-assign-production", response_model=AutoAssignResponse)
async def auto_assign_production_rooms(
    vault: Annotated[Vault, Depends(get_user_vault_or_403)],
    db_session: DBSession,
    age_group: AgeGroupEnum | None = None,
) -> AutoAssignResponse:
    """Intelligently assign unassigned dwellers to production rooms based on SPECIAL stats.

    Priority order: Power Plant (Strength) → Diner (Agility) → Water Treatment (Perception)
    Dwellers are matched to rooms based on their relevant SPECIAL stat (highest stat dwellers assigned first).
    """
    result = await dweller_assignment_service.auto_assign_production_rooms(db_session, vault.id, age_group=age_group)
    return AutoAssignResponse.model_validate(result)


@router.post("/{vault_id}/dwellers/auto-assign-all", response_model=AutoAssignResponse)
async def auto_assign_all_rooms(
    vault: Annotated[Vault, Depends(get_user_vault_or_403)],
    db_session: DBSession,
    age_group: AgeGroupEnum | None = None,
) -> AutoAssignResponse:
    """Intelligently assign unassigned dwellers to ALL room types based on SPECIAL stats.

    Priority order:
    1. Production rooms (Strength: Power, Perception: Water, Agility: Food) - most critical
    2. Med/Science rooms (Intelligence) - medical and research services
    3. Radio rooms (Charisma) - recruitment and happiness
    4. Training rooms (all 7 SPECIAL stats) - for development
    5. Response station (Endurance) and storage (Endurance) - hazards and weapon maintenance
    6. Crafting rooms (no ability) - ranked by total SPECIAL

    Within each tier, dwellers are distributed proportionally to room capacities.
    Dwellers are matched to rooms based on their relevant SPECIAL stat (highest stat dwellers assigned first).
    """
    result = await dweller_assignment_service.auto_assign_all_rooms(db_session, vault.id, age_group=age_group)
    return AutoAssignResponse.model_validate(result)


@router.post("/{vault_id}/dwellers/auto-assign-training", response_model=AutoAssignResponse)
async def auto_assign_training_rooms(
    vault: Annotated[Vault, Depends(get_user_vault_or_403)],
    db_session: DBSession,
    age_group: AgeGroupEnum | None = None,
) -> AutoAssignResponse:
    """Assign idle dwellers to training rooms, prioritizing their lowest eligible SPECIAL stat."""
    result = await dweller_assignment_service.auto_assign_training_rooms(db_session, vault.id, age_group=age_group)
    return AutoAssignResponse.model_validate(result)


@router.post("/{vault_id}/dwellers/auto-assign-crafting", response_model=AutoAssignResponse)
async def auto_assign_crafting_rooms(
    vault: Annotated[Vault, Depends(get_user_vault_or_403)],
    db_session: DBSession,
    age_group: AgeGroupEnum | None = None,
) -> AutoAssignResponse:
    """Fill crafting rooms with unassigned adults ranked by total SPECIAL (highest first).

    Crafting rooms have no fixed SPECIAL ability (it varies per recipe), so the total
    SPECIAL sum is the ranking heuristic.
    """
    result = await dweller_assignment_service.auto_assign_crafting_rooms(db_session, vault.id, age_group=age_group)
    return AutoAssignResponse.model_validate(result)


@router.post("/{vault_id}/guest-pass", response_model=VaultPass)
async def invite_guest(
    vault_id: UUID, user: CurrentActiveUser, db_session: DBSession, redis: Annotated[Redis, Depends(get_redis_client)]
) -> VaultPass:
    """Replace this vault's guest pass with a fresh one-hour invitation."""
    await get_user_vault_or_403(vault_id, user, db_session)
    return await visits.invite(redis, vault_id)


@router.delete("/{vault_id}/guest-pass", status_code=204)
async def revoke_guest_pass(
    vault_id: UUID, user: CurrentActiveUser, db_session: DBSession, redis: Annotated[Redis, Depends(get_redis_client)]
) -> None:
    """Disable future visits through the current link."""
    await get_user_vault_or_403(vault_id, user, db_session)
    await visits.revoke(redis, vault_id)


@router.post("/{vault_id}/visit", response_model=VaultVisitRead)
async def visit_vault(
    vault_id: UUID,
    guest: VaultPass,
    _user: CurrentActiveUser,
    db_session: DBSession,
    redis: Annotated[Redis, Depends(get_redis_client)],
) -> VaultVisitRead:
    """Read a room-only snapshot. The pass travels in the body to keep it out of request URLs."""
    return await visits.visit(db_session, redis, vault_id, guest)
