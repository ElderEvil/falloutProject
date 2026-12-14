import pytest

from app.core.enums import RelationshipTypeEnum
from app.options.ambient import ambient_kind

ACQUAINTANCE, FRIEND, ROMANTIC, PARTNER, MARRIED, RIVAL, EX = (
    RelationshipTypeEnum.ACQUAINTANCE,
    RelationshipTypeEnum.FRIEND,
    RelationshipTypeEnum.ROMANTIC,
    RelationshipTypeEnum.PARTNER,
    RelationshipTypeEnum.MARRIED,
    RelationshipTypeEnum.RIVAL,
    RelationshipTypeEnum.EX,
)


@pytest.mark.parametrize(
    ("delta", "affinity", "relationship_type", "shares_room", "expected"),
    [
        # Apart pairs do not interact at all; memory is Tier 1's problem.
        (5, 50, ACQUAINTANCE, False, None),
        (0, 60, MARRIED, False, None),
        # The stored band outlives one tick, so tension beats a positive delta.
        (3, -60, ACQUAINTANCE, True, "feud"),
        (5, -100, RIVAL, True, "feud"),
        (0, -25, ACQUAINTANCE, True, "rivalry"),
        (-2, -24, FRIEND, True, "friction"),
        (0, -1, ACQUAINTANCE, True, "friction"),
        # A gain is romance only on a romantic stage, bonding everywhere else.
        (1, 0, ACQUAINTANCE, True, "bonding"),
        (4, 40, FRIEND, True, "bonding"),
        (1, 0, ROMANTIC, True, "romance"),
        (2, 20, ROMANTIC, True, "romance"),
        # Rival and ex stages are no exception: only the romantic stage reads romance.
        (4, 30, RIVAL, True, "bonding"),
        (2, 10, EX, True, "bonding"),
        # Losing ground while still above zero is awkward, not friction.
        (-1, 0, ACQUAINTANCE, True, "awkward"),
        (-3, 20, FRIEND, True, "awkward"),
        (-2, 40, MARRIED, True, "awkward"),
        # Committed pairs floor at zero affinity, so a stalled tick is quiet company.
        (0, 0, PARTNER, True, "quiet_company"),
        (0, 40, MARRIED, True, "quiet_company"),
        # A capped gain clamps to zero, so the ceiling stalls instead of bonding.
        (0, 100, FRIEND, True, None),
        (0, 100, MARRIED, True, "quiet_company"),
        # First contact and uncommitted stalls read as nothing yet.
        (0, 0, ACQUAINTANCE, True, None),
        (0, 10, ROMANTIC, True, None),
    ],
)
def test_ambient_kind_covers_every_rule(
    delta: int,
    affinity: int,
    relationship_type: RelationshipTypeEnum,
    shares_room: bool,
    expected: str | None,
) -> None:
    kind = ambient_kind(
        delta=delta,
        relationship_type=relationship_type,
        affinity=affinity,
        shares_room=shares_room,
    )
    assert kind == expected
