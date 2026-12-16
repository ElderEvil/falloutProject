"""Shared vault ownership policy for API dependencies and domain services."""

from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.models import Dweller, User, Vault
from app.schemas.dweller import DwellerReadFull
from app.utils.exceptions import ResourceNotFoundException, ensure_found


def owns_vault(vault: Vault, user: User) -> bool:
    """The single ownership rule: the owner, and superusers, own a vault."""
    return vault.user_id == user.id or user.is_superuser


def assert_vault_owner(vault: Vault, user: User) -> None:
    """Raise ResourceNotFoundException — never 403 — unless the user owns the vault.

    A 403 would confirm that the id exists and let an authenticated stranger enumerate
    vaults, so a foreign vault answers exactly like an absent one.
    """
    if not owns_vault(vault, user):
        raise ResourceNotFoundException(Vault, vault.id)


async def get_accessible_vault(vault_id: UUID | None, user: User, db_session: AsyncSession) -> Vault:
    vault_id = ensure_found(vault_id, Vault, identifier="unassigned")
    vault = await crud.vault.get(db_session, vault_id)
    assert_vault_owner(vault, user)
    return vault


async def vault_is_accessible(vault_id: UUID, user: User, db_session: AsyncSession) -> bool:
    """Ownership predicate for id-addressed resources, whose 404 must name that resource."""
    vault = await crud.vault.get_or_none(db_session, vault_id)
    return vault is not None and owns_vault(vault, user)


async def verify_dweller_access(dweller_id: UUID, user: User, db_session: AsyncSession) -> Dweller:
    # crud.dweller.get eager-loads the equipment graph, and its 404 already names the dweller.
    dweller = await crud.dweller.get(db_session, dweller_id)
    if dweller.vault_id is None or not await vault_is_accessible(dweller.vault_id, user, db_session):
        raise ResourceNotFoundException(Dweller, dweller_id)
    return dweller


async def get_accessible_dweller(dweller_id: UUID, user: User, db_session: AsyncSession) -> DwellerReadFull:
    dweller = await verify_dweller_access(dweller_id, user, db_session)
    return DwellerReadFull.model_validate(dweller)
