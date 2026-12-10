"""Service for applying immediate happiness changes from chat interactions."""

import logging
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app.crud import dweller as dweller_crud
from app.crud.vault import vault as vault_crud
from app.utils.exceptions import VaultOperationException

logger = logging.getLogger(__name__)

# Happiness bounds
DWELLER_HAPPINESS_MIN = 10
DWELLER_HAPPINESS_MAX = 100
VAULT_HAPPINESS_MIN = 0
VAULT_HAPPINESS_MAX = 100


async def apply_chat_happiness(
    db_session: AsyncSession,
    dweller_id: UUID,
    delta: int,
) -> tuple[int, int]:
    """Stage clamped dweller/vault happiness changes in the caller's chat transaction."""
    dweller = await dweller_crud.get(db_session, dweller_id)
    vault_id = dweller.vault_id
    if vault_id is None:
        raise VaultOperationException(detail="Dweller is not assigned to a vault")
    vault = await vault_crud.get(db_session, vault_id)

    # Apply delta with clamping (10..100 for dwellers)
    old_happiness = dweller.happiness
    new_happiness = max(DWELLER_HAPPINESS_MIN, min(DWELLER_HAPPINESS_MAX, old_happiness + delta))
    dweller.happiness = new_happiness
    # A clamp is an absolute bound: a carried fraction has no headroom left. Unclamped deltas keep it.
    if new_happiness != old_happiness + delta:
        dweller.happiness_remainder = 0.0

    # Flush to ensure updated happiness is visible in next query
    await db_session.flush()

    # Get all dwellers in vault to recalculate average
    dwellers = await dweller_crud.get_multi_by_vault(db_session, vault.id)

    # Calculate vault happiness as truncated average
    if dwellers:
        total_happiness = sum(d.happiness for d in dwellers)
        vault_happiness = int(total_happiness / len(dwellers))
    else:
        # Fallback: no dwellers means neutral (this shouldn't happen if we just found one)
        vault_happiness = 50

    # Clamp vault happiness (0..100)
    vault_happiness = max(VAULT_HAPPINESS_MIN, min(VAULT_HAPPINESS_MAX, vault_happiness))
    vault.happiness = vault_happiness

    await db_session.flush()

    logger.info(
        "Chat happiness applied: dweller %s: %d -> %d (delta=%+d), vault %s: %d",
        dweller_id,
        old_happiness,
        new_happiness,
        delta,
        vault.id,
        vault_happiness,
    )

    return new_happiness, vault_happiness


def compute_neutral_delta() -> int:
    """Return a neutral delta when happiness change cannot be computed.

    Used as fallback when AI analysis fails or returns invalid data.
    """
    return 0
