"""Barbershop gate, fee, and appearance-change tests."""

from typing import Any

import pytest
from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import AgeGroupEnum, DwellerStatusEnum, RoomTypeEnum, SPECIALEnum
from app.models.dweller import Dweller
from app.models.room import Room
from app.models.vault import Vault
from app.schemas.barbershop import BarbershopChangeRequest
from app.schemas.room import RoomCreate
from app.services.barbershop_service import barbershop_service
from app.services.dweller_assignment_service import dweller_assignment_service
from app.services.room_assignment_policy import validate_room_assignment
from app.utils.exceptions import (
    BarbershopRequiredException,
    ContentNoChangeException,
    InsufficientResourcesException,
    ValidationException,
)


async def _make_barbershop(db_session: AsyncSession, vault: Vault, **overrides: Any) -> Room:
    return await crud.room.create(
        db_session,
        obj_in=RoomCreate(
            **{
                "name": "Barbershop",
                "category": RoomTypeEnum.MISC,
                "ability": SPECIALEnum.CHARISMA,
                "population_required": 50,
                "base_cost": 10000,
                "incremental_cost": None,
                "t2_upgrade_cost": 50000,
                "t3_upgrade_cost": None,
                "size_min": 6,
                "size_max": 6,
                "size": 6,
                "tier": 1,
                "vault_id": vault.id,
                **overrides,
            }
        ),
    )


async def _set_human(
    db_session: AsyncSession,
    dweller: Dweller,
    *,
    skin_tone: str = "Pale",
    hair_color: str = "blonde",
    image_url: str | None = None,
    thumbnail_url: str | None = None,
) -> None:
    dweller.visual_attributes = {
        "race": "human",
        "faction": "vault_dweller",
        "skin_tone": skin_tone,
        "hair_color": hair_color,
    }
    if image_url is not None:
        dweller.image_url = image_url
        dweller.thumbnail_url = thumbnail_url
    db_session.add(dweller)
    await db_session.commit()
    await db_session.refresh(dweller)


async def _change(session: AsyncSession, room: Room, dweller: Dweller, skin_tone: str, hair_color: str):
    return await barbershop_service.change_appearance(
        session,
        room=room,
        dweller_id=dweller.id,
        request=BarbershopChangeRequest(skin_tone=skin_tone, hair_color=hair_color),
    )


async def _fund(session: AsyncSession, vault: Vault, caps: int) -> Vault:
    vault.bottle_caps = caps
    session.add(vault)
    await session.commit()
    return vault


@pytest.fixture
async def shop(async_session: AsyncSession, vault: Vault) -> Room:
    return await _make_barbershop(async_session, vault)


@pytest.fixture
async def human(async_session: AsyncSession, shop: Room, dweller: Dweller) -> Dweller:
    await _set_human(async_session, dweller)
    return dweller


@pytest.fixture
async def funded(async_session: AsyncSession, vault: Vault) -> Vault:
    return await _fund(async_session, vault, 500)


async def test_status_reports_a_built_barbershop(async_session: AsyncSession, vault: Vault) -> None:
    await _make_barbershop(async_session, vault)
    status = await barbershop_service.get_status(async_session, vault.id)
    assert status.built is True
    assert (status.fee, status.skin_fee) == (450, 200)
    assert (status.hair_fee, status.skin_tones) == (250, ["Pale", "Tan", "Brown", "Ebony"])
    assert status.hair_colors == ["blonde", "brunette", "black", "brown", "red", "gray", "violet", "aurora"]


async def test_require_available_rejects_missing_barbershop(async_session: AsyncSession, vault: Vault) -> None:
    with pytest.raises(BarbershopRequiredException, match="Build a Barbershop"):
        await barbershop_service.require_available(async_session, vault.id)


async def test_a_built_barbershop_needs_no_worker(async_session: AsyncSession, vault: Vault) -> None:
    await _make_barbershop(async_session, vault)
    await barbershop_service.require_available(async_session, vault.id)


async def test_change_appearance_deducts_fee_and_swaps_default_portrait(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, shop: Room, human: Dweller, funded: Vault
) -> None:
    before_image = dweller.image_url
    response = await _change(async_session, shop, dweller, "Tan", "black")
    assert response.portrait_updated is True
    assert (response.fee, response.remaining_caps) == (450, 50)
    assert response.dweller.visual_attributes["skin_tone"] == "Tan"
    assert response.dweller.visual_attributes["hair_color"] == "black"
    assert response.dweller.image_url != before_image
    assert "SkinTan_HairBlack" in response.dweller.image_url
    await async_session.refresh(vault)
    assert vault.bottle_caps == 50


