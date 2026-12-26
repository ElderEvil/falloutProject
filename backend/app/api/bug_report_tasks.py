"""Dramatiq delivery for committed bug reports."""

import logging
from uuid import UUID

import dramatiq
from redis.asyncio import Redis
from starlette.concurrency import run_in_threadpool

import app.core.dramatiq  # ruff: ignore[unused-import] - configure the broker before registering the actor
from app.core.async_runtime import run_async
from app.core.config import settings
from app.db.session import task_session
from app.services import bug_report_service

logger = logging.getLogger(__name__)


async def _triage(report_id: UUID) -> None:
    async with task_session() as session, Redis.from_url(settings.redis_url, socket_timeout=5) as redis:
        await bug_report_service.triage(session, redis, report_id)


@dramatiq.actor(max_retries=0)
def triage_bug_report(report_id: str) -> None:
    """Run one optional classification on the worker loop."""
    run_async(_triage(UUID(report_id)))


async def enqueue(report_id: UUID | None) -> None:
    """Keep delivery failures independent of the accepted report."""
    if report_id is None or not settings.BUG_TRIAGE_ENABLED:
        return
    try:
        await run_in_threadpool(triage_bug_report.send, str(report_id))
    except Exception:
        logger.exception("Could not queue committed bug report %s", report_id)
