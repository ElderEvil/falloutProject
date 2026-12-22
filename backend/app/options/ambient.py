"""What a co-located pair is visibly doing, read from this tick's affinity change.

No enum and no table: the kinds are seven strings and the sentence behind each one
lives in the frontend catalog, so tuning copy costs no migration and no enum
snapshot. ``app/options/tensions.py`` is the precedent — every input here already
exists on the read path, so naming the interaction adds zero IO.

Tension wins over mood: a Feud pair is feuding even on a tick that gained affinity,
because the stored band outlives one tick's delta. The stage only separates romance
from bonding and picks out quiet company between committed pairs.
"""

from typing import Literal

from app.core.enums import PARTNER_LINKED_STAGES, RelationshipTypeEnum
from app.options.tensions import tier_for

#: The kind names the API carries; the copy for each lives in the frontend catalog.
AmbientKind = Literal["bonding", "romance", "quiet_company", "awkward", "friction", "rivalry", "feud"]


def ambient_kind(
    *,
    delta: int,
    relationship_type: RelationshipTypeEnum | None,
    affinity: int,
    shares_room: bool,
) -> AmbientKind | None:
    """The interaction a pair shows this tick; ``None`` when nothing reads as one.

    ``delta`` is the clamped change the read path reports, and ``relationship_type``
    is the stage stored on the row, so a committed pair sitting at delta-0 reads as
    quiet company rather than a gain the tick never made. A delta of 0 also covers a
    read path that forced 0 because the pair is not both in Living Quarters, so a
    committed pair outside them reads quiet company on a tick that never ran.
    """
    if not shares_room:
        return None
    if tier := tier_for(affinity):
        return tier.key
    if delta > 0:
        return "romance" if relationship_type == RelationshipTypeEnum.ROMANTIC else "bonding"
    if delta < 0 and affinity >= 0:
        return "awkward"
    if delta == 0 and relationship_type in PARTNER_LINKED_STAGES:
        return "quiet_company"
    return None
