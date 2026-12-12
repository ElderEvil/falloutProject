"""The app-level request body ceiling and form-parse bounds wired from Settings."""

import pytest

from app.core.config import settings
from main import app


class TestRequestBodyLimit:
    """FastAPI owns the limiter (0.164+): the ceiling must reject before routing."""

    async def test_oversized_body_is_rejected_before_routing(self, async_client) -> None:
        oversized = b"x" * (settings.MAX_REQUEST_BODY_BYTES + 1)

        response = await async_client.post(
            "/auth/login",
            content=oversized,
            headers={"content-type": "application/json"},
        )

        assert response.status_code == 413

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
        assert app.max_body_size == settings.MAX_REQUEST_BODY_BYTES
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
