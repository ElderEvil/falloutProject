from __future__ import annotations

from uuid import uuid4

import pytest
from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.models.dweller import Dweller
from app.models.vault import Vault
from app.services.dweller_recycling_service import dweller_recycling_service
from app.utils.exceptions import ResourceNotFoundException


@pytest.mark.asyncio
async def test_stat_reset_clears_the_happiness_remainder(
    async_session: AsyncSession, vault: Vault, dweller: Dweller
) -> None:
    dweller.happiness_remainder = 0.4
    await crud.dweller.soft_delete(async_session, dweller.id)
    await dweller_recycling_service.recycle_dweller_for_vault(async_session, dweller.id, vault.id, reset_stats=True)
    refreshed = await crud.dweller.get(async_session, dweller.id, include_deleted=True)
    assert (refreshed.happiness, refreshed.happiness_remainder) == (50, 0.0)


@pytest.mark.asyncio
async def test_recycling_refuses_a_target_vault_that_does_not_exist(
    async_session: AsyncSession, dweller: Dweller
) -> None:
    await crud.dweller.soft_delete(async_session, dweller.id)

    with pytest.raises(ResourceNotFoundException):
        await dweller_recycling_service.recycle_dweller_for_vault(async_session, dweller.id, uuid4(), reset_stats=True)
