"""Envoy Terminal: flag gating, the hail proximity gate, first contact and lockouts."""

from collections.abc import AsyncGenerator
from datetime import UTC, datetime, timedelta
from math import hypot
from uuid import UUID, uuid4

import pytest
import pytest_asyncio
from sqlalchemy import select
from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.api.deps import get_current_active_user
from app.core.enums import (
    DiplomaticFilingKind,
    DwellerLocationRelationEnum,
    DwellerStatusEnum,
    LocationTypeEnum,
    PlaceKindEnum,
    VaultRelationStatus,
)
from app.core.game_config import game_config
from app.crud.vault_relation import ordered_pair
from app.crud.vault_relation import vault_relation as relation_crud
from app.crud.vault_slot import vault_slot
from app.models.diplomatic_filing import DiplomaticFiling
from app.models.dweller import Dweller
from app.models.user import User
from app.models.vault_relation import VaultRelation
from app.models.world_location import DwellerLocation, VaultLocationState, WorldLocation
from app.schemas.dweller import DwellerCreate
from app.schemas.envoy import EnvoySignalRead
from app.services.diplomacy_upkeep_service import settle_upkeep
from app.services.envoy_service import EnvoyService
from app.tests.factory.dwellers import create_rush_dweller_payload
from app.utils.diplomacy import war_upkeep_for_days
from app.utils.time import utcnow
from app.utils.vault_slots import slot_coords
from main import app


@pytest.fixture(autouse=True)
def _vault_diplomacy_enabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(game_config.features, "vault_diplomacy", True)


@pytest_asyncio.fixture(name="owner")
async def owner_fixture(user: User) -> AsyncGenerator[User]:
    app.dependency_overrides[get_current_active_user] = lambda: user
    try:
        yield user
    finally:
        app.dependency_overrides.pop(get_current_active_user, None)


def _instant(value: str) -> datetime:
    return datetime.fromisoformat(value)


async def _claim(async_session: AsyncSession, *vaults) -> list[int]:
    """Give each vault a slot on the shared atlas (reusing one a fixture already claimed)."""
    indices = []
    for vault in vaults:
        existing = await vault_slot.get_by_vault(async_session, vault.id)
        slot = (
            existing
            if existing is not None
            else await vault_slot.claim_next(db_session=async_session, vault_id=vault.id)
        )
        indices.append(slot.slot_index)
    return indices


async def _visit(async_session: AsyncSession, vault_id, coords: tuple[float, float]) -> None:
    """Record a visited place the way a dweller's trip does: a dweller link, plus a fog state."""
    name = f"Relay {coords[0]}-{coords[1]}"
    place = WorldLocation(
        name=name, normalized_name=name.lower(), kind=PlaceKindEnum.PLACE, coord_x=coords[0], coord_y=coords[1]
    )
    async_session.add(place)
    await async_session.flush()
    async_session.add(VaultLocationState(vault_id=vault_id, location_id=place.id, type=LocationTypeEnum.DISCOVERY))
    dweller = (
        await async_session.execute(select(Dweller).where(Dweller.vault_id == vault_id).limit(1))
    ).scalar_one_or_none()
    if dweller is None:
        dweller = await crud.dweller.create(
            db_session=async_session,
            obj_in=DwellerCreate(**create_rush_dweller_payload(), vault_id=vault_id),
        )
    async_session.add(
        DwellerLocation(
            dweller_id=dweller.id,
            location_id=place.id,
            relation=DwellerLocationRelationEnum.VISITED,
            is_unlocked=True,
        )
    )
    await async_session.commit()


async def _hail(client, vault, target):
    return await client.post(f"/vaults/{vault.id}/envoy/hail", json={"target_vault_id": str(target.id)})


def _signal(payload: list[dict], other) -> dict:
    return next(row for row in payload if row["vault_id"] == str(other.id))


async def test_flag_off_returns_404_on_envoy_routes(async_client, owner, vault, monkeypatch) -> None:
    monkeypatch.setattr(game_config.features, "vault_diplomacy", False)
    absent = "00000000-0000-0000-0000-000000000000"
    responses = [
        await async_client.get(f"/vaults/{vault.id}/envoy/signals"),
        await async_client.post(f"/vaults/{vault.id}/envoy/hail", json={"target_vault_id": absent}),
        await async_client.post(
            f"/vaults/{vault.id}/envoy/treaties", json={"target_vault_id": absent, "kind": "ACCORD"}
        ),
        await async_client.post(f"/vaults/{vault.id}/envoy/declare", json={"target_vault_id": absent}),
        await async_client.post(f"/vaults/{vault.id}/envoy/filings/{absent}/respond", json={"accept": True}),
        await async_client.get(f"/vaults/{vault.id}/envoy/log"),
        await async_client.get(f"/vaults/{vault.id}/envoy/config"),
        await async_client.get(f"/vaults/{vault.id}/envoy/defence"),
        await async_client.post(f"/vaults/{vault.id}/envoy/radio-code"),
        await async_client.post(f"/vaults/{vault.id}/envoy/find", json={"code": "ABCDEF012345"}),
    ]
    assert all(response.status_code == 404 for response in responses)