async def test_change_appearance_charges_only_for_the_changed_attribute(
    async_session: AsyncSession, dweller: Dweller, shop: Room, human: Dweller, funded: Vault
) -> None:
    skin_response = await _change(async_session, shop, dweller, "Tan", "blonde")
    assert (skin_response.fee, skin_response.remaining_caps) == (200, 300)
    await async_session.refresh(dweller)
    hair_response = await _change(async_session, shop, dweller, "Tan", "black")
    assert (hair_response.fee, hair_response.remaining_caps) == (250, 50)


async def test_change_appearance_preserves_custom_art(
    async_session: AsyncSession, dweller: Dweller, shop: Room, funded: Vault
) -> None:
    custom_image = "https://cdn.example.com/custom-portrait.png"
    custom_thumbnail = "https://cdn.example.com/custom-thumb.png"
    await _set_human(async_session, dweller, image_url=custom_image, thumbnail_url=custom_thumbnail)
    response = await _change(async_session, shop, dweller, "Ebony", "red")
    assert response.portrait_updated is False
    assert (response.dweller.image_url, response.dweller.thumbnail_url) == (custom_image, custom_thumbnail)
    assert response.dweller.visual_attributes["skin_tone"] == "Ebony"
    assert response.dweller.visual_attributes["hair_color"] == "red"


async def test_change_appearance_rejects_insufficient_caps(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, shop: Room, human: Dweller
) -> None:
    await _fund(async_session, vault, 50)
    with pytest.raises(InsufficientResourcesException):
        await _change(async_session, shop, dweller, "Tan", "black")
    await async_session.refresh(dweller)
    await async_session.refresh(vault)
    assert dweller.visual_attributes is not None
    assert (dweller.visual_attributes["skin_tone"], vault.bottle_caps) == ("Pale", 50)


async def test_change_appearance_rejects_non_human(async_session: AsyncSession, dweller: Dweller, shop: Room) -> None:
    dweller.visual_attributes = {"race": "ghoul", "state_of_being": "sane", "skin_tone": "Pale", "hair_color": "gray"}
    async_session.add(dweller)
    await async_session.commit()
    with pytest.raises(ValidationException, match="Only human"):
        await _change(async_session, shop, dweller, "Tan", "black")


async def test_change_appearance_allows_gen_3_synth(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, shop: Room
) -> None:
    dweller.visual_attributes = {
        "race": "synth",
        "state_of_being": "gen_3",
        "skin_tone": "Pale",
        "hair_color": "blonde",
    }
    await _fund(async_session, vault, 850)
    async_session.add(dweller)
    await async_session.commit()
    response = await _change(async_session, shop, dweller, "Tan", "black")
    assert response.dweller.visual_attributes["skin_tone"] == "Tan"
    assert response.dweller.visual_attributes["hair_color"] == "black"
    assert response.dweller.thumbnail_url.endswith("_HairBlack.webp")
    dyed = await _change(async_session, shop, dweller, "Tan", "aurora")
    assert dyed.dweller.thumbnail_url.endswith("_HairAurora.webp")


async def test_change_appearance_rejects_child(
    async_session: AsyncSession, dweller: Dweller, shop: Room, human: Dweller
) -> None:
    dweller.age_group = AgeGroupEnum.CHILD
    async_session.add(dweller)
    await async_session.commit()
    with pytest.raises(ValidationException, match="adult or elder"):
        await _change(async_session, shop, dweller, "Tan", "black")


async def test_change_appearance_rejects_unknown_preset(
    async_session: AsyncSession, dweller: Dweller, shop: Room, human: Dweller
) -> None:
    with pytest.raises(ValidationException, match="valid skin tone"):
        await _change(async_session, shop, dweller, "Light", "black")


async def test_change_appearance_rejects_no_change(
    async_session: AsyncSession, dweller: Dweller, shop: Room, human: Dweller
) -> None:
    with pytest.raises(ContentNoChangeException):
        await _change(async_session, shop, dweller, "Pale", "blonde")


async def test_a_client_keeps_their_job(
    async_session: AsyncSession, vault: Vault, dweller: Dweller, shop: Room, human: Dweller, funded: Vault
) -> None:
    diner = await _make_barbershop(async_session, vault, name="Diner", category=RoomTypeEnum.PRODUCTION)
    dweller.room_id, dweller.status = diner.id, DwellerStatusEnum.WORKING
    async_session.add(dweller)
    await async_session.commit()
    await _change(async_session, shop, dweller, "Tan", "black")
    await async_session.refresh(dweller)
    assert (dweller.room_id, dweller.status) == (diner.id, DwellerStatusEnum.WORKING)


async def test_a_client_must_be_in_the_vault(
    async_session: AsyncSession, dweller: Dweller, shop: Room, human: Dweller, funded: Vault
) -> None:
    dweller.status = DwellerStatusEnum.EXPLORING
    async_session.add(dweller)
    await async_session.commit()
    with pytest.raises(ValidationException, match="outside the vault"):
        await _change(async_session, shop, dweller, "Tan", "black")


