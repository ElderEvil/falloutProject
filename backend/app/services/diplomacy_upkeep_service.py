"""Lazy daily treaty upkeep: settled inside the resource pass, never by a cron.

Only whole days are billed, so re-reading a vault cannot farm a treaty cheaper; the
billing clock moves when a charge lands, which is why a partial day simply waits.
"""

from __future__ import annotations

import logging
from datetime import datetime
from typing import TYPE_CHECKING
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.enums import VaultRelationStatus
from app.core.game_config import game_config
from app.crud import dweller as dweller_crud
from app.crud import vault as vault_crud
from app.crud import vault_relation as relation_crud
from app.utils.diplomacy import pays_upkeep, upkeep_per_day, war_upkeep_for_days

if TYPE_CHECKING:
    from app.models.vault_relation import VaultRelation

logger = logging.getLogger(__name__)

#: Standing a treaty loses when it lapses for non-payment.
LAPSE_STANDING = -10
MIN_STANDING = -100


async def settle_upkeep(db_session: AsyncSession, *, vault_id: UUID, now: datetime) -> None:
    """Charge whole days of treaty upkeep; the caller owns the commit."""
    relations = [
        relation
        # Locked: two concurrent resource reads must not both bill the same elapsed day.
        for relation in await relation_crud.list_for_vault(db_session, vault_id=vault_id, for_update=True)
        if pays_upkeep(VaultRelationStatus(relation.status))
    ]
    if not relations:
        return
    vault = await vault_crud.get(db_session=db_session, id=vault_id)
    if vault is None:
        return
    level = 0
    if any(VaultRelationStatus(relation.status) == VaultRelationStatus.WAR for relation in relations):
        level = await dweller_crud.get_max_level(db_session, vault_id) or 1

    for relation in relations:
        status = VaultRelationStatus(relation.status)
        if relation.settled_at is None:
            # A relation that predates upkeep starts its clock now rather than billing old silence.
            relation.settled_at = now
            db_session.add(relation)
            continue
        days = (now - relation.settled_at).days
        if days < 1:
            continue
        war_days = (now - relation.war_started_at).days if relation.war_started_at is not None else 0
        if status == VaultRelationStatus.WAR:
            cost = war_upkeep_for_days(
                game_config.diplomacy.war_upkeep_per_level * max(1, level),
                war_days_start=war_days - days,
                days=days,
            )
        else:
            cost = days * upkeep_per_day(status, level=level, standing=relation.standing)
        if status == VaultRelationStatus.WAR:
            # A war debt never deletes a dweller and never pushes caps below zero.
            paid = min(cost, vault.bottle_caps)
            if paid < cost:
                logger.info("Vault %s is short on war upkeep: paid %d of %d", vault_id, paid, cost)
            vault.bottle_caps -= paid
        elif vault.bottle_caps >= cost:
            vault.bottle_caps -= cost
        else:
            _lapse(db_session, relation, now)
        relation.settled_at = now
        db_session.add(relation)
    db_session.add(vault)


def _lapse(db_session: AsyncSession, relation: VaultRelation, now: datetime) -> None:
    """A treaty the payer cannot fund voids back to contact; the billing day still advances."""
    relation.status = VaultRelationStatus.CONTACT
    relation.standing = max(MIN_STANDING, relation.standing + LAPSE_STANDING)
    relation.status_since = now
    logger.info("Treaty lapsed for non-payment: pair %s/%s", relation.vault_a_id, relation.vault_b_id)
    db_session.add(relation)
