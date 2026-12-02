"""Vault population summary: one grouped count per dimension, enum-ordered.

Five indexed counts instead of loading the roster: the widget only ever needs the
totals, and a 200-dweller vault should not pay for 200 models to draw four pies.
"""

from enum import Enum

from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import AgeGroupEnum, DwellerStatusEnum, GenderEnum, RaceEnum, RarityEnum
from app.models.dweller import Dweller
from app.models.vault import Vault
from app.schemas.population import PopulationBucket, PopulationSummary

UNKNOWN_KEY = "unknown"


def _buckets(counts: dict[str, int], members: type[Enum]) -> list[PopulationBucket]:
    """Every enum member in declaration order, plus a trailing 'unknown' when records lack one.

    Members are never dropped, so a slice keeps its colour and position between reads;
    unreadable legacy values still add up to `total` instead of vanishing from the pie.
    """
    buckets = [PopulationBucket(key=member.value, count=counts.get(member.value, 0)) for member in members]
    known = {member.value for member in members}
    leftovers = sum(count for key, count in counts.items() if key not in known)
    if leftovers:
        buckets.append(PopulationBucket(key=UNKNOWN_KEY, count=leftovers))
    return buckets


async def summarize(db_session: AsyncSession, vault: Vault) -> PopulationSummary:
    """Slice one vault's living roster by the dimensions the roster filters already use."""
    vault_id = vault.id
    race = Dweller.__table__.c.visual_attributes["race"].as_string()

    return PopulationSummary(
        total=await crud.dweller.count_living_in_vault(db_session, vault_id),
        capacity=vault.population_max or 0,
        by_age_group=_buckets(
            await crud.dweller.count_living_grouped(db_session, vault_id, Dweller.age_group), AgeGroupEnum
        ),
        by_gender=_buckets(await crud.dweller.count_living_grouped(db_session, vault_id, Dweller.gender), GenderEnum),
        by_race=_buckets(await crud.dweller.count_living_grouped(db_session, vault_id, race), RaceEnum),
        by_rarity=_buckets(await crud.dweller.count_living_grouped(db_session, vault_id, Dweller.rarity), RarityEnum),
        by_status=_buckets(
            await crud.dweller.count_living_grouped(db_session, vault_id, Dweller.status), DwellerStatusEnum
        ),
    )
