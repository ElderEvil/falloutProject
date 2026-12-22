"""Vault population summary: grouped counts, zero-filled dimensions, unknown handling."""

import pytest
from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import AgeGroupEnum, GenderEnum, RarityEnum
from app.models.vault import Vault
from app.schemas.dweller import DwellerCreate
from app.services.vault import population

pytestmark = pytest.mark.asyncio


async def _add(session: AsyncSession, vault: Vault, data: dict, **overrides):
    payload = {**data, **overrides, "vault_id": vault.id}
    return await crud.dweller.create(session, obj_in=DwellerCreate(**payload))


class TestSummarize:
    async def test_counts_every_dimension(self, async_session: AsyncSession, vault, dweller_data: dict):
        await _add(
            async_session,
            vault,
            dweller_data,
            first_name="Ann",
            gender=GenderEnum.FEMALE,
            age_group=AgeGroupEnum.ADULT,
            rarity=RarityEnum.COMMON,
            visual_attributes={"race": "human"},
        )
        await _add(
            async_session,
            vault,
            dweller_data,
            first_name="Bob",
            gender=GenderEnum.MALE,
            age_group=AgeGroupEnum.CHILD,
            rarity=RarityEnum.RARE,
            visual_attributes={"race": "ghoul"},
        )
        await _add(
            async_session,
            vault,
            dweller_data,
            first_name="Cid",
            gender=GenderEnum.MALE,
            age_group=AgeGroupEnum.ADULT,
            rarity=RarityEnum.LEGENDARY,
            visual_attributes={"race": "ghoul"},
        )

        summary = await population.summarize(async_session, vault)

        assert summary.total == 3
        assert {bucket.key: bucket.count for bucket in summary.by_gender} == {"male": 2, "female": 1}
        assert {bucket.key: bucket.count for bucket in summary.by_age_group}["child"] == 1
        assert {bucket.key: bucket.count for bucket in summary.by_age_group}["adult"] == 2
        assert {bucket.key: bucket.count for bucket in summary.by_race}["ghoul"] == 2
        assert {bucket.key: bucket.count for bucket in summary.by_rarity}["legendary"] == 1

    async def test_zero_fills_every_member_in_declaration_order(
        self, async_session: AsyncSession, vault, dweller_data: dict
    ):
        await _add(async_session, vault, dweller_data, gender=GenderEnum.MALE)

        summary = await population.summarize(async_session, vault)

        assert [bucket.key for bucket in summary.by_age_group] == [member.value for member in AgeGroupEnum]
        assert [bucket.key for bucket in summary.by_gender] == [member.value for member in GenderEnum]
        assert [bucket.key for bucket in summary.by_rarity] == [member.value for member in RarityEnum]
        assert all(bucket.count >= 0 for bucket in summary.by_rarity)

    async def test_excludes_dead_and_soft_deleted(self, async_session: AsyncSession, vault, dweller_data: dict):
        await _add(async_session, vault, dweller_data, first_name="Alive", gender=GenderEnum.MALE)
        dead = await _add(async_session, vault, dweller_data, first_name="Dead")
        gone = await _add(async_session, vault, dweller_data, first_name="Gone")
        dead.is_dead = True
        gone.is_deleted = True
        async_session.add_all([dead, gone])
        await async_session.commit()

        summary = await population.summarize(async_session, vault)

        assert summary.total == 1
        assert {bucket.key: bucket.count for bucket in summary.by_gender} == {"male": 1, "female": 0}

    async def test_unreadable_race_lands_in_unknown(self, async_session: AsyncSession, vault, dweller_data: dict):
        await _add(async_session, vault, dweller_data, first_name="Legacy", visual_attributes={"race": "android"})

        summary = await population.summarize(async_session, vault)

        races = {bucket.key: bucket.count for bucket in summary.by_race}
        assert races["unknown"] == 1
        # The pie must still add up to the roster it claims to describe.
        assert sum(races.values()) == summary.total == 1

    async def test_race_keys_that_normalise_together_still_sum(
        self, async_session: AsyncSession, vault, dweller_data: dict
    ):
        # A missing race and an explicit "None" string are two SQL groups with one key.
        await _add(async_session, vault, dweller_data, first_name="Missing", visual_attributes={})
        await _add(async_session, vault, dweller_data, first_name="Literal", visual_attributes={"race": "None"})

        summary = await population.summarize(async_session, vault)

        races = {bucket.key: bucket.count for bucket in summary.by_race}
        assert races["unknown"] == 2
        assert sum(races.values()) == summary.total == 2

    async def test_every_slice_agrees_with_the_total(self, async_session: AsyncSession, vault, dweller_data: dict):
        await _add(async_session, vault, dweller_data, first_name="Ann", gender=GenderEnum.FEMALE)
        await _add(async_session, vault, dweller_data, first_name="Bob", gender=GenderEnum.MALE)
        dead = await _add(async_session, vault, dweller_data, first_name="Gone")
        dead.is_dead = True
        async_session.add(dead)
        await async_session.commit()

        summary = await population.summarize(async_session, vault)

        assert summary.total == 2
        for buckets in (summary.by_age_group, summary.by_gender, summary.by_race, summary.by_rarity):
            assert sum(bucket.count for bucket in buckets) == summary.total

    async def test_capacity_comes_from_the_vault_ceiling(self, async_session: AsyncSession, vault, dweller_data: dict):
        vault.population_max = 42
        async_session.add(vault)
        await async_session.commit()
        await _add(async_session, vault, dweller_data)

        summary = await population.summarize(async_session, vault)

        assert summary.capacity == 42


class TestBuckets:
    def test_missing_members_read_as_zero(self):
        buckets = population._buckets({"male": 3}, GenderEnum)

        assert [(bucket.key, bucket.count) for bucket in buckets] == [("male", 3), ("female", 0)]

    def test_unknown_appends_once_after_known_members(self):
        buckets = population._buckets({"male": 1, "female": 1, "None": 2, "other": 1}, GenderEnum)

        assert [(bucket.key, bucket.count) for bucket in buckets] == [("male", 1), ("female", 1), ("unknown", 3)]
