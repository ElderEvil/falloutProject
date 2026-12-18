"""Advisory Jev triage for a newly spawned incident; fails open to the plain notification."""

import logging
from dataclasses import dataclass
from typing import Literal
from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.ai_constants import JEV_TRIAGE_OPERATION
from app.core.config import settings
from app.crud.dweller import dweller as dweller_crud
from app.crud.incident import incident_crud
from app.models.incident import Incident, get_incident_definition
from app.schemas.incident import IncidentTriage
from app.services.jev_service import is_configured, jev_service

logger = logging.getLogger(__name__)


@dataclass(frozen=True, slots=True)
class IncidentTriageResult:
    """Routed triage advice: one confident pick, or the plausible response options."""

    status: Literal["confident", "unsure"]
    pick: str
    probability: float
    offered: tuple[str, ...]
    model: str


async def _state_text(db_session: AsyncSession, incident: Incident, room_name: str) -> str:
    """Compact deterministic facts an incident triage decision can judge."""
    living = await dweller_crud.count_living_in_vault(db_session, incident.vault_id)
    active = await incident_crud.get_active_by_vault(db_session, incident.vault_id)
    objective = get_incident_definition(incident.type).objective.value
    return "\n".join(
        (
            f"Incident: {incident.type.value.replace('_', ' ').title()}",
            f"Difficulty: {incident.difficulty}",
            f"Room: {room_name}",
            f"Status: {incident.status.value}",
            f"Objective: {objective}",
            f"Living dwellers: {living}",
            f"Active incidents in vault: {len(active)}",
        )
    )


async def advise(
    db_session: AsyncSession,
    incident: Incident,
    room_name: str,
    *,
    user_id: UUID,
) -> IncidentTriageResult | None:
    """Ask Jev how to respond to a spawned incident; None when unavailable or unusable.

    Usage is recorded on the caller's session without committing, so the notification's
    commit persists it. Every Jev failure is swallowed so the notification still sends.
    """
    if not is_configured():
        return None

    state = await _state_text(db_session, incident, room_name)
    try:
        decision = await jev_service.decide(state, IncidentTriage)
    except Exception:
        logger.exception("Jev incident triage failed open for incident=%s", incident.id)
        return None

    await jev_service.record_usage(
        db_session, user_id, decision, output_type_name="IncidentTriage", usage=JEV_TRIAGE_OPERATION
    )

    if not decision.probabilities.get("action"):
        return None

    route = decision.route(
        "action",
        threshold=settings.JEV_TRIAGE_CONFIDENCE,
        minimum=settings.JEV_TRIAGE_OFFER_MIN_PROBABILITY,
    )
    if route.pick is None:
        return None
    return IncidentTriageResult(
        status="confident" if route.confident else "unsure",
        pick=route.pick,
        probability=route.probability,
        offered=tuple(route.offered),
        model=decision.model_name,
    )
