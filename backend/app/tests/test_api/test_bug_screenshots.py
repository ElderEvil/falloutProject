import io
from unittest.mock import Mock

import pytest
from PIL import Image
from sqlalchemy import event
from sqlmodel import select

from app.core.config import settings
from app.models.bug_report import BugReport
from app.services import bug_report_service

URL = "/bug-reports/with-screenshot"


@pytest.fixture
def storage(monkeypatch):
    client = Mock(enabled=True)
    client.upload_file.side_effect = lambda **kwargs: kwargs["file_name"]
    monkeypatch.setattr(bug_report_service, "get_storage_client", lambda: client)
    return client


@pytest.fixture
def form():
    buf = io.BytesIO()
    Image.new("RGB", (48, 32)).save(buf, format="PNG")
    return {
        "data": {"description": "Blank room", "context": '{"route":"/office"}'},
        "files": {"screenshot": ("private-name.png", buf.getvalue(), "image/png")},
    }


async def test_private_attachment_is_written_once(async_client, async_session, storage, form, superuser_token_headers):
    assert (await async_client.post(URL, **form)).status_code == 401
    for _ in range(2):
        response = await async_client.post(URL, **form, headers=superuser_token_headers)
        assert response.status_code == 202
        assert "screenshot" not in response.text
    row = (await async_session.exec(select(BugReport))).one()
    assert row.occurrences == 2
    assert row.context["route"] == "/office"
    storage.upload_file.assert_called_once()
    args = storage.upload_file.call_args.kwargs
    assert args["bucket_name"] == "bug-reports"
    assert args["file_name"] == row.context["screenshot_key"]
    assert "private-name" not in args["file_name"]
    assert args["require_private"] is True


@pytest.mark.parametrize("content", [b"not an image", b"x" * (3 * 1024 * 1024 + 1)])
async def test_invalid_screenshot_is_rejected(async_client, storage, form, superuser_token_headers, content):
    form["files"]["screenshot"] = ("fake.png", content, "image/png")
    response = await async_client.post(URL, **form, headers=superuser_token_headers)
    assert response.status_code == 400
    storage.upload_file.assert_not_called()


async def test_public_bucket_is_rejected(async_client, storage, form, superuser_token_headers, monkeypatch):
    monkeypatch.setattr(settings, "RUSTFS_PUBLIC_BUCKET_WHITELIST", ["bug-reports"])
    response = await async_client.post(URL, **form, headers=superuser_token_headers)
    assert response.status_code == 503
    storage.upload_file.assert_not_called()


async def test_rollback_removes_uploaded_file(async_client, async_session, storage, form, superuser_token_headers):
    def fail(_session):
        raise RuntimeError("commit failed")

    event.listen(async_session.sync_session, "before_commit", fail, once=True)
    with pytest.raises(RuntimeError, match="commit failed"):
        await async_client.post(URL, **form, headers=superuser_token_headers)
    await async_session.rollback()
    assert not (await async_session.exec(select(BugReport))).all()
    storage.delete_file.assert_called_once_with(
        bucket_name="bug-reports", file_name=storage.upload_file.call_args.kwargs["file_name"]
    )