async def test_nobody_is_posted_to_the_barbershop(async_session: AsyncSession, vault: Vault, dweller: Dweller) -> None:
    shop = await _make_barbershop(async_session, vault)
    with pytest.raises(ValidationException, match="Nobody works in the Barbershop"):
        await validate_room_assignment(async_session, dweller, shop)
    dweller.age_group, dweller.room_id, dweller.status = AgeGroupEnum.ADULT, None, DwellerStatusEnum.IDLE
    async_session.add(dweller)
    await async_session.commit()
    await _make_barbershop(async_session, vault, name="Overseer's Office", category=RoomTypeEnum.QUESTS)
    await dweller_assignment_service.auto_assign_all_rooms(async_session, vault.id)
    assert await crud.dweller.count_in_room(async_session, shop.id) == 0


@pytest.mark.parametrize("name", ["Piper", "Lucy_MacLean"])
async def test_legendary_dye_and_restore(
    async_session: AsyncSession, dweller: Dweller, shop: Room, funded: Vault, name: str
) -> None:
    await _fund(async_session, funded, 1100)
    original = f"/static/legendary_dweller_images/FOS_Dw_{name}.png"
    await _set_human(async_session, dweller, image_url=original, thumbnail_url=original)
    dweller.visual_attributes = {"race": "human", "hair_color": "brown"}
    await async_session.commit()
    result = await _change(async_session, shop, dweller, "Pale", "Violet")
    assert (result.fee, result.remaining_caps, result.portrait_updated) == (400, 700, True)
    await async_session.refresh(dweller)
    assert dweller.image_url == dweller.thumbnail_url == f"/static/legendary_dweller_images/violet/FOS_Dw_{name}.webp"
    with pytest.raises(ContentNoChangeException):
        await _change(async_session, shop, dweller, "Pale", "violet")
    await _change(async_session, shop, dweller, "Pale", "Aurora")
    restored = await _change(async_session, shop, dweller, "Pale", "Brown")
    assert restored.dweller.image_url == restored.dweller.thumbnail_url == original
    assert restored.remaining_caps == 50


async def test_dye_rejects_custom_art_before_charging(
    async_session: AsyncSession, dweller: Dweller, shop: Room, funded: Vault
) -> None:
    url = "https://example.org/custom.png"
    await _set_human(async_session, dweller, image_url=url, thumbnail_url=url)
    with pytest.raises(ValidationException, match="portrait"):
        await _change(async_session, shop, dweller, "Pale", "Aurora")
    await async_session.refresh(funded)
    assert funded.bottle_caps == 500
    assert dweller.image_url == url


@pytest.mark.parametrize("color", ["Violet", "Aurora"])
async def test_adult_dye(async_session: AsyncSession, dweller: Dweller, shop: Room, funded: Vault, color: str) -> None:
    await _set_human(async_session, dweller)
    result = await _change(async_session, shop, dweller, "Pale", color)
    assert result.fee == 400
    assert result.dweller.thumbnail_url.endswith(f"_Hair{color}.webp")
    assert result.dweller.image_url.endswith(f"_Hair{color}.webp")


@pytest.mark.parametrize("cut", [False, True])
async def test_hair_rollback(
    async_session: AsyncSession, dweller: Dweller, shop: Room, funded: Vault, cut: bool
) -> None:
    from sqlalchemy import event

    url = "/static/legendary_dweller_images/FOS_Dw_Bittercup.png" if cut else None
    await _set_human(async_session, dweller, image_url=url, thumbnail_url=url)
    original = dweller.image_url

    def fail_on_dweller(session, *_args):
        if dweller in session.dirty:
            assert funded.bottle_caps == (250 if cut else 100)
            raise RuntimeError("portrait flush failed")

    request = BarbershopChangeRequest(
        skin_tone="Pale", hair_color="blonde" if cut else "violet", hair_cut="spikes" if cut else None
    )
    event.listen(async_session.sync_session, "before_flush", fail_on_dweller)
    try:
        with pytest.raises(RuntimeError, match="portrait flush"):
            await barbershop_service.change_appearance(async_session, room=shop, dweller_id=dweller.id, request=request)
    finally:
        event.remove(async_session.sync_session, "before_flush", fail_on_dweller)
    await async_session.refresh(funded)
    await async_session.refresh(dweller)
    assert funded.bottle_caps == 500
    assert dweller.image_url == original
    assert dweller.visual_attributes is not None
    assert dweller.visual_attributes["hair_color"] == "blonde"


