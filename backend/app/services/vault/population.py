"""Vault population summary: every dimension counted in one statement, enum-ordered.

Grouped counts instead of loading the roster: the widget only ever needs the totals, and a
200-dweller vault should not pay for 200 models to draw four pies. One statement, so the total
and its slices come from the same snapshot.
"""

from enum import Enum

from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.enums import AgeGroupEnum, DwellerStatusEnum, GenderEnum, RaceEnum, RarityEnum
from app.models.vault import Vault
from app.schemas.population import PopulationBucket, PopulationSummary

UNKNOWN_KEY = "unknown"


def _member_of(label: str, members: type[Enum]) -> Enum | None:
    """Resolve a stored label: SQLAlchemy persists the member name, the API speaks its value."""
    for member in members:
        if label in (member.name, member.value):
            return member
    return None


def _buckets(counts: dict[str, int], members: type[Enum]) -> list[PopulationBucket]:
    """Every enum member in declaration order, plus a trailing 'unknown' when records lack one.

    Members are never dropped, so a slice keeps its colour and position between reads;
    unreadable legacy values still add up to `total` instead of vanishing from the pie.
    """
    by_value: dict[str, int] = {}
    for label, count in counts.items():
        member = _member_of(str(label), members)
        key = member.value if member is not None else UNKNOWN_KEY
        by_value[key] = by_value.get(key, 0) + count
    buckets = [PopulationBucket(key=member.value, count=by_value.get(member.value, 0)) for member in members]
    if leftovers := by_value.get(UNKNOWN_KEY):
        buckets.append(PopulationBucket(key=UNKNOWN_KEY, count=leftovers))
    return buckets


async def summarize(db_session: AsyncSession, vault: Vault) -> PopulationSummary:
    """Slice one vault's living roster by the dimensions the roster filters already use."""
    counts = await crud.dweller.count_living_dimensions(db_session, vault.id)

    def slice_of(dimension: str) -> dict[str, int]:
        return {value: count for (name, value), count in counts.items() if name == dimension}

    # Every living dweller lands in exactly one age bucket, so the shares are the total.
    by_age_group = slice_of("age_group")
    return PopulationSummary(
        total=sum(by_age_group.values()),
        capacity=vault.population_max or 0,
        awaiting_revival=await crud.dweller.count_awaiting_revival(db_session, vault.id),
        by_age_group=_buckets(by_age_group, AgeGroupEnum),
        by_gender=_buckets(slice_of("gender"), GenderEnum),
        by_race=_buckets(slice_of("race"), RaceEnum),
        by_rarity=_buckets(slice_of("rarity"), RarityEnum),
        by_status=_buckets(slice_of("status"), DwellerStatusEnum),
    )
