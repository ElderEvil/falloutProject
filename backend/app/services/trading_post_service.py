"""Trading Post service (PoC).

A market where soft-deleted dwellers are the commodity: vaults sell their
soft-deleted dwellers for caps and buy soft-deleted dwellers listed by other
vaults. Buying reuses the recycling pipeline (stats reset, relationships
cleared) so traded dwellers arrive as fresh recruits.
"""

import logging
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import RarityEnum, VaultRelationStatus
from app.core.game_config import game_config
from app.crud.dweller import dweller as dweller_crud
from app.crud.vault import vault as vault_crud
from app.crud.vault_relation import vault_relation as relation_crud
from app.crud.world_location import world_location as wl_crud
from app.models.dweller import Dweller
from app.models.vault import Vault
from app.models.vault_relation import VaultRelation
from app.schemas.dweller import DwellerReadLess
from app.schemas.trading import TradeMarketResponse, TradeOffer, TradeResultResponse
from app.services.dweller_recycling_service import dweller_recycling_service
from app.services.vault_service import vault_service
from app.utils.diplomacy import trade_locked
from app.utils.exceptions import ResourceNotFoundException, VaultOperationException, ensure_found

logger = logging.getLogger(__name__)

MARKET_SIZE = 20

_RARITY_BASE_VALUE: dict[RarityEnum, int] = {
    RarityEnum.COMMON: 50,
    RarityEnum.RARE: 150,
    RarityEnum.LEGENDARY: 400,
}


def trade_value(dweller: Dweller) -> int:
    """Caps a dweller trades for: rarity base plus a per-level bonus."""
    return _RARITY_BASE_VALUE.get(dweller.rarity, _RARITY_BASE_VALUE[RarityEnum.COMMON]) + dweller.level * 10


def _to_offer(dweller: Dweller, places_visited: int, *, locked: bool = False) -> TradeOffer:
    return TradeOffer(
        dweller=DwellerReadLess.model_validate(dweller),
        price=trade_value(dweller),
        has_bio=bool(dweller.bio),
        places_visited=places_visited,
        trade_locked=locked,
    )


def _pair_locked(relation: VaultRelation | None, gate: str) -> bool:
    """An unknown pair is UNMET, which only ``standoff`` admits."""
    status = VaultRelationStatus(relation.status) if relation is not None else VaultRelationStatus.UNMET
    return trade_locked(status, gate)


def _seller_locked(dweller: Dweller, relations: dict[UUID, VaultRelation], gate: str) -> bool:
    """A seller's pair status gates the purchase; an unowned listing never is."""
    if dweller.vault_id is None:
        return False
    return _pair_locked(relations.get(dweller.vault_id), gate)


async def _visited_counts(db_session: AsyncSession, dweller_ids: list[UUID]) -> dict[UUID, int]:
    """Count VISITED wasteland locations per dweller in one query."""
    return await wl_crud.get_visited_counts(db_session, dweller_ids)


async def _get_tradable(db_session: AsyncSession, dweller_id: UUID) -> Dweller:
    """Fetch a soft-deleted, non-dead dweller by id."""
    dweller = await dweller_crud.get_tradable_by_id(db_session, dweller_id)
    return ensure_found(dweller, Dweller, identifier=dweller_id)


class TradingPostService:
    """PoC market operations for soft-deleted dwellers."""

    async def get_market(self, db_session: AsyncSession, vault: Vault) -> TradeMarketResponse:
        """List dwellers other vaults have put on the market plus own listings."""
        market_dwellers = list(
            await dweller_crud.get_tradable(db_session, exclude_vault_id=vault.id, limit=MARKET_SIZE)
        )
        listing_dwellers = list(await dweller_crud.get_tradable(db_session, vault_id=vault.id))
        visited = await _visited_counts(db_session, [d.id for d in market_dwellers] + [d.id for d in listing_dwellers])
        seller_ids = list({d.vault_id for d in market_dwellers if d.vault_id is not None})
        relations = {
            (relation.vault_b_id if relation.vault_a_id == vault.id else relation.vault_a_id): relation
            for relation in await relation_crud.list_with(db_session, vault_id=vault.id, other_vault_ids=seller_ids)
        }
        gate = game_config.diplomacy.trade_gate

        return TradeMarketResponse(
            market_offers=[
                _to_offer(d, visited.get(d.id, 0), locked=_seller_locked(d, relations, gate)) for d in market_dwellers
            ],
            my_listings=[_to_offer(d, visited.get(d.id, 0)) for d in listing_dwellers],
            bottle_caps=vault.bottle_caps,
        )

    async def sell_dweller(self, db_session: AsyncSession, vault: Vault, dweller_id: UUID) -> TradeResultResponse:
        """Sell one of the vault's soft-deleted dwellers for caps.

        A sale is single-use: the dweller is marked ``is_traded`` so repeated
        sells are rejected. The dweller stays on the market for other vaults.
        """
        dweller = await _get_tradable(db_session, dweller_id)
        if dweller.vault_id != vault.id:
            raise VaultOperationException(detail="Dweller does not belong to this vault")
        if dweller.is_traded:
            raise VaultOperationException(detail="Dweller was already sold")

        price = trade_value(dweller)
        await vault_service.deposit_caps(db_session=db_session, vault_obj=vault, amount=price)

        dweller.is_traded = True
        db_session.add(dweller)
        await db_session.commit()

        logger.info("Trading Post: vault %s sold dweller %s for %d caps", vault.id, dweller_id, price)
        return TradeResultResponse(dweller_id=dweller_id, price=price, bottle_caps=vault.bottle_caps)

    async def buy_dweller(self, db_session: AsyncSession, vault: Vault, dweller_id: UUID) -> TradeResultResponse:
        """Buy a soft-deleted dweller from another vault.

        Caps go to the seller vault unless the dweller was already sold once
        (``is_traded``) — the seller collected the proceeds at sell time, so a
        later buy must not credit them again.
        """
        dweller = await _get_tradable(db_session, dweller_id)
        if dweller.vault_id == vault.id:
            raise VaultOperationException(detail="Dweller is already owned by this vault")

        price = trade_value(dweller)
        if dweller.vault_id is None:
            raise ResourceNotFoundException(Vault, identifier=dweller_id)
        seller_vault = await vault_crud.get(db_session, dweller.vault_id)
        relation = await relation_crud.get_pair(db_session, vault_id=vault.id, other_vault_id=seller_vault.id)
        if _pair_locked(relation, game_config.diplomacy.trade_gate):
            raise VaultOperationException(detail="That vault's standing does not open this market to you.")

        await vault_service.withdraw_caps(db_session=db_session, vault_obj=vault, amount=price)
        if not dweller.is_traded:
            await vault_service.deposit_caps(db_session=db_session, vault_obj=seller_vault, amount=price)
        else:
            logger.info(
                "Trading Post: dweller %s was already sold once; buy proceeds are kept by the market",
                dweller_id,
            )

        recycled = await dweller_recycling_service.recycle_dweller_for_vault(
            db_session=db_session,
            dweller_id=dweller_id,
            target_vault_id=vault.id,
            reset_stats=True,
        )

        logger.info(
            "Trading Post: vault %s bought dweller %s from vault %s for %d caps",
            vault.id,
            dweller_id,
            seller_vault.id,
            price,
        )
        return TradeResultResponse(dweller_id=recycled.id, price=price, bottle_caps=vault.bottle_caps)


# Singleton instance
trading_post_service = TradingPostService()
