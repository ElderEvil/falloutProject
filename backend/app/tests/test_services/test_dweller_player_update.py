"""Player edits preserve stored visual attributes and cannot write progression."""

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app import crud
from app.models.dweller import Dweller
from app.schemas.dweller import DwellerCreate, DwellerUpdateRequest
from app.schemas.user import UserCreate
from app.schemas.vault import VaultCreateWithUserID
from app.services.dweller_service import dweller_service
from app.tests.factory.dwellers import create_random_common_dweller
from app.tests.factory.users import create_fake_user
from app.tests.factory.vaults import create_fake_vault
from app.utils.exceptions import ValidationException

STORED_APPEARANCE = {
    "race": "ghoul",
    "faction": "vault_dweller",
    "state_of_being": "sane",
    "progression": 12,
    "legacy_detail": "scar",
}


@pytest.fixture
async def dweller(async_session: AsyncSession) -> Dweller:
    user = await crud.user.create(async_session, obj_in=UserCreate(**create_fake_user()))
    vault = await crud.vault.create(async_session, obj_in=VaultCreateWithUserID(**create_fake_vault(), user_id=user.id))
    payload = create_random_common_dweller() | {"vault_id": vault.id, "visual_attributes": STORED_APPEARANCE}
    resident = await crud.dweller.create(async_session, obj_in=DwellerCreate(**payload))
    await async_session.refresh(resident, ["vault"])
    return resident


async def test_player_appearance_edit_preserves_omitted_keys(async_session: AsyncSession, dweller: Dweller) -> None:
    request = DwellerUpdateRequest.model_validate({"visual_attributes": {"hair_color": "black"}})
    await dweller_service.update_player_dweller(async_session, dweller.id, request, user_id=dweller.vault.user_id)

    await async_session.refresh(dweller)
    assert dweller.visual_attributes == STORED_APPEARANCE | {"hair_color": "black"}


async def test_player_appearance_edit_rejects_progression(async_session: AsyncSession, dweller: Dweller) -> None:
    request = DwellerUpdateRequest.model_validate({"visual_attributes": {"progression": 0}})
    with pytest.raises(ValidationException):
        await dweller_service.update_player_dweller(async_session, dweller.id, request, user_id=dweller.vault.user_id)

    await async_session.refresh(dweller)
    assert dweller.visual_attributes == STORED_APPEARANCE


@pytest.mark.parametrize("visual_attributes", [None, []])
async def test_player_appearance_edit_rejects_non_objects(
    async_session: AsyncSession, dweller: Dweller, visual_attributes: list | None
) -> None:
    with pytest.raises(ValidationException):
        await dweller_service.update_player_dweller(
            async_session, dweller.id, {"visual_attributes": visual_attributes}, user_id=dweller.vault.user_id
        )

    await async_session.refresh(dweller)
    assert dweller.visual_attributes == STORED_APPEARANCE


async def test_player_race_switch_drops_stale_identity_and_keeps_progression(
    async_session: AsyncSession, dweller: Dweller
) -> None:
    request = DwellerUpdateRequest.model_validate({"visual_attributes": {"race": "synth", "state_of_being": "gen_3"}})
    await dweller_service.update_player_dweller(async_session, dweller.id, request, user_id=dweller.vault.user_id)

    await async_session.refresh(dweller)
    assert dweller.visual_attributes == {
        "race": "synth",
        "state_of_being": "gen_3",
        "progression": 12,
        "legacy_detail": "scar",
    }


async def test_player_race_switch_drops_orphaned_state(async_session: AsyncSession, dweller: Dweller) -> None:
    request = DwellerUpdateRequest.model_validate({"visual_attributes": {"race": "synth"}})
    await dweller_service.update_player_dweller(async_session, dweller.id, request, user_id=dweller.vault.user_id)

    await async_session.refresh(dweller)
    assert dweller.visual_attributes == {"race": "synth", "progression": 12, "legacy_detail": "scar"}


async def test_player_rejects_faction_invalid_for_stored_race(async_session: AsyncSession, dweller: Dweller) -> None:
    request = DwellerUpdateRequest.model_validate({"visual_attributes": {"faction": "the_institute"}})
    with pytest.raises(ValidationException):
        await dweller_service.update_player_dweller(async_session, dweller.id, request, user_id=dweller.vault.user_id)

    await async_session.refresh(dweller)
    assert dweller.visual_attributes == STORED_APPEARANCE


async def test_player_persists_schema_normalized_values(async_session: AsyncSession, dweller: Dweller) -> None:
    await dweller_service.update_player_dweller(
        async_session,
        dweller.id,
        {"visual_attributes": {"hair_color": ["black"], "distinguishing_features": ["scar"]}},
        user_id=dweller.vault.user_id,
    )

    await async_session.refresh(dweller)
    assert dweller.visual_attributes["hair_color"] == "black"
    assert dweller.visual_attributes["distinguishing_features"] == ["scar"]
    assert dweller.visual_attributes["progression"] == 12


async def test_player_appearance_edit_keeps_ageless_vitals(async_session: AsyncSession, dweller: Dweller) -> None:
    dweller.radiation = 30
    dweller.radaway = 2
    async_session.add(dweller)
    await async_session.commit()

    await dweller_service.update_player_dweller(
        async_session, dweller.id, {"visual_attributes": {"hair_color": "black"}}, user_id=dweller.vault.user_id
    )

    await async_session.refresh(dweller)
    assert dweller.radiation == 30
    assert dweller.radaway == 2
