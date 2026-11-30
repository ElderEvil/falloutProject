"""Game tick phase for passive radio recruitment."""

import logging
import random
from types import ModuleType
from uuid import UUID

from sqlalchemy.exc import SQLAlchemyError
from sqlmodel.ext.asyncio.session import AsyncSession

from app.services.game_tick.guard import recover_session
from app.services.game_tick.tick_results import RadioStats
from app.services.radio_service import radio_service
from app.utils.exceptions import ResourceNotFoundException, VaultOperationException

logger = logging.getLogger(__name__)


async def process_radio(
    db_session: AsyncSession, vault_id: UUID, *, seconds_passed: int, rng: ModuleType = random
) -> RadioStats:
    """Roll the radio's passive recruitment and beacon risk for one vault.

    The service owns the gates — recruitment mode and an operating radio room —
    and the rate calculation. This phase only isolates a failure so a bad roll
    cannot abort the rest of the vault's tick.
    """
    stats: RadioStats = {"recruited": 0, "raids": 0}

    try:
        dweller = await radio_service.check_for_recruitment(db_session, vault_id, rng=rng)
        if dweller is not None:
            stats["recruited"] = 1
            logger.info(f"Radio recruited {dweller.first_name} {dweller.last_name} into vault {vault_id}")
        raid = await radio_service.check_for_raid(db_session, vault_id, seconds_passed=seconds_passed)
        if raid is not None:
            stats["raids"] = 1
            logger.info(f"Radio beacon drew a {raid.type} into vault {vault_id}")
    except (SQLAlchemyError, ResourceNotFoundException, VaultOperationException) as e:
        await recover_session(db_session)
        logger.error(f"Error processing radio for vault {vault_id}: {e}", exc_info=True)
        stats["error"] = str(e)

    return stats
