import asyncio
from unittest.mock import Mock

import pytest
from evillab_kit import RequestIdMiddleware, get_request_id, set_request_id
from fastapi import FastAPI, Request
from httpx import ASGITransport, AsyncClient
from sqlmodel import select

from app.api.bug_report_tasks import triage_bug_report
from app.core.config import settings
from app.models.bug_report import BugReport
from app.services import bug_report_service
from main import app


async def test_anonymous_reports_are_deduplicated(async_client, async_session):
    payload = {"description": "Can't open the office", "context": {"route": "/vault"}}
    first = await async_client.post("/bug-reports", json=payload)
    assert first.status_code == 202
    assert first.json() == {"msg": "Report received"}
    assert (await async_client.post("/bug-reports", json=payload)).status_code == 202
    row = (await async_session.exec(select(BugReport))).one()
    assert (row.kind, row.status, row.user_id, row.occurrences) == ("user", "new", None, 2)
    assert row.context == payload["context"]


@pytest.mark.parametrize(
    "payload",
    [
        {"description": "   "},
        {"description": "bad\x00text"},
        {"description": "test", "context": {"items": [{"text": "bad\x00value"}]}},
        {"description": "test", "context": {"bad\x00key": 1}},
        {"description": "test", "context": {"text": "é" * 8192}},
        {"description": "test", "kind": "auto"},
    ],
)
async def test_invalid_reports_are_rejected(async_client, payload):
    assert (await async_client.post("/bug-reports", json=payload)).status_code == 422


async def test_authenticated_report_and_broker_failure(
    async_client, async_session, superuser_token_headers, superuser, monkeypatch
):
    monkeypatch.setattr(settings, "BUG_TRIAGE_ENABLED", True)
    send = Mock(side_effect=ConnectionError)
    monkeypatch.setattr(triage_bug_report, "send", send)
    data = {"description": "Blank page"}
    invalid = await async_client.post("/bug-reports", json=data, headers={"Authorization": "Bearer invalid"})
    assert invalid.status_code == 401
    for _ in range(2):
        response = await async_client.post("/bug-reports", json=data, headers=superuser_token_headers)
        assert response.status_code == 202
    row = (await async_session.exec(select(BugReport))).one()
    assert row.user_id == superuser.id
    assert (row.status, row.occurrences) == ("new", 2)
    send.assert_called_once_with(str(row.id))


async def test_capture_is_opt_in_and_groups_dynamic_routes(async_session, session_factory, monkeypatch):
    application = FastAPI()
    application.add_middleware(RequestIdMiddleware)
    application.add_exception_handler(Exception, app.exception_handlers[Exception])
    monkeypatch.setattr(bug_report_service, "async_session_maker", session_factory)
    monkeypatch.setattr(settings, "BUG_TRIAGE_ENABLED", True)
    send = Mock()
    monkeypatch.setattr(triage_bug_report, "send", send)

    path = "/fail/{name}"

    @application.get(path)
    async def fail(name: str):
        raise RuntimeError(f"sensitive {name}")

    transport = ASGITransport(app=application, raise_app_exceptions=False)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        monkeypatch.setattr(settings, "BUG_REPORT_CAPTURE", False)
        assert (await client.get("/fail/disabled")).status_code == 500
        assert not (await async_session.exec(select(BugReport))).all()
        monkeypatch.setattr(settings, "BUG_REPORT_CAPTURE", True)
        assert (await client.get("/missing")).status_code == 404
        for name in ("private", "secret"):
            response = await client.get(f"/fail/{name}?token=hidden", headers={"X-Request-ID": "request-1"})
            assert response.status_code == 500
            assert response.headers["x-request-id"] == "request-1"
            assert response.json() == {"detail": "Internal Server Error"}
    row = (await async_session.exec(select(BugReport))).one()
    assert row.kind == "auto"
    assert row.occurrences == 2
    assert row.context == {"request_id": "request-1", "route": path, "method": "GET"}
    assert "RuntimeError" in row.description
    assert "in fail" in row.traceback
    assert all(word not in str(row.model_dump()) for word in ("sensitive", "private", "secret", "hidden"))
    send.assert_called_once_with(str(row.id))


async def test_commit_failure_never_queues_a_report(async_client, async_session, monkeypatch):
    from sqlalchemy import event

    monkeypatch.setattr(settings, "BUG_TRIAGE_ENABLED", True)
    monkeypatch.setattr(settings, "BUG_REPORT_CAPTURE", False)
    send = Mock()
    monkeypatch.setattr(triage_bug_report, "send", send)

    def reject_commit(_session):
        raise RuntimeError("commit rejected")

    event.listen(async_session.sync_session, "before_commit", reject_commit, once=True)
    with pytest.raises(RuntimeError, match="commit rejected"):
        await async_client.post("/bug-reports", json={"description": "test"})
    await async_session.rollback()
    assert not (await async_session.exec(select(BugReport))).all()
    send.assert_not_called()


async def test_capture_sheds_concurrent_failures_and_times_out(monkeypatch):
    from contextlib import asynccontextmanager

    from app.api.v1.endpoints import bug_reports

    started = asyncio.Event()
    admissions = []

    @asynccontextmanager
    async def unavailable():
        admissions.append(get_request_id())
        started.set()
        await asyncio.Event().wait()
        yield

    monkeypatch.setattr(settings, "BUG_REPORT_CAPTURE", True)
    monkeypatch.setattr(bug_report_service, "async_session_maker", unavailable)
    monkeypatch.setattr(bug_reports, "CAPTURE_TIMEOUT", 0.1, raising=False)
    request = Request({"type": "http", "method": "GET", "state": {"request_id": "failed-request"}})

    async def capture_and_check_context():
        set_request_id("outer-request")
        response = await bug_reports.unhandled_exception(request, RuntimeError())
        assert get_request_id() == "outer-request"
        return response

    async with asyncio.timeout(1):
        first = asyncio.create_task(capture_and_check_context())
        await started.wait()
        second = await bug_reports.unhandled_exception(request, RuntimeError())
        assert (await first).status_code == second.status_code == 500
        assert admissions == ["failed-request"]
        assert get_request_id() is None
