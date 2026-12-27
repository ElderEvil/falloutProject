"""Capture owns its commit. The caller can dispatch only the newly committed ID."""

import hashlib
import json
import re
import traceback
from pathlib import Path
from uuid import UUID

from pydantic_ai import Agent
from redis.asyncio import Redis
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.crud import bug_report
from app.db.redis import increment_expiring_counter
from app.db.session import async_session_maker
from app.models.bug_report import BugReport
from app.schemas.bug_report import BugReportCreate, BugTriage
from app.services.ai_service import AIService
from app.services.prompt_service import get_instructions
from app.utils.time import utcnow


def _fingerprint(*parts: str) -> str:
    return hashlib.sha256(json.dumps(parts).encode()).hexdigest()


async def _save_transaction(session: AsyncSession, report: BugReport) -> UUID | None:
    inserted = await bug_report.record(session, report)
    await session.commit()
    return report.id if inserted else None


async def submit(session: AsyncSession, data: BugReportCreate, user_id: UUID | None) -> UUID | None:
    report = BugReport(
        kind="user",
        user_id=user_id,
        description=data.description,
        context=data.context,
        fingerprint=_fingerprint("user", str(user_id), data.description.casefold(), str(data.context.get("route", ""))),
    )
    return await _save_transaction(session, report)


async def capture(exc: Exception, method: str, route: str, request_id: str) -> UUID | None:
    # Don't persist raw URLs, request bodies, exception messages, source or local variables.
    frames = traceback.extract_tb(exc.__traceback__, limit=-30)
    stack = "\n".join(f"{Path(frame.filename).name}:{frame.lineno} in {frame.name}" for frame in frames)
    error = type(exc).__qualname__
    report = BugReport(
        kind="auto",
        description=f"{error} on {method} {route}",
        context={"method": method, "route": route, "request_id": request_id[:128]},
        traceback=stack,
        fingerprint=_fingerprint("auto", error, method, route, stack),
    )
    # The failed request may have left its transaction unusable.
    async with async_session_maker() as session:
        return await _save_transaction(session, report)


async def triage(session: AsyncSession, redis: Redis, report_id: UUID) -> None:
    if not settings.BUG_TRIAGE_ENABLED or not settings.BUG_TRIAGE_DAILY_CAP:
        return
    provider = AIService()
    model = provider.model
    if model is None or not provider.using_gateway:
        return
    report = await bug_report.get(session, report_id)
    if report is None or report.status != "new":
        return
    key = f"bug-triage:{utcnow().date()}"
    count = await increment_expiring_counter(redis, key, 86400)
    if count > settings.BUG_TRIAGE_DAILY_CAP:
        return

    instructions, _, _ = await get_instructions(session, "bug_triage")
    # Exclude reporter identity, client diagnostics and correlation IDs from the provider request.
    description = re.sub(r"(?i)\b(bearer|password|token|api[_-]?key)[\s:=]+\S+", "[redacted]", report.description)
    prompt = json.dumps({"description": description, "stack": report.traceback})
    await session.commit()  # release the connection during the external call
    agent = Agent(model, output_type=BugTriage, instructions=instructions)
    result = await agent.run(prompt)
    report.triage = result.output.model_dump(mode="json")
    report.status = "triaged"
    await session.commit()
