import asyncio
from uuid import uuid4

import pytest
from pydantic_ai import capture_run_messages
from pydantic_ai.models.test import TestModel
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.bug_report import BugReport
from app.schemas.bug_report import BugReportCreate
from app.services.ai_service import AIService
from app.services.bug_report_service import submit, triage

pytest_plugins = ["app.tests.test_alembic._support"]


@pytest.mark.usefixtures("async_session")  # outer rollback boundary for raw worker commits
async def test_triage_uses_worker_session_and_limits_new_reports(db_connection, _shared_fake_redis, monkeypatch):
    redis = _shared_fake_redis
    monkeypatch.setattr(settings, "BUG_TRIAGE_DAILY_CAP", 1)
    monkeypatch.setattr(settings, "BUG_TRIAGE_ENABLED", True)
    provider = AIService()
    monkeypatch.setattr(provider, "_model", None)
    async with AsyncSession(
        bind=db_connection, expire_on_commit=False, join_transaction_mode="create_savepoint"
    ) as session:
        first = await submit(session, BugReportCreate(description="Blank page", context={"token": "secret"}), None)
        second = await submit(session, BugReportCreate(description="Missing room"), None)
        assert first is not None
        assert second is not None
        await triage(session, redis, first)
        pending = await session.get(BugReport, first)
        assert pending is not None
        assert pending.status == "new"
        output = {
            "severity": "high",
            "component": "UI",
            "summary": "Blank",
            "probable_cause": "Render error",
            "is_duplicate_of": None,
            "needs_user_reply": True,
            "suggested_next_step": "Get browser version",
        }
        model = TestModel(custom_output_args=output)
        monkeypatch.setattr(provider, "_model", model)
        monkeypatch.setattr(provider, "_using_gateway", False)
        await triage(session, redis, first)
        assert pending.status == "new"
        monkeypatch.setattr(provider, "_using_gateway", True)
        with capture_run_messages() as messages:
            await triage(session, redis, first)
        assert "Blank page" in str(messages)
        assert "secret" not in str(messages)
        await triage(session, redis, second)
        session.expire_all()
        row = await session.get(BugReport, first)
        assert row is not None
        assert (row.status, row.triage) == ("triaged", output)
        skipped = await session.get(BugReport, second)
        assert skipped is not None
        assert (skipped.status, skipped.triage) == ("new", None)


@pytest.mark.integration
async def test_concurrent_reports_dispatch_once(live_pg_engine):
    data = BugReportCreate(description=f"Blank page {uuid4()}")

    async def report():
        async with AsyncSession(live_pg_engine) as session:
            return await submit(session, data, None)

    ids = await asyncio.gather(*(report() for _ in range(8)))
    [report_id] = [value for value in ids if value is not None]
    async with AsyncSession(live_pg_engine) as session:
        row = await session.get(BugReport, report_id)
        assert row is not None
        assert row.occurrences == len(ids)
        await session.delete(row)
        await session.commit()
