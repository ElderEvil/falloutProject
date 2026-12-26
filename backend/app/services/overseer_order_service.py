"""Overseer orders: one standing order a day whose choices depend on who holds the chair.

The record on ``vault.overseer_order`` is both the running order and the daily lockout. Effects are derived
on read, so an order stops when its issuer dies, leaves the chair or loses the Office, while the wait for the
next one keeps running. The rules are in ``docs/backend/GAME_MECHANICS.md``.
"""

from collections.abc import Sequence
from dataclasses import asdict, dataclass
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import RaceEnum
from app.crud import dweller as dweller_crud
from app.crud import room as room_crud
from app.crud import vault as vault_crud
from app.models.dweller import Dweller
from app.models.vault import Vault
from app.options.overseer_orders import ORDER_TERM_HOURS, OVERSEER_ORDERS, OverseerOrder
from app.options.races import race_of
from app.schemas.overseer import (
    OverseerCandidateRead,
    OverseerOrderEffectRead,
    OverseerOrderOptionRead,
    OverseerOrdersRead,
)
from app.services.overseer_service import (
    authority,
    case_capacity,
    get_overseer,
    order_record,
    refuse_when_self_governed,
    vault_clock,
)
from app.services.vault.scenario_service import vault_scenario_service
from app.utils.exceptions import ResourceConflictException, ValidationException
from app.utils.objective_constants import OVERSEERS_OFFICE_ROOM_TYPE, normalize_room_type

TERM = timedelta(hours=ORDER_TERM_HOURS)


@dataclass(frozen=True)
class StandingOrder:
    """An order in force and the window it covers."""

    order: OverseerOrder
    issued_at: datetime
    ends_at: datetime
    gaps: tuple[tuple[datetime, datetime], ...] = ()

    def covers(self, at: datetime) -> bool:
        return self.issued_at <= at < self.ends_at and not any(a <= at < b for a, b in self.gaps)

    def share(self, start: datetime, seconds: float) -> float:
        """How much of the ``seconds`` after ``start`` the order covers, 0 to 1."""
        end = start + timedelta(seconds=seconds)
        # Death and demolition can overlap. Advance once through their union.
        cursor = max(start, self.issued_at)
        end = min(end, self.ends_at)
        covered = 0.0
        for left, right in self.gaps:
            covered += max(0.0, (min(left, end) - cursor).total_seconds())
            cursor = max(cursor, right)
        covered += max(0.0, (end - cursor).total_seconds())
        return min(1.0, max(0.0, covered) / seconds) if seconds > 0 else 0.0


def _issued_at(record: dict[str, Any]) -> datetime:
    return datetime.fromisoformat(record["issued_at"])


async def _has_office(db_session: AsyncSession, vault_id: UUID) -> bool:
    names = await room_crud.get_names_by_vault(db_session, vault_id)
    return any(normalize_room_type(name) == OVERSEERS_OFFICE_ROOM_TYPE for name in names)


async def standing_order(db_session: AsyncSession, vault: Vault) -> StandingOrder | None:
    """Keep the historical window even when the order is no longer active."""
    record = await order_record(db_session, vault)
    if not record or (order := OVERSEER_ORDERS.get(record["key"])) is None:
        return None
    if not ("ended_at" in record or "missing_at" in record or await _has_office(db_session, vault.id)):
        return None
    issued_at = _issued_at(record)
    end = issued_at + TERM
    for key in ("ended_at", "missing_at", "dead_at"):
        if key in record:
            end = min(end, datetime.fromisoformat(record[key]))
    gaps = sorted((datetime.fromisoformat(a), datetime.fromisoformat(b)) for a, b in record.get("gaps", []))
    return StandingOrder(order, issued_at, end, tuple(gaps))


async def current_order(db_session: AsyncSession, vault: Vault) -> OverseerOrder | None:
    """The order in force right now."""
    standing = await standing_order(db_session, vault)
    if standing is None:
        return None
    now, _paused = await vault_clock(db_session, vault.id)
    return standing.order if standing.covers(now) else None


def _with_family(living: Sequence[Dweller]) -> set[UUID]:
    """Everyone with a living partner, child or parent among these dwellers."""
    ids = {dweller.id for dweller in living}
    family: set[UUID] = set()
    for dweller in living:
        parents = ids & {dweller.parent_1_id, dweller.parent_2_id}
        family |= parents | (ids & {dweller.partner_id})
        if parents:
            family.add(dweller.id)
    return family


async def _has_family(db_session: AsyncSession, vault_id: UUID, overseer: Dweller) -> bool:
    return overseer.id in _with_family(await dweller_crud.get_living_in_vault(db_session, vault_id))