async def test_defence_preview_is_private_and_tracks_door_availability(
    async_client, owner, vault, user_with_vault, room, dweller, async_session
) -> None:
    _, other = user_with_vault
    assert (await async_client.get(f"/vaults/{other.id}/envoy/defence")).status_code == 404

    room.name = "Vault Door"
    room.coordinate_x = room.coordinate_y = 0
    room.size = 6
    dweller.room_id = room.id
    dweller.status = DwellerStatusEnum.WORKING
    await async_session.commit()

    path = f"/vaults/{vault.id}/envoy/defence"
    await async_session.refresh(dweller, ["weapon", "outfit"])
    power = round(dweller.combat_power, 3)
    assert (await async_client.get(path)).json() == {
        "room_name": "Vault Door",
        "guards": [{"dweller_id": str(dweller.id), "name": dweller.display_name, "power": power}],
        "total_power": power,
    }

    dweller.status = DwellerStatusEnum.FIGHTING
    await async_session.commit()
    assert (await async_client.get(path)).json() == {"room_name": None, "guards": [], "total_power": 0}


async def test_signals_list_only_vaults_your_dwellers_have_found(
    async_client, owner, vault, user_with_vault, async_session
) -> None:
    _other_user, other = user_with_vault
    mine, theirs = await _claim(async_session, vault, other)
    their_coords = slot_coords(theirs)

    # Never travelled near it: the vault is not on your terminal at all.
    unseen = await async_client.get(f"/vaults/{vault.id}/envoy/signals")
    assert unseen.status_code == 200, unseen.text
    assert all(row["vault_id"] != str(other.id) for row in unseen.json())

    # Found, but outside radio range: it appears and cannot be hailed.
    found_at = (their_coords[0] + game_config.diplomacy.hail_radius + 2, their_coords[1])
    await _visit(async_session, vault.id, found_at)
    distant = _signal((await async_client.get(f"/vaults/{vault.id}/envoy/signals")).json(), other)
    assert distant["status"] == "UNMET"
    assert distant["can_hail"] is False
    assert distant["standing"] == 0
    assert distant["distance"] > game_config.diplomacy.hail_radius

    # Standing beside it: in range, hailable.
    await _visit(async_session, vault.id, their_coords)
    signal = _signal((await async_client.get(f"/vaults/{vault.id}/envoy/signals")).json(), other)
    assert signal["can_hail"] is True
    mine_coords = slot_coords(mine)
    assert signal["distance"] == round(hypot(their_coords[0] - mine_coords[0], their_coords[1] - mine_coords[1]), 1)


async def test_hail_files_one_pending_offer_that_reaches_the_targets_log(
    async_client, owner, vault, user_with_vault, async_session
) -> None:
    other_user, other = user_with_vault
    _mine, theirs = await _claim(async_session, vault, other)
    await _visit(async_session, vault.id, slot_coords(theirs))

    filed = await _hail(async_client, vault, other)
    assert filed.status_code == 201, filed.text
    body = filed.json()
    assert body["kind"] == "HAIL"
    assert body["status"] == "PENDING"
    assert body["incoming"] is False
    assert body["responded_at"] is None
    ttl = timedelta(hours=game_config.diplomacy.filing_ttl_hours)
    assert abs(_instant(body["expires_at"]) - _instant(body["created_at"]) - ttl) < timedelta(seconds=5)

    own_log = await async_client.get(f"/vaults/{vault.id}/envoy/log")
    assert [row["filing_id"] for row in own_log.json()] == [body["filing_id"]]
    assert own_log.json()[0]["incoming"] is False

    app.dependency_overrides[get_current_active_user] = lambda: other_user
    inbox = await async_client.get(f"/vaults/{other.id}/envoy/log")
    assert inbox.status_code == 200
    assert inbox.json()[0]["incoming"] is True
    signals = await async_client.get(f"/vaults/{other.id}/envoy/signals")
    assert _signal(signals.json(), vault)["incoming_hail"] is True


async def test_hail_rejects_out_of_range_self_and_duplicate(
    async_client, owner, vault, user_with_vault, async_session
) -> None:
    _other_user, other = user_with_vault
    _mine, theirs = await _claim(async_session, vault, other)

    out_of_range = await _hail(async_client, vault, other)
    assert out_of_range.status_code == 400, out_of_range.text
    self_hail = await _hail(async_client, vault, vault)
    assert self_hail.status_code == 400, self_hail.text

    await _visit(async_session, vault.id, slot_coords(theirs))
    assert (await _hail(async_client, vault, other)).status_code == 201
    duplicate = await _hail(async_client, vault, other)
    assert duplicate.status_code == 409, duplicate.text


