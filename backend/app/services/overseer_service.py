"""The Overseer: one seat per vault, a capacity buff to the petition loop.

The chair can stay empty — petitions still run at base capacity. A dead holder is vacancy on
read, so there is no sweep to run. Vaults 99 and 66 govern themselves (``election_service``).
"""

from datetime import datetime
from typing import Any
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import CombatZonePartyStatus
from app.crud import dweller as dweller_crud
from app.crud import game_state_crud
from app.crud import vault as vault_crud
from app.crud.combat_zone import combat_zone_crud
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
from app.utils.time import utcnow


def authority(dweller: Dweller) -> int:
    """The seat's authority: charisma as production reads it, modifiers included."""
    return effective_charisma(dweller)


def case_capacity(charisma: int) -> int:
    """Cases a seated Overseer opens; 0 (vacancy) falls back to the base capacity."""
    return CASE_CAPACITY_WITH_OVERSEER if charisma > OVERSEER_AUTHORITY_THRESHOLD else CASE_CAPACITY_BASE


async def deployed_dweller_id(db_session: AsyncSession, vault_id: UUID) -> UUID | None:
    """Arena fighters are home for orders and votes. The Combat Zone party is away."""
    party = await combat_zone_crud.get_party_by_vault(db_session, vault_id)
    return party.dweller_id if party is not None and party.status != CombatZonePartyStatus.HOME else None


async def seat(db_session: AsyncSession, vault: Vault) -> tuple[Dweller | None, int]:
    """The seated Overseer and the cases the board opens; self-governed vaults skip the charisma gate."""
    government = vault_scenario_service.government(vault)
    if government == "assembly":
        return None, CASE_CAPACITY_WITH_OVERSEER  # Vault 66 has no chair; the assembly's authority opens it
    overseer = await get_overseer(db_session, vault)
    if overseer is None:
        return None, CASE_CAPACITY_BASE
    return overseer, CASE_CAPACITY_WITH_OVERSEER if government else case_capacity(authority(overseer))


_REFUSALS = {
    "elected": "The residents elect this vault's Overseer. Wait for the next election.",
    "assembly": "This vault is governed collectively. It has no Overseer to appoint.",
}


def refuse_when_self_governed(vault: Vault) -> None:
    if government := vault_scenario_service.government(vault):
        raise ValidationException(detail=_REFUSALS[government])


async def vault_clock(db_session: AsyncSession, vault_id: UUID) -> tuple[datetime, bool]:
    """(now, paused) for a vault: a paused vault's clock stands still at the moment it paused."""
    state = await game_state_crud.get_by_vault_id(db_session, vault_id)
    if state is not None and state.is_paused and state.paused_at is not None:
        return state.paused_at, True
    return utcnow(), False


async def order_record(db_session: AsyncSession, vault: Vault) -> dict[str, Any] | None:
    """Capture the death boundary before a recall, election or clock shift loses it."""
    record = vault.overseer_order
    if not record or "ended_at" in record or "dead_at" in record:
        return record
    if str(vault.overseer_id) != record["dweller_id"]:
        return None
    issuer = await dweller_crud.get_or_none(db_session, UUID(record["dweller_id"]))
    if issuer is None or issuer.vault_id != vault.id:
        return None
    if issuer.is_dead:
        return {
            **record,
            "dead_at": (issuer.death_timestamp or datetime.fromisoformat(record["issued_at"])).isoformat(),
        }
    return record


async def ended_order(db_session: AsyncSession, vault: Vault) -> dict[str, Any] | None:
    """End once, without paying for a suspension or resetting the daily wait."""
    record = await order_record(db_session, vault)
    if record is None or "ended_at" in record:
        return record or vault.overseer_order
    now, _ = await vault_clock(db_session, vault.id)
    return {**record, "ended_at": now.isoformat()}


async def resume_order(db_session: AsyncSession, vault: Vault, boundary: str) -> None:
    """Stage a closed suspension with the rebuild or revival, before its start is lost."""
    record = await order_record(db_session, vault)
    if not record or "ended_at" in record or boundary not in record:
        return
    now, _ = await vault_clock(db_session, vault.id)
    updated = dict(record)
    start = updated.pop(boundary)
    updated["gaps"] = [*record.get("gaps", []), [start, now.isoformat()]]
    vault.overseer_order = updated


async def _change_seat_transaction(
    db_session: AsyncSession, vault_id: UUID, overseer_id: UUID | None, *, commit: bool
) -> None:
    """Move the chair and end the running order, read under the vault lock so a concurrent order survives."""
    vault = await vault_crud.get_for_update(db_session, vault_id)
    if vault is None:
        raise ResourceNotFoundException(Vault, vault_id)
    if vault.overseer_id == overseer_id:
        await vault_crud.update(db_session, vault_id, {}, commit=commit)  # another request got here first
        return
    seat_change = {"overseer_id": overseer_id, "overseer_order": await ended_order(db_session, vault)}
    await vault_crud.update(db_session, vault_id, seat_change, commit=commit)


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
    refuse_when_self_governed(vault)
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
        await _change_seat_transaction(db_session, vault.id, dweller.id, commit=commit)
    return dweller


async def recall(db_session: AsyncSession, vault: Vault, *, commit: bool = True) -> None:
    """Clear the seat; recalling an empty chair is a no-op."""
    refuse_when_self_governed(vault)
    if vault.overseer_id is None:
        return
    await _change_seat_transaction(db_session, vault.id, None, commit=commit)