async def candidates(db_session: AsyncSession, vault: Vault) -> list[OverseerCandidateRead]:
    """Every adult who may take the chair with what they would bring, the most useful first."""
    refuse_when_self_governed(vault)
    living = await dweller_crud.get_living_with_equipment(db_session, vault.id)
    family = _with_family(living)
    offers = [
        OverseerCandidateRead(
            dweller_id=dweller.id,
            name=dweller.display_name,
            race=(race_of(dweller) or RaceEnum.HUMAN).replace("_", " ").capitalize(),
            order_keys=[
                order.key
                for order in OVERSEER_ORDERS.values()
                if not order.for_anyone and not _locked_reason(order, dweller, dweller.id in family)
            ],
            capacity=case_capacity(authority(dweller)),
        )
        for dweller in living
        if dweller.is_mature
    ]
    return sorted(offers, key=lambda offer: (-len(offer.order_keys), -offer.capacity, offer.name))


def _locked_reason(order: OverseerOrder, overseer: Dweller | None, has_family: bool) -> str | None:
    if overseer is None:
        return "Appoint an Overseer first"
    if order.race is not None and race_of(overseer) != order.race:
        return f"Needs a {order.race.value.replace('_', ' ')} Overseer"
    if order.needs_family and not has_family:
        return "Needs an Overseer with family in the vault"
    return None


async def orders_state(db_session: AsyncSession, vault: Vault) -> OverseerOrdersRead | None:
    """The Office's order desk, or None in Vault 66, which has no Overseer."""
    if vault_scenario_service.government(vault) == "assembly":
        return None
    return await _desk(db_session, vault, await get_overseer(db_session, vault))


async def _desk(db_session: AsyncSession, vault: Vault, overseer: Dweller | None) -> OverseerOrdersRead:
    has_family = overseer is not None and await _has_family(db_session, vault.id, overseer)
    now, paused = await vault_clock(db_session, vault.id)
    active = await current_order(db_session, vault)
    next_order_at = _issued_at(vault.overseer_order) + TERM if vault.overseer_order else None
    return OverseerOrdersRead(
        active_key=active.key if active else None,
        next_order_at=next_order_at if next_order_at is not None and next_order_at > now else None,
        paused=paused,
        options=[
            OverseerOrderOptionRead(
                key=order.key,
                label=order.label,
                effects=[OverseerOrderEffectRead(**asdict(effect)) for effect in order.effects],
                for_anyone=order.for_anyone,
                locked_reason=_locked_reason(order, overseer, has_family),
            )
            for order in OVERSEER_ORDERS.values()
        ],
    )


async def issue(db_session: AsyncSession, vault_id: UUID, order_key: str, overseer_id: UUID) -> OverseerOrdersRead:
    """Issue today's order in the named Overseer's name; everything is rechecked under the vault row lock."""
    order = OVERSEER_ORDERS.get(order_key)
    if order is None:
        raise ValidationException(detail="Unknown order")
    vault = await vault_crud.get_for_update(db_session, vault_id)
    overseer = None if vault is None else await get_overseer(db_session, vault)
    if vault is None or overseer is None or overseer.id != overseer_id:
        raise ResourceConflictException(detail="The Overseer has changed. Check the Office and try again.")
    if vault_scenario_service.government(vault) == "assembly":
        raise ValidationException(detail="This vault is governed collectively. It has no Overseer to give orders.")
    if not await _has_office(db_session, vault_id):
        raise ResourceConflictException(detail="Build the Overseer's Office to give orders.")
    now, paused = await vault_clock(db_session, vault_id)
    if paused:
        raise ResourceConflictException(detail="Resume the vault before giving an order.")
    if vault.overseer_order and _issued_at(vault.overseer_order) + TERM > now:
        raise ResourceConflictException(detail="Only one order can be given a day.")
    if reason := _locked_reason(order, overseer, await _has_family(db_session, vault_id, overseer)):
        raise ValidationException(detail=reason)
    record = {"key": order.key, "dweller_id": str(overseer.id), "issued_at": now.isoformat()}
    await vault_crud.update(db_session, vault_id, {"overseer_order": record})
    await db_session.refresh(vault)
    return await _desk(db_session, vault, overseer)


async def shift_order_clock(db_session: AsyncSession, vault_id: UUID, paused_for: timedelta) -> None:
    """Move the order's window forward by the paused span, as the other timed subsystems do on resume."""
    vault = await vault_crud.get(db_session, vault_id)
    if vault is None or not vault.overseer_order:
        return
    record = dict(await order_record(db_session, vault) or vault.overseer_order)
    if "gaps" in record:
        record["gaps"] = [
            [(datetime.fromisoformat(t) + paused_for).isoformat() for t in pair] for pair in record["gaps"]
        ]
    for key in record.keys() & {"issued_at", "ended_at", "missing_at", "dead_at"}:
        record[key] = (datetime.fromisoformat(record[key]) + paused_for).isoformat()
    vault.overseer_order = record
    db_session.add(vault)
