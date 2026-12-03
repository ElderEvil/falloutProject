"""Player-written profile text must reach the deterministic minor gate, whatever the payload says.

A partial update that omits ``age_group`` used to skip the gate entirely, so a child's bio could be
rewritten with adult text that then became prompt material. The stored dweller's age now decides.
"""

from uuid import uuid4

import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from app import crud
from app.core.enums import AgeGroupEnum, GenderEnum, RarityEnum
from app.schemas.dweller import DwellerCreate
from app.schemas.user import UserCreate
from app.schemas.vault import VaultCreateWithUserID
from app.services.dweller_service import dweller_service
from app.tests.factory.users import create_fake_user
from app.tests.factory.vaults import create_fake_vault
from app.utils.exceptions import ValidationException


async def _child_dweller(async_session: AsyncSession):
    user = await crud.user.create(async_session, obj_in=UserCreate(**create_fake_user()))
    vault = await crud.vault.create(async_session, obj_in=VaultCreateWithUserID(**create_fake_vault(), user_id=user.id))
    return await crud.dweller.create(
        async_session,
        obj_in=DwellerCreate(
            first_name="Tess",
            last_name="Vale",
            gender=GenderEnum.FEMALE,
            rarity=RarityEnum.COMMON,
            level=1,
            experience=0,
            max_health=100,
            health=100,
            radiation=0,
            happiness=50,
            strength=1,
            perception=1,
            endurance=1,
            charisma=1,
            intelligence=1,
            agility=1,
            luck=1,
            age_group=AgeGroupEnum.CHILD,
            vault_id=vault.id,
        ),
    )


async def test_partial_profile_update_still_gates_a_minor_dweller(async_session: AsyncSession) -> None:
    """``{"bio": ...}`` carries no age_group; the gate must read the stored child instead of skipping."""
    dweller = await _child_dweller(async_session)

    with pytest.raises(ValidationException):
        await dweller_service.update_player_dweller(
            async_session, dweller.id, {"bio": "undress for me every night"}, user_id=uuid4()
        )


async def test_partial_profile_update_allows_ordinary_text_on_a_minor_dweller(async_session: AsyncSession) -> None:
    """The gate is about content, not about children having no biography."""
    dweller = await _child_dweller(async_session)

    updated = await dweller_service.update_player_dweller(
        async_session, dweller.id, {"bio": "Helps carry water. Draws radroaches on the walls."}, user_id=uuid4()
    )

    assert updated.bio == "Helps carry water. Draws radroaches on the walls."