async def test_being_hailed_waives_range_for_the_answer(
    async_client, owner, vault, user_with_vault, async_session
) -> None:
    other_user, other = user_with_vault
    mine, _theirs = await _claim(async_session, vault, other)
    await _visit(async_session, other.id, slot_coords(mine))

    app.dependency_overrides[get_current_active_user] = lambda: other_user
    assert (await _hail(async_client, other, vault)).status_code == 201

    app.dependency_overrides[get_current_active_user] = lambda: owner
    reach_back = await _hail(async_client, vault, other)  # no visit on this side at all
    assert reach_back.status_code == 201, reach_back.text
    # Hand the identity back: a leaked override would authenticate every later test as this user.
    app.dependency_overrides.pop(get_current_active_user, None)


async def test_a_vault_without_a_slot_can_still_hail(
    async_client, owner, vault, user_with_vault, async_session
) -> None:
    """The radius is measured from our dwellers' feet, so our own atlas slot is not a precondition."""
    _other_user, other = user_with_vault
    _mine, theirs = await _claim(async_session, vault, other)
    await _visit(async_session, vault.id, slot_coords(theirs))

    own_slot = await vault_slot.get_by_vault(async_session, vault.id)
    assert own_slot is not None
    await async_session.delete(own_slot)
    await async_session.commit()

    signals = await async_client.get(f"/vaults/{vault.id}/envoy/signals")
    assert signals.status_code == 200, signals.text
    assert _signal(signals.json(), other)["can_hail"] is True
    filed = await _hail(async_client, vault, other)
    assert filed.status_code == 201, filed.text


async def test_a_superuser_sees_every_vault_on_the_atlas(
    async_client, owner, vault, user_with_vault, async_session, superuser
) -> None:
    """Fog is a player rule; an overseer looking at the registry keeps the whole picture."""
    _other_user, other = user_with_vault
    await _claim(async_session, vault, other)

    as_player = await async_client.get(f"/vaults/{vault.id}/envoy/signals")
    assert as_player.status_code == 200, as_player.text
    assert all(row["vault_id"] != str(other.id) for row in as_player.json())

    app.dependency_overrides[get_current_active_user] = lambda: superuser
    try:
        as_overseer = await async_client.get(f"/vaults/{vault.id}/envoy/signals")
    finally:
        app.dependency_overrides[get_current_active_user] = lambda: owner
    assert as_overseer.status_code == 200, as_overseer.text
    assert _signal(as_overseer.json(), other)["status"] == "UNMET"


def _signal_row(**overrides) -> EnvoySignalRead:
    base = {
        "vault_id": uuid4(),
        "number": 1,
        "owner_username": "Overseer",
        "status": VaultRelationStatus.UNMET,
        "standing": 0,
        "distance": 5.0,
        "can_hail": False,
        "incoming_hail": False,
        "trade_locked": False,
        "upkeep_per_day": 0,
    }
    return EnvoySignalRead(**{**base, **overrides})


def test_signals_put_a_waiting_hail_first_then_the_most_recently_active() -> None:
    quiet = _signal_row(number=1, distance=1.0)
    busy = _signal_row(number=2, distance=9.0, last_activity=datetime(2026, 12, 11, 12, 0, tzinfo=UTC))
    waiting = _signal_row(number=3, distance=40.0, incoming_hail=True)

    ordered = EnvoyService._most_active_first([quiet, busy, waiting])

    assert [row.number for row in ordered] == [3, 2, 1]
    # With no activity on either side, the nearer vault still comes first.
    assert [
        row.number for row in EnvoyService._most_active_first([busy, quiet, _signal_row(number=4, distance=0.5)])
    ] == [2, 4, 1]


async def test_accepting_a_hail_opens_contact_and_pays_standing_once(
    async_client, owner, vault, user_with_vault, async_session
) -> None:
    other_user, other = user_with_vault
    _mine, theirs = await _claim(async_session, vault, other)
    await _visit(async_session, vault.id, slot_coords(theirs))
    filing_id = (await _hail(async_client, vault, other)).json()["filing_id"]

    app.dependency_overrides[get_current_active_user] = lambda: other_user
    accepted = await async_client.post(f"/vaults/{other.id}/envoy/filings/{filing_id}/respond", json={"accept": True})
    assert accepted.status_code == 200, accepted.text
    assert accepted.json()["status"] == "ACCEPTED"
    assert accepted.json()["responded_at"] is not None

    signal = _signal((await async_client.get(f"/vaults/{other.id}/envoy/signals")).json(), vault)
    assert signal["status"] == "CONTACT"
    assert signal["standing"] == 5
    assert signal["met_at"] is not None
    assert signal["can_hail"] is False

    app.dependency_overrides[get_current_active_user] = lambda: owner
    again = await _hail(async_client, vault, other)
    assert again.status_code == 409, again.text