async def test_legendary_cut_preview_price_save_and_restore(
    async_session: AsyncSession, dweller: Dweller, shop: Room, funded: Vault
) -> None:
    original = "/static/legendary_dweller_images/FOS_Dw_Bittercup.png"
    await _set_human(async_session, dweller, image_url=original, thumbnail_url=original)

    async def change(request: BarbershopChangeRequest):
        return await barbershop_service.change_appearance(
            async_session, room=shop, dweller_id=dweller.id, request=request
        )

    request = BarbershopChangeRequest(skin_tone="Pale", hair_color="blonde", hair_cut="spikes")
    with pytest.raises(ValidationException, match="cut"):
        await change(request.model_copy(update={"hair_cut": "bearded"}))
    result = await change(request)
    assert result.fee == 250
    assert result.remaining_caps == 250
    assert result.portrait_updated
    await async_session.refresh(dweller)
    assert (
        dweller.image_url == dweller.thumbnail_url == original.replace("FOS_", "spikes/FOS_").replace(".png", ".webp")
    )
    with pytest.raises(ContentNoChangeException):
        await change(request)
    restored = await change(request.model_copy(update={"hair_cut": "none"}))
    assert restored.dweller.image_url == original
    assert restored.remaining_caps == 0


async def test_natural_tint_preserves_legendary_base(
    async_session: AsyncSession, dweller: Dweller, shop: Room, funded: Vault
) -> None:
    original = "/static/legendary_dweller_images/FOS_Dw_Piper.png"
    await _set_human(async_session, dweller, image_url=original, thumbnail_url=original)
    request = BarbershopChangeRequest(skin_tone="Pale", hair_color="red", tint_hair=True)
    result = await barbershop_service.change_appearance(
        async_session, room=shop, dweller_id=dweller.id, request=request
    )
    assert result.dweller.image_url == result.dweller.thumbnail_url == original.replace("FOS_", "red/FOS_")
    assert result.remaining_caps == 250
    with pytest.raises(ContentNoChangeException):
        await barbershop_service.change_appearance(async_session, room=shop, dweller_id=dweller.id, request=request)
    restored = await barbershop_service.change_appearance(
        async_session,
        room=shop,
        dweller_id=dweller.id,
        request=request.model_copy(update={"tint_hair": False, "hair_cut": "none"}),
    )
    assert restored.dweller.image_url == original
    assert restored.remaining_caps == 0


@pytest.mark.parametrize(
    ("gender", "cut"), [("male", "bearded"), ("female", "spikes"), ("male", "mohawk"), ("female", "flat")]
)
async def test_standard_cut_survives_reload_and_resets_on_color(
    async_session: AsyncSession, dweller: Dweller, shop: Room, funded: Vault, gender: str, cut: str
) -> None:
    dweller.gender = gender
    await _set_human(async_session, dweller)
    request = BarbershopChangeRequest(skin_tone="Pale", hair_color="Blonde", hair_cut=cut)
    if gender == "female":
        with pytest.raises(ValidationException, match="cut"):
            await barbershop_service.change_appearance(
                async_session,
                room=shop,
                dweller_id=dweller.id,
                request=request.model_copy(update={"hair_cut": "bearded"}),
            )
    result = await barbershop_service.change_appearance(
        async_session, room=shop, dweller_id=dweller.id, request=request
    )
    assert result.remaining_caps == 250
    await async_session.refresh(dweller)
    assert dweller.visual_attributes["hair_style"] == cut
    assert dweller.thumbnail_url.endswith(f"_Cut{cut.title()}.webp")
    with pytest.raises(ContentNoChangeException):
        await barbershop_service.change_appearance(async_session, room=shop, dweller_id=dweller.id, request=request)
    restored = await _change(async_session, shop, dweller, "Pale", "Red")
    assert restored.dweller.thumbnail_url.endswith("_HairRed.webp")
    assert restored.remaining_caps == 0


async def test_gradient_surcharge_only_on_new_dye(
    async_session: AsyncSession, dweller: Dweller, shop: Room, funded: Vault
) -> None:
    await _set_human(async_session, dweller)
    await _fund(async_session, funded, 600)
    assert (await _change(async_session, shop, dweller, "Pale", "Violet")).fee == 400
    assert (await _change(async_session, shop, dweller, "Tan", "Violet")).fee == 200


@pytest.mark.parametrize(
    ("age", "stored", "shown"), [(AgeGroupEnum.ADULT, None, "Brown"), (AgeGroupEnum.ELDER, "blonde", "Gray")]
)
async def test_skin_change_does_not_charge_for_display_defaults(
    async_session, shop, dweller, funded, age, stored, shown
):
    dweller.age_group = age
    dweller.visual_attributes = {"race": "human", "hair_color": stored, "skin_tone": "Pale"}
    await async_session.commit()
    result = await _change(async_session, shop, dweller, "Tan", shown)
    assert (result.fee, result.remaining_caps) == (200, 300)
