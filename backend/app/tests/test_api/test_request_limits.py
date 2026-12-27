"""The request body ceiling and multipart parse bounds wired from Settings."""

import logging

import pytest
from evillab_kit import RequestIdMiddleware
from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from httpx import ASGITransport, AsyncClient
from starlette.middleware.body_limit import RequestBodyLimitMiddleware
from starlette.middleware.gzip import GZipMiddleware

from app.core.config import settings
from app.core.logging import RequestIdFilter
from main import app


class TestRequestBodyLimit:
    """The ceiling must reject before routing, yet inside CORS and the request id."""

    async def test_oversized_body_is_rejected_before_routing(self, async_client) -> None:
        oversized = b"x" * (settings.MAX_REQUEST_BODY_BYTES + 1)

        response = await async_client.post(
            "/auth/login",
            content=oversized,
            headers={"content-type": "application/json"},
        )

        assert response.status_code == 413

    async def test_rejection_carries_cors_and_a_request_id(self, async_client) -> None:
        """The limit sits inside CORS and the request id, so the browser and the logs can see it."""
        origin = settings.BACKEND_CORS_ORIGINS[0]
        oversized = b"x" * (settings.MAX_REQUEST_BODY_BYTES + 1)

        response = await async_client.post(
            "/auth/login",
            content=oversized,
            headers={"content-type": "application/json", "origin": origin},
        )

        assert response.status_code == 413
        assert response.headers["access-control-allow-origin"] == origin
        assert response.headers["x-request-id"]

    async def test_body_under_the_ceiling_reaches_the_route(self, async_client) -> None:
        response = await async_client.post(
            "/auth/login",
            content=b'{"username":"nobody","password":"nope"}',
            headers={"content-type": "application/json"},
        )

        # Whatever the credential verdict, the request got past the limiter.
        assert response.status_code != 413


class TestFormLimits:
    """0.165+ parse bounds come from Settings rather than starlette's defaults."""

    def test_wiring_matches_settings(self) -> None:
        limiters = [middleware for middleware in app.user_middleware if middleware.cls is RequestBodyLimitMiddleware]
        assert len(limiters) == 1
        assert limiters[0].kwargs["max_body_size"] == settings.MAX_REQUEST_BODY_BYTES

        # user_middleware is outermost-first, so the limiter must sit inside CORS (a 413 keeps its
        # headers) and inside the request id, while staying outside routing and body parsing.
        stack = [middleware.cls for middleware in app.user_middleware]
        assert stack[0] is RequestIdMiddleware
        assert stack.index(CORSMiddleware) < stack.index(RequestBodyLimitMiddleware)
        assert stack.index(GZipMiddleware) > stack.index(RequestBodyLimitMiddleware)
        assert app.router.form_limits == {
            "max_fields": settings.MAX_FORM_FIELDS,
            "max_files": settings.MAX_FORM_FILES,
            "max_part_size": settings.MAX_FORM_PART_SIZE,
        }

    async def test_text_part_over_the_part_limit_is_rejected(self, async_client) -> None:
        """A text field beyond max_part_size fails parsing instead of being buffered."""
        oversized_field = "z" * (settings.MAX_FORM_PART_SIZE + 1)

        response = await async_client.post(
            "/chat/00000000-0000-0000-0000-000000000000/voice",
            files={"audio_file": ("clip.webm", b"audio", "audio/webm")},
            data={"note": oversized_field},
        )

        assert response.status_code == 400


@pytest.mark.parametrize("field", ["MAX_FORM_FIELDS", "MAX_FORM_FILES", "MAX_FORM_PART_SIZE"])
def test_form_limits_are_positive(field: str) -> None:
    assert getattr(settings, field) > 0


async def test_browser_can_read_failed_request_id(async_client) -> None:
    response = await async_client.get("/missing-resource", headers={"Origin": settings.BACKEND_CORS_ORIGINS[0]})
    assert response.status_code == 404
    assert response.headers["x-request-id"]
    assert "x-request-id" in response.headers.get("access-control-expose-headers", "").lower()


@pytest.mark.parametrize("fail", [False, True])
async def test_request_logs_share_one_response_id_and_restore_the_previous_context(fail: bool) -> None:
    def logged_id() -> str | None:
        record = logging.makeLogRecord({})
        RequestIdFilter().filter(record)
        return getattr(record, "request_id", None)

    previous = logged_id()
    application = FastAPI()
    application.add_middleware(RequestIdMiddleware)
    seen = []

    @application.get("/")
    async def probe(request: Request) -> Response:
        seen.append((request.state.request_id, logged_id()))
        if fail:
            raise RuntimeError("test failure")
        return Response(headers={"X-Request-ID": "downstream"})

    async with AsyncClient(transport=ASGITransport(app=application), base_url="http://test") as client:
        if fail:
            with pytest.raises(RuntimeError, match="test failure"):
                await client.get("/", headers={"X-Request-ID": "proxy-id"})
        else:
            response = await client.get("/", headers={"X-Request-ID": "proxy-id"})
            assert response.headers.get_list("x-request-id") == ["proxy-id"]
    assert seen == [("proxy-id", "proxy-id")]
    assert logged_id() == previous
