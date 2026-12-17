"""The Overseer: one seat per vault, a capacity buff to the petition loop.

The chair can stay empty — petitions still run at base capacity. A dead holder is vacancy on
read, so there is no sweep to run. In Vault 99 the residents elect the holder
(``election_service``): the player cannot appoint or recall, and the seat skips the charisma gate.
"""

from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app.crud import dweller as dweller_crud
from app.crud import vault as vault_crud
from app.models.dweller import Dweller
from app.models.vault import Vault
from app.options.petitions import (
    CASE_CAPACITY_BASE,
    CASE_CAPACITY_WITH_OVERSEER,
    OVERSEER_AUTHORITY_THRESHOLD,
)
from app.services.relationship_service import effective_charisma
from app.services.vault.scenario_service import vault_scenario_service
from app.utils.exceptions import ResourceNotFoundException, ValidationException


def authority(dweller: Dweller) -> int:
    """The seat's authority: charisma as production reads it, modifiers included."""
    return effective_charisma(dweller)


def case_capacity(charisma: int) -> int:
    """Cases a seated Overseer opens; 0 (vacancy) falls back to the base capacity."""
    return CASE_CAPACITY_WITH_OVERSEER if charisma > OVERSEER_AUTHORITY_THRESHOLD else CASE_CAPACITY_BASE


async def seat(db_session: AsyncSession, vault: Vault) -> tuple[Dweller | None, int]:
    """The seated Overseer and the cases the board opens; an elected holder skips the charisma gate."""
    if vault_scenario_service.assembly_governs(vault):
        # Vault 66 has no chair; the assembly's shared authority opens the second case.
        return None, CASE_CAPACITY_WITH_OVERSEER
    overseer = await get_overseer(db_session, vault)
    if overseer is None:
        return None, CASE_CAPACITY_BASE
    if vault_scenario_service.elects_overseer(vault):
        return overseer, CASE_CAPACITY_WITH_OVERSEER
    return overseer, case_capacity(authority(overseer))


def _refuse_when_elected(vault: Vault) -> None:
    if vault_scenario_service.elects_overseer(vault):
        msg = "The residents elect this vault's Overseer. Wait for the next election."
        raise ValidationException(detail=msg)
    if vault_scenario_service.assembly_governs(vault):
        msg = "This vault is governed collectively. It has no Overseer to appoint."
        raise ValidationException(detail=msg)


async def get_overseer(db_session: AsyncSession, vault: Vault) -> Dweller | None:
    """The seated Overseer, or None when the chair is unset, dead, deleted, or owned by another vault."""
    if vault.overseer_id is None:
        return None
    dwellers = await dweller_crud.get_by_ids_in_vault(db_session, [vault.overseer_id], vault.id)
    if not dwellers:
        return None
    dweller = dwellers[0]
    return None if dweller.is_dead else dweller


async def appoint(db_session: AsyncSession, vault: Vault, dweller_id: UUID, *, commit: bool = True) -> Dweller:
    """Seat a living, non-deleted adult from this vault; re-appointing the holder is a no-op."""
    _refuse_when_elected(vault)
    # Include deleted rows so a deleted candidate is refused (400), not reported missing (404).
    dwellers = await dweller_crud.get_by_ids_in_vault(db_session, [dweller_id], vault.id, include_deleted=True)
    if not dwellers:
        raise ResourceNotFoundException(Dweller, dweller_id)
    dweller = dwellers[0]
    if dweller.is_deleted:
        msg = "A deleted dweller cannot oversee the vault"
        raise ValidationException(detail=msg)
    if dweller.is_dead:
        msg = "A dead dweller cannot oversee the vault"
        raise ValidationException(detail=msg)
    if not dweller.is_mature:
        msg = "Only an adult can oversee the vault"
        raise ValidationException(detail=msg)
    if vault.overseer_id != dweller.id:
        await vault_crud.update(db_session, vault.id, {"overseer_id": dweller.id}, commit=commit)
    return dweller


async def recall(db_session: AsyncSession, vault: Vault, *, commit: bool = True) -> None:
    """Clear the seat; recalling an empty chair is a no-op."""
    _refuse_when_elected(vault)
    if vault.overseer_id is None:
        return
    await vault_crud.update(db_session, vault.id, {"overseer_id": None}, commit=commit)
