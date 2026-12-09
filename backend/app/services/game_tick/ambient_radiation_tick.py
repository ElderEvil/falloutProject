"""Ambient radiation from irradiating posts: one dose per closed wall-clock minute.

Applying an integer dose on a ~4 s tick would truncate to zero every pass, so the
dose is applied per closed minute of the tick window instead. The per-tick cap
stops a long offline catch-up from irradiating the whole vault at once.
"""

import logging
from datetime import datetime
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.game_config import game_config
from app.options.glow import ambient_rads_for_room
from app.utils.radiation import apply_radiation_gain

logger = logging.getLogger(__name__)


async def process_ambient_radiation(
    db_session: AsyncSession,
    vault_id: UUID,
    *,
    window_start: datetime,
    window_end: datetime,
) -> dict[str, int]:
    """Dose every worker in an irradiating post once, and count the distinct dwellers.

    Loads occupied rooms once (tick budget, #1134) rather than querying per dweller.
    The caller owns the transaction: this phase never commits, like the other tick
    helpers.
    """
    if not game_config.features.state_progression:
        return {"dosed": 0}

    minutes = int(window_end.timestamp() // 60) - int(window_start.timestamp() // 60)
    minutes = min(max(minutes, 0), game_config.glow.max_minutes_per_tick)
    if minutes == 0:
        return {"dosed": 0}

    rooms = await crud.room.get_occupied_rooms(db_session, vault_id, with_dwellers=True)
    dosed: set[UUID] = set()
    for room in rooms:
        rads = ambient_rads_for_room(room)
        if rads <= 0:
            continue
        for dweller in room.dwellers:
            # One dose per dweller per tick even if two rooms somehow list the same worker.
            if dweller.id in dosed:
                continue
            if apply_radiation_gain(dweller, rads * minutes):
                db_session.add(dweller)
            dosed.add(dweller.id)
    return {"dosed": len(dosed)}
