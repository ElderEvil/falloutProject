"""OpenRouter TTS payload shape: optional cast fields and container handling, no network."""

import io
import struct
import wave
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.core.config import settings
from app.services import openrouter_tts_service
from app.services.openrouter_tts_service import DEFAULT_MODEL, DEFAULT_VOICE, OpenRouterTtsService
from app.utils.exceptions import TTSProviderException

PCM = struct.pack("<100h", *([0] * 100))
CLIENT = "app.services.openrouter_tts_service.httpx.AsyncClient"


def _response(content: bytes = PCM) -> MagicMock:
    return MagicMock(status_code=200, content=content, text="")


def _client(response: MagicMock) -> MagicMock:
    client = MagicMock()
    client.__aenter__ = AsyncMock(return_value=client)
    client.__aexit__ = AsyncMock(return_value=False)
    client.post = AsyncMock(return_value=response)
    return client


@pytest.fixture
def configured(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "OPENROUTER_API_KEY", "test-key")


async def test_defaults_keep_the_legacy_payload_and_wrap_pcm(configured) -> None:
    client = _client(_response())
    with patch(CLIENT, return_value=client):
        audio = await OpenRouterTtsService().generate_speech("Daily broadcast")

    client.post.assert_awaited_once()
    payload = client.post.await_args.kwargs["json"]
    assert payload == {
        "model": DEFAULT_MODEL,
        "input": "Daily broadcast",
        "voice": DEFAULT_VOICE,
        "response_format": "pcm",
    }
    with wave.open(io.BytesIO(audio), "rb") as wav:
        assert wav.getframerate() == 44100


async def test_cast_fields_are_forwarded(configured) -> None:
    client = _client(_response())
    with patch(CLIENT, return_value=client):
        await OpenRouterTtsService().generate_speech(
            "Line",
            voice="Kore",
            instructions="Speak as a vault medic.",
            speed=0.9,
            model="google/gemini-3.8-flash-tts",
            response_format="wav",
        )

    payload = client.post.await_args.kwargs["json"]
    assert payload["voice"] == "Kore"
    assert payload["instructions"] == "Speak as a vault medic."
    assert payload["speed"] == 0.9
    assert payload["model"] == "google/gemini-3.8-flash-tts"
    assert payload["response_format"] == "wav"


async def test_zero_speed_is_sent_not_dropped(configured) -> None:
    client = _client(_response())
    with patch(CLIENT, return_value=client):
        await OpenRouterTtsService().generate_speech("Line", speed=0.0)
    assert client.post.await_args.kwargs["json"]["speed"] == 0.0


async def test_wav_responses_are_returned_untouched(configured) -> None:
    wav = b"RIFF....WAVEfmt "
    client = _client(_response(content=wav))
    with patch(CLIENT, return_value=client):
        audio = await OpenRouterTtsService().generate_speech("Line", voice="Kore", response_format="wav")
    assert audio == wav


async def test_unconfigured_provider_raises_before_any_request(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "OPENROUTER_API_KEY", "")
    client = _client(_response())
    with patch(CLIENT, return_value=client), pytest.raises(TTSProviderException, match="not configured"):
        await OpenRouterTtsService().generate_speech("Line")
    client.post.assert_not_awaited()


async def test_provider_error_status_does_not_leak_the_key(configured) -> None:
    client = _client(MagicMock(status_code=401, content=b"", text="unauthorized"))
    with patch(CLIENT, return_value=client), pytest.raises(TTSProviderException) as error:
        await OpenRouterTtsService().generate_speech("Line")
    assert "test-key" not in str(error.value)


def test_module_singleton_is_shared() -> None:
    assert openrouter_tts_service.get_openrouter_tts_service() is openrouter_tts_service._OPENROUTER_TTS_INSTANCE