async def test_refusing_locks_the_line_for_the_configured_hours(
    async_client, owner, vault, user_with_vault, async_session
) -> None:
    other_user, other = user_with_vault
    _mine, theirs = await _claim(async_session, vault, other)
    await _visit(async_session, vault.id, slot_coords(theirs))
    filing_id = (await _hail(async_client, vault, other)).json()["filing_id"]

    app.dependency_overrides[get_current_active_user] = lambda: other_user
    refused = await async_client.post(f"/vaults/{other.id}/envoy/filings/{filing_id}/respond", json={"accept": False})
    assert refused.status_code == 200, refused.text
    assert refused.json()["status"] == "REFUSED"

    signal = _signal((await async_client.get(f"/vaults/{other.id}/envoy/signals")).json(), vault)
    assert signal["status"] == "UNMET"
    assert signal["standing"] == -5
    assert signal["locked_until"] is not None
    assert _instant(signal["locked_until"]) > utcnow()

    app.dependency_overrides[get_current_active_user] = lambda: owner
    blocked = await _hail(async_client, vault, other)
    assert blocked.status_code == 409, blocked.text


async def test_a_lapsed_offer_charges_the_pair_whichever_side_notices_first(
    async_client, owner, vault, user_with_vault, async_session
) -> None:
    """The pair pays for the silence; who happens to look first must not change that.

    The sender's own sweep expires the row, which is the only chance anyone gets to bill it — a
    skipped charge there would pay the pair for ignoring an offer.
    """
    _other_user, other = user_with_vault
    _mine, theirs = await _claim(async_session, vault, other)
    await _visit(async_session, vault.id, slot_coords(theirs))
    filing_id = (await _hail(async_client, vault, other)).json()["filing_id"]

    filing = (
        await async_session.execute(select(DiplomaticFiling).where(DiplomaticFiling.id == UUID(filing_id)))
    ).scalar_one()
    filing.expires_at = utcnow() - timedelta(hours=1)
    async_session.add(filing)
    await async_session.commit()

    # The sender reads first: the pair is charged there, not owed to the recipient's later sweep.
    resp = await async_client.get(f"/vaults/{vault.id}/envoy/signals")
    assert resp.status_code == 200, resp.text
    mine = _signal(resp.json(), other)
    assert mine["standing"] == -5
    assert mine["locked_until"] is not None

    # A later sweep finds the row already EXPIRED, so the pair is not billed twice.
    await async_client.get(f"/vaults/{vault.id}/envoy/log")
    again = _signal((await async_client.get(f"/vaults/{vault.id}/envoy/signals")).json(), other)
    assert again["standing"] == -5


async def test_an_overdue_filing_expires_on_read_and_cannot_be_answered(
    async_client, owner, vault, user_with_vault, async_session
) -> None:
    other_user, other = user_with_vault
    _mine, theirs = await _claim(async_session, vault, other)
    await _visit(async_session, vault.id, slot_coords(theirs))
    filing_id = (await _hail(async_client, vault, other)).json()["filing_id"]

    filing = (
        await async_session.execute(select(DiplomaticFiling).where(DiplomaticFiling.id == UUID(filing_id)))
    ).scalar_one()
    filing.expires_at = utcnow() - timedelta(hours=1)
    async_session.add(filing)
    await async_session.commit()

    app.dependency_overrides[get_current_active_user] = lambda: other_user
    late = await async_client.post(f"/vaults/{other.id}/envoy/filings/{filing_id}/respond", json={"accept": True})
    assert late.status_code == 400, late.text
    assert late.json()["detail"] == "This filing has expired."
    log = await async_client.get(f"/vaults/{other.id}/envoy/log")
    assert log.json()[0]["status"] == "EXPIRED"

    # Silence is a refusal that writes itself: same standing, same lock, no cheaper than a no.
    signal = _signal((await async_client.get(f"/vaults/{other.id}/envoy/signals")).json(), vault)
    assert signal["standing"] == -5
    assert signal["locked_until"] is not None


async def test_the_insert_race_recovery_reads_the_winner_under_the_same_lock(
    async_session, vault, user_with_vault, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A lost insert race must re-read the winning pair row with the lock the caller asked for."""
    _other_user, other = user_with_vault
    low, high = ordered_pair(vault.id, other.id)
    real_get_pair = relation_crud.get_pair
    locks: list[bool] = []

    async def _racing_get_pair(db, *, vault_id, other_vault_id, for_update=False):
        locks.append(for_update)
        if len(locks) == 1:
            # The other vault's hail wins the insert between our read and our flush.
            db.add(VaultRelation(vault_a_id=low, vault_b_id=high))
            await db.commit()
            return None
        return await real_get_pair(db, vault_id=vault_id, other_vault_id=other_vault_id)

    monkeypatch.setattr(relation_crud, "get_pair", _racing_get_pair)
    relation = await relation_crud.get_or_create(
        async_session, vault_id=vault.id, other_vault_id=other.id, for_update=True
    )

    assert relation.vault_a_id == low
    assert locks == [True, True]


async def test_a_filing_that_fails_after_staging_leaves_no_orphan_relation(
    async_client, owner, vault, user_with_vault, async_session, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Late failure: the pair row staged by the hail rolls back with the filing."""
    _other_user, other = user_with_vault
    _mine, theirs = await _claim(async_session, vault, other)
    await _visit(async_session, vault.id, slot_coords(theirs))

    async def _explode(*_args, **_kwargs):
        raise RuntimeError("storage fell over")

    monkeypatch.setattr("app.services.envoy_service.filing_crud.create", _explode)
    with pytest.raises(RuntimeError):
        await _hail(async_client, vault, other)
    monkeypatch.undo()

    # The failed request's transaction is discarded the way connection teardown discards it;
    # only then does a surviving row mean the pair was actually committed.
    await async_session.rollback()
    assert (await async_session.execute(select(VaultRelation))).scalars().all() == []


async def test_crossed_hails_share_one_relation_and_pay_standing_once(
    async_client, owner, vault, user_with_vault, async_session
) -> None:
    other_user, other = user_with_vault
    mine, theirs = await _claim(async_session, vault, other)
    await _visit(async_session, vault.id, slot_coords(theirs))
    await _visit(async_session, other.id, slot_coords(mine))

    my_filing = (await _hail(async_client, vault, other)).json()["filing_id"]
    app.dependency_overrides[get_current_active_user] = lambda: other_user
    their_filing = (await _hail(async_client, other, vault)).json()["filing_id"]

    first = await async_client.post(f"/vaults/{other.id}/envoy/filings/{my_filing}/respond", json={"accept": True})
    assert first.status_code == 200, first.text

    app.dependency_overrides[get_current_active_user] = lambda: owner
    second = await async_client.post(f"/vaults/{vault.id}/envoy/filings/{their_filing}/respond", json={"accept": True})
    assert second.status_code == 200, second.text

    signal = _signal((await async_client.get(f"/vaults/{vault.id}/envoy/signals")).json(), other)
    assert signal["status"] == "CONTACT"
    assert signal["standing"] == 5


async def test_config_reports_the_effective_knobs(async_client, owner, vault, user_with_vault, async_session) -> None:
    _other_user, other = user_with_vault
    await _claim(async_session, vault, other)

    config = await async_client.get(f"/vaults/{vault.id}/envoy/config")
    assert config.status_code == 200, config.text
    body = config.json()
    assert body["enabled"] is True
    assert body["trade_gate"] == "standoff"
    assert body["hail_radius"] == game_config.diplomacy.hail_radius
    assert body["filing_ttl_hours"] == game_config.diplomacy.filing_ttl_hours
    assert body["refusal_lock_hours"] == game_config.diplomacy.refusal_lock_hours
    assert body["stake_max"] == game_config.diplomacy.stake_max
    assert body["accord_upkeep"] == game_config.diplomacy.accord_upkeep
    assert body["compact_upkeep"] == game_config.diplomacy.compact_upkeep
    assert body["war_upkeep_per_level"] == game_config.diplomacy.war_upkeep_per_level
    assert body["ceasefire_days"] == game_config.diplomacy.ceasefire_days


async def _relation(async_session: AsyncSession, vault, other, status: VaultRelationStatus, **fields) -> VaultRelation:
    """Seed (or re-status) the pair row directly; treaty paths never accept a client-set status."""
    low, high = ordered_pair(vault.id, other.id)
    row = (
        await async_session.execute(
            select(VaultRelation).where(VaultRelation.vault_a_id == low, VaultRelation.vault_b_id == high)
        )
    ).scalar_one_or_none()
    if row is None:
        row = VaultRelation(vault_a_id=low, vault_b_id=high)
        async_session.add(row)
    row.status = status
    for key, value in fields.items():
        setattr(row, key, value)
    await async_session.commit()
    return row


async def _treaty(client, vault, other, kind: str):
    return await client.post(
        f"/vaults/{vault.id}/envoy/treaties",
        json={"target_vault_id": str(other.id), "kind": kind},
    )


async def _caps(async_session: AsyncSession, vault) -> int:
    await async_session.refresh(vault)
    return vault.bottle_caps


async def test_accord_filing_eligibility_matrix(async_client, owner, vault, user_with_vault, async_session) -> None:
    _other_user, other = user_with_vault

    hail = await _treaty(async_client, vault, other, "HAIL")
    assert hail.status_code == 400, hail.text

    unmet = await _treaty(async_client, vault, other, "ACCORD")
    assert unmet.status_code == 409, unmet.text

    await _relation(async_session, vault, other, VaultRelationStatus.ACCORD)
    from_accord = await _treaty(async_client, vault, other, "ACCORD")
    assert from_accord.status_code == 409, from_accord.text

    await _relation(async_session, vault, other, VaultRelationStatus.WAR)
    from_war = await _treaty(async_client, vault, other, "ACCORD")
    assert from_war.status_code == 409, from_war.text

    await _relation(async_session, vault, other, VaultRelationStatus.CEASEFIRE, ceasefire_until=None)
    filed = await _treaty(async_client, vault, other, "ACCORD")
    assert filed.status_code == 201, filed.text
    assert filed.json()["kind"] == "ACCORD"
    assert filed.json()["status"] == "PENDING"
    assert filed.json()["terms"] == {}

    duplicate = await _treaty(async_client, vault, other, "ACCORD")
    assert duplicate.status_code == 409, duplicate.text


async def test_compact_requires_an_accord(async_client, owner, vault, user_with_vault, async_session) -> None:
    _other_user, other = user_with_vault

    await _relation(async_session, vault, other, VaultRelationStatus.CONTACT)
    refused = await _treaty(async_client, vault, other, "COMPACT")
    assert refused.status_code == 409, refused.text

    await _relation(async_session, vault, other, VaultRelationStatus.ACCORD)
    filed = await _treaty(async_client, vault, other, "COMPACT")
    assert filed.status_code == 201, filed.text
    assert filed.json()["kind"] == "COMPACT"


async def test_ceasefire_requires_a_war(async_client, owner, vault, user_with_vault, async_session) -> None:
    _other_user, other = user_with_vault

    await _relation(async_session, vault, other, VaultRelationStatus.ACCORD)
    refused = await _treaty(async_client, vault, other, "CEASEFIRE")
    assert refused.status_code == 409, refused.text

    await _relation(async_session, vault, other, VaultRelationStatus.WAR)
    filed = await _treaty(async_client, vault, other, "CEASEFIRE")
    assert filed.status_code == 201, filed.text
    assert filed.json()["kind"] == "CEASEFIRE"


async def test_accepting_a_treaty_moves_the_ladder_and_starts_its_clock(
    async_client, owner, vault, user_with_vault, async_session
) -> None:
    other_user, other = user_with_vault
    await _claim(async_session, vault, other)
    await _relation(async_session, vault, other, VaultRelationStatus.CONTACT, standing=5)
    started = utcnow()

    filing_id = (await _treaty(async_client, vault, other, "ACCORD")).json()["filing_id"]
    app.dependency_overrides[get_current_active_user] = lambda: other_user
    accepted = await async_client.post(f"/vaults/{other.id}/envoy/filings/{filing_id}/respond", json={"accept": True})
    assert accepted.status_code == 200, accepted.text

    signal = _signal((await async_client.get(f"/vaults/{other.id}/envoy/signals")).json(), vault)
    assert signal["status"] == "ACCORD"
    # Kept word: the pair was at 5 and an answered accord is worth 5 more.
    assert signal["standing"] == 10
    assert signal["upkeep_per_day"] == game_config.diplomacy.accord_upkeep
    assert signal["trade_locked"] is False  # standoff gate closes nothing
    assert _instant(signal["status_since"]) >= started - timedelta(seconds=5)
    row = await relation_crud.get_pair(async_session, vault_id=vault.id, other_vault_id=other.id)
    assert row.settled_at is not None
    assert row.ceasefire_until is None

    app.dependency_overrides[get_current_active_user] = lambda: owner
    compact_id = (await _treaty(async_client, vault, other, "COMPACT")).json()["filing_id"]
    app.dependency_overrides[get_current_active_user] = lambda: other_user
    accepted = await async_client.post(f"/vaults/{other.id}/envoy/filings/{compact_id}/respond", json={"accept": True})
    assert accepted.status_code == 200, accepted.text

    signal = _signal((await async_client.get(f"/vaults/{other.id}/envoy/signals")).json(), vault)
    assert signal["status"] == "COMPACT"
    assert signal["upkeep_per_day"] == game_config.diplomacy.compact_upkeep


async def test_an_accord_offered_before_a_war_cannot_end_it(
    async_client, owner, vault, user_with_vault, async_session
) -> None:
    """An offer must not outrank the rung its pair reached after it was filed."""
    other_user, other = user_with_vault
    await _relation(async_session, vault, other, VaultRelationStatus.CONTACT)
    filing_id = (await _treaty(async_client, vault, other, "ACCORD")).json()["filing_id"]

    declared = await async_client.post(f"/vaults/{vault.id}/envoy/declare", json={"target_vault_id": str(other.id)})
    assert declared.status_code == 201, declared.text

    app.dependency_overrides[get_current_active_user] = lambda: other_user
    stale = await async_client.post(f"/vaults/{other.id}/envoy/filings/{filing_id}/respond", json={"accept": True})
    assert stale.status_code == 409, stale.text

    row = await relation_crud.get_pair(async_session, vault_id=vault.id, other_vault_id=other.id)
    assert row is not None
    assert VaultRelationStatus(row.status) == VaultRelationStatus.WAR
    app.dependency_overrides[get_current_active_user] = lambda: owner


async def test_declaring_war_from_unmet_is_refused_and_from_an_accord_is_allowed(
    async_client, owner, vault, user_with_vault, async_session
) -> None:
    _other_user, other = user_with_vault
    await _claim(async_session, vault, other)

    unmet = await async_client.post(f"/vaults/{vault.id}/envoy/declare", json={"target_vault_id": str(other.id)})
    assert unmet.status_code == 409, unmet.text

    await _relation(
        async_session,
        vault,
        other,
        VaultRelationStatus.ACCORD,
        standing=0,
        ceasefire_until=utcnow() + timedelta(days=1),
    )
    declared = await async_client.post(f"/vaults/{vault.id}/envoy/declare", json={"target_vault_id": str(other.id)})
    assert declared.status_code == 201, declared.text
    body = declared.json()
    assert body["status"] == "WAR"
    assert body["standing"] == -25
    assert body["war_started_at"] is not None
    assert body["ceasefire_until"] is None

    signal = _signal((await async_client.get(f"/vaults/{vault.id}/envoy/signals")).json(), other)
    assert signal["status"] == "WAR"
    assert signal["trade_locked"] is True
    assert signal["war_days"] == 0
    assert signal["upkeep_per_day"] == game_config.diplomacy.war_upkeep_per_level


async def test_settle_upkeep_charges_whole_days_only(async_session, vault, user_with_vault) -> None:
    _other_user, other = user_with_vault
    await crud.vault.update(async_session, vault.id, {"bottle_caps": 1000})
    await _relation(async_session, vault, other, VaultRelationStatus.ACCORD, settled_at=utcnow() - timedelta(hours=25))

    await settle_upkeep(async_session, vault_id=vault.id, now=utcnow())
    await async_session.commit()
    charged = 1000 - game_config.diplomacy.accord_upkeep
    assert await _caps(async_session, vault) == charged

    partial = utcnow() - timedelta(hours=23)
    await _relation(async_session, vault, other, VaultRelationStatus.ACCORD, settled_at=partial)
    await settle_upkeep(async_session, vault_id=vault.id, now=utcnow())
    await async_session.commit()
    assert await _caps(async_session, vault) == charged
    row = await relation_crud.get_pair(async_session, vault_id=vault.id, other_vault_id=other.id)
    assert abs(row.settled_at - partial) < timedelta(seconds=2)


async def test_arrears_void_an_accord_without_draining_caps(async_session, vault, user_with_vault) -> None:
    _other_user, other = user_with_vault
    await crud.vault.update(async_session, vault.id, {"bottle_caps": 10})
    await _relation(
        async_session,
        vault,
        other,
        VaultRelationStatus.ACCORD,
        standing=0,
        settled_at=utcnow() - timedelta(days=1),
    )

    await settle_upkeep(async_session, vault_id=vault.id, now=utcnow())
    await async_session.commit()

    row = await relation_crud.get_pair(async_session, vault_id=vault.id, other_vault_id=other.id)
    assert VaultRelationStatus(row.status) == VaultRelationStatus.CONTACT
    assert row.standing == -10
    assert row.settled_at is not None  # the billing day still advanced
    assert await _caps(async_session, vault) == 10


async def test_war_upkeep_floors_caps_and_keeps_every_dweller(async_session, vault, user_with_vault) -> None:
    _other_user, other = user_with_vault
    await crud.vault.update(async_session, vault.id, {"bottle_caps": 30})
    await crud.dweller.create(
        db_session=async_session, obj_in=DwellerCreate(**create_rush_dweller_payload(), vault_id=vault.id)
    )
    await _relation(
        async_session,
        vault,
        other,
        VaultRelationStatus.WAR,
        war_started_at=utcnow() - timedelta(days=2),
        settled_at=utcnow() - timedelta(days=1),
    )
    dwellers = await crud.dweller.count_alive_in_vault(async_session, vault.id)

    await settle_upkeep(async_session, vault_id=vault.id, now=utcnow())
    await async_session.commit()

    assert game_config.diplomacy.war_upkeep_per_level * 1 > 30  # the day costs more than the vault holds
    assert await _caps(async_session, vault) == 0
    assert await crud.dweller.count_alive_in_vault(async_session, vault.id) == dwellers


async def test_ceasefire_lapses_to_contact_on_read(async_client, owner, vault, user_with_vault, async_session) -> None:
    _other_user, other = user_with_vault
    await _claim(async_session, vault, other)
    await _relation(
        async_session,
        vault,
        other,
        VaultRelationStatus.CEASEFIRE,
        ceasefire_until=utcnow() + timedelta(days=1),
    )
    live = _signal((await async_client.get(f"/vaults/{vault.id}/envoy/signals")).json(), other)
    assert live["status"] == "CEASEFIRE"
    assert live["ceasefire_until"] is not None

    await _relation(
        async_session,
        vault,
        other,
        VaultRelationStatus.CEASEFIRE,
        ceasefire_until=utcnow() - timedelta(minutes=1),
    )
    lapsed = _signal((await async_client.get(f"/vaults/{vault.id}/envoy/signals")).json(), other)
    assert lapsed["status"] == "CONTACT"
    assert lapsed["ceasefire_until"] is None
    row = await relation_crud.get_pair(async_session, vault_id=vault.id, other_vault_id=other.id)
    await async_session.refresh(row)
    assert VaultRelationStatus(row.status) == VaultRelationStatus.CONTACT


async def test_fatigue_flags_a_long_war_and_raises_its_price(
    async_client, owner, async_session, vault, user_with_vault
) -> None:
    _other_user, other = user_with_vault
    diplomacy = game_config.diplomacy
    started = utcnow() - timedelta(days=diplomacy.fatigue_start_days + 1)
    await _relation(async_session, vault, other, VaultRelationStatus.WAR, war_started_at=started)

    signal = _signal((await async_client.get(f"/vaults/{vault.id}/envoy/signals")).json(), other)
    assert signal["fatigue_reached"] is True
    assert signal["war_days"] == diplomacy.fatigue_start_days + 1
    # A war that outlasts the ramp step costs more than the base rate.
    assert signal["upkeep_per_day"] > diplomacy.war_upkeep_per_level


async def test_war_upkeep_bills_each_day_at_the_rate_of_that_day(async_session, vault, user_with_vault) -> None:
    """A war bill must not depend on how often the vault happened to be read."""
    diplomacy = game_config.diplomacy
    base = diplomacy.war_upkeep_per_level
    ramp = diplomacy.fatigue_ramp_days
    start = diplomacy.fatigue_start_days - 2  # spans one ramp boundary
    days = 3

    # One settle across the boundary, and the same interval settled twice: both must cost the same.
    single = war_upkeep_for_days(base, war_days_start=start, days=days)
    split = war_upkeep_for_days(base, war_days_start=start, days=1) + war_upkeep_for_days(
        base, war_days_start=start + 1, days=days - 1
    )
    assert single == split
    # And it is not simply the last day's rate applied to the whole interval.
    assert single < days * base * (1 + (start + days - 1) // ramp)
    assert start + days - 1 >= ramp, "the interval must actually cross a ramp step to prove anything"


async def test_raid_recon_requires_discovery_and_never_exposes_the_guard(
    async_client, owner, vault, user_with_vault, async_session, dweller_in_vault, room_in_vault, monkeypatch
) -> None:
    monkeypatch.setattr(game_config.diplomacy, "raid_new_vault_hours", 0)
    monkeypatch.setattr(game_config.diplomacy, "raid_min_dwellers", 0)
    _, target = user_with_vault
    _, slot = await _claim(async_session, vault, target)
    path = f"/vaults/{vault.id}/raids/{target.id}/recon"
    assert (await async_client.get(f"/vaults/{target.id}/raids/{vault.id}/recon")).status_code == 404
    hidden = await async_client.get(path)
    assert hidden.status_code == 404
    assert hidden.json() == (await async_client.get(f"/vaults/{vault.id}/raids/{uuid4()}/recon")).json()

    await _visit(async_session, vault.id, slot_coords(slot))
    assert (await async_client.get(path)).json() == {
        "band": "unguarded",
        "min_power": None,
        "max_power_exclusive": None,
    }
    dweller_in_vault.room_id = room_in_vault.id
    await async_session.commit()
    assert (await async_client.get(path)).json() == {
        "band": "light",
        "min_power": None,
        "max_power_exclusive": 75,
    }
    assert await relation_crud.get_pair(async_session, vault_id=vault.id, other_vault_id=target.id) is None
    assert not await crud.raid.list_for_vault(async_session, vault.id)

    target.shielded_until = utcnow() + timedelta(hours=1)
    await async_session.commit()
    assert (await async_client.get(path)).status_code == 409
    monkeypatch.setattr(game_config.features, "vault_diplomacy", False)
    assert (await async_client.get(path)).status_code == 404


async def test_raid_recon_recognises_a_war_without_a_nearby_visit(
    async_client, owner, vault, user_with_vault, async_session, monkeypatch
) -> None:
    monkeypatch.setattr(game_config.diplomacy, "raid_new_vault_hours", 0)
    monkeypatch.setattr(game_config.diplomacy, "raid_min_dwellers", 0)
    _, target = user_with_vault
    await _claim(async_session, vault, target)
    await relation_crud.get_or_create(
        async_session, vault_id=vault.id, other_vault_id=target.id, status=VaultRelationStatus.WAR
    )
    await async_session.commit()
    response = await async_client.get(f"/vaults/{vault.id}/raids/{target.id}/recon")
    assert response.json()["band"] == "unguarded"
