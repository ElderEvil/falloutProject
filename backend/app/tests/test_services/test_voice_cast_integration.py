"""VOICE_CAST_ENABLED wiring: dweller narration and voice chat pick the cast voice, flag-off is untouched."""

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import pytest

from app.core.config import settings
from app.core.enums import GenderEnum
from app.services.conversation_service import conversation_service
from app.services.dweller_ai_service import dweller_ai
from app.tests.test_services.test_dweller_ai_helpers import ai_env, fake_db, make_dweller, make_user
from app.utils.exceptions import TTSProviderException
from app.utils.narration_keys import narration_cache_key
from app.utils.voice_cast import TTS_MODEL, cast_cache_key, resolve_voice

OPENROUTER = "app.services.dweller_ai_service.get_openrouter_tts_service"
ELEVENLABS = "app.services.dweller_ai_service.get_elevenlabs_tts_service"
URL = "https://cdn.example.com/pa/line"


def _storage(*, hit: bool = False) -> MagicMock:
    storage = MagicMock(enabled=True)
    storage.file_exists.return_value = hit
    storage.upload_file.return_value = URL
    storage.public_url.return_value = URL
    return storage


def _dweller(**overrides) -> MagicMock:
    identity = {
        "age_group": "adult",
        "gender": "female",
        "health": 100,
        "max_health": 100,
        "radiation": 0,
        "status": "idle",
        "visual_attributes": {"race": "ghoul"},
    }
    identity.update(overrides)
    return make_dweller(**identity)


async def test_cast_path_synthesizes_wav_under_the_cast_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "VOICE_CAST_ENABLED", True)
    dweller = _dweller()
    storage = _storage()
    tts = MagicMock(is_enabled=True, generate_speech=AsyncMock(return_value=b"wav-bytes"))
    with ai_env(storage=storage) as d, patch(OPENROUTER, return_value=tts):
        d.crud.get_full_info = AsyncMock(return_value=dweller)
        await dweller_ai.generate_audio("Line", make_user(), fake_db(), dweller_info=dweller)

    expected = resolve_voice("ghoul", "adult", "female")
    tts.generate_speech.assert_awaited_once_with(
        text="Line",
        voice="Kore",
        instructions=expected.instructions,
        speed=expected.speed,
        model=TTS_MODEL,
        response_format="wav",
    )
    upload = storage.upload_file.call_args.kwargs
    assert upload["file_name"] == cast_cache_key("Line", expected)
    assert upload["file_type"] == "audio/wav"
    d.quota.check_quota.assert_not_called()
    logged = d.llm.create.call_args.kwargs["obj_in"]
    assert (logged.provider, logged.model, logged.total_tokens) == ("openrouter", TTS_MODEL, 0)


async def test_cast_conditions_reach_the_provider(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "VOICE_CAST_ENABLED", True)
    dweller = _dweller(health=20, radiation=55, status="exploring")
    tts = MagicMock(is_enabled=True, generate_speech=AsyncMock(return_value=b"wav-bytes"))
    with ai_env(storage=_storage()) as d, patch(OPENROUTER, return_value=tts):
        d.crud.get_full_info = AsyncMock(return_value=dweller)
        await dweller_ai.generate_audio("Line", make_user(), fake_db(), dweller_info=dweller)

    expected = resolve_voice("ghoul", "adult", "female", ["injured", "rad_sick", "exhausted"])
    assert tts.generate_speech.await_args.kwargs["instructions"] == expected.instructions
    assert tts.generate_speech.await_args.kwargs["speed"] == expected.speed


async def test_cast_provider_failure_falls_through_to_the_legacy_chain(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "VOICE_CAST_ENABLED", True)
    dweller = _dweller()
    storage = _storage()
    tts = MagicMock(is_enabled=True, generate_speech=AsyncMock(side_effect=TTSProviderException("down")))
    eleven = MagicMock(is_enabled=False)
    ai = MagicMock(generate_audio=AsyncMock(return_value=b"mp3-bytes"))
    with (
        ai_env(storage=storage, ai=ai) as d,
        patch(OPENROUTER, return_value=tts),
        patch(ELEVENLABS, return_value=eleven),
    ):
        d.crud.get_full_info = AsyncMock(return_value=dweller)
        await dweller_ai.generate_audio("Line", make_user(), fake_db(), dweller_info=dweller)

    d.quota.check_quota.assert_awaited_once()
    upload = storage.upload_file.call_args.kwargs
    assert upload["file_name"] == narration_cache_key("Line", "echo")
    assert upload["file_type"] == "audio/mpeg"
    assert d.llm.create.call_args.kwargs["obj_in"].provider == "openai"


async def test_flag_off_never_touches_the_cast_provider(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "VOICE_CAST_ENABLED", False)
    dweller = _dweller()
    storage = _storage()
    eleven = MagicMock(is_enabled=True, generate_speech=AsyncMock(return_value=b"mp3-bytes"))
    factory = MagicMock()
    with ai_env(storage=storage) as d, patch(OPENROUTER, factory), patch(ELEVENLABS, return_value=eleven):
        d.crud.get_full_info = AsyncMock(return_value=dweller)
        await dweller_ai.generate_audio("Line", make_user(), fake_db(), dweller_info=dweller)

    factory.assert_not_called()
    eleven.generate_speech.assert_awaited_once()
    assert storage.upload_file.call_args.kwargs["file_name"] == narration_cache_key("Line", "echo")
    assert storage.upload_file.call_args.kwargs["file_type"] == "audio/mpeg"


def _chat_dweller(**overrides) -> SimpleNamespace:
    identity = {
        "visual_attributes": {"race": "super_mutant"},
        "age_group": "adult",
        "gender": "male",
        "health": 100,
        "max_health": 100,
        "radiation": 0,
        "status": "idle",
    }
    identity.update(overrides)
    return SimpleNamespace(**identity)


async def test_conversation_keeps_one_cast_voice_across_conditions(monkeypatch: pytest.MonkeyPatch) -> None:
    """One dweller keeps one voice, and that voice name never reaches a provider that rejects it."""
    monkeypatch.setattr(settings, "VOICE_CAST_ENABLED", True)
    generate = AsyncMock(return_value=b"audio")
    tts = MagicMock(is_enabled=True, generate_speech=AsyncMock(return_value=b"wav-bytes"))
    healthy = _chat_dweller()
    wounded = _chat_dweller(health=15, status="fighting")
    with (
        patch.object(conversation_service, "ai_service", MagicMock(generate_audio=generate)),
        patch.object(conversation_service, "storage_service", None),
        patch("app.services.conversation_service.get_openrouter_tts_service", return_value=tts),
    ):
        _, _, healthy_type = await conversation_service._generate_tts_audio(
            "One", GenderEnum.MALE, uuid4(), uuid4(), dweller=healthy
        )
        _, _, wounded_type = await conversation_service._generate_tts_audio(
            "Two", GenderEnum.MALE, uuid4(), uuid4(), dweller=wounded
        )

    assert (healthy_type, wounded_type) == ("audio/wav", "audio/wav")
    calls = tts.generate_speech.await_args_list
    assert [call.kwargs["voice"] for call in calls] == ["Orus", "Orus"]
    assert calls[0].kwargs["instructions"] != calls[1].kwargs["instructions"]
    # The cast voice belongs to the cast provider only: the legacy provider never sees it.
    generate.assert_not_awaited()


async def test_conversation_cast_failure_falls_back_to_a_legacy_voice(monkeypatch: pytest.MonkeyPatch) -> None:
    """When the cast provider fails, the legacy picker supplies a voice its own provider accepts."""
    monkeypatch.setattr(settings, "VOICE_CAST_ENABLED", True)
    generate = AsyncMock(return_value=b"mp3-bytes")
    tts = MagicMock(is_enabled=True, generate_speech=AsyncMock(side_effect=TTSProviderException(detail="down")))
    with (
        patch.object(conversation_service, "ai_service", MagicMock(generate_audio=generate)),
        patch.object(conversation_service, "storage_service", None),
        patch("app.services.conversation_service.get_openrouter_tts_service", return_value=tts),
    ):
        audio, _, content_type = await conversation_service._generate_tts_audio(
            "One", GenderEnum.MALE, uuid4(), uuid4(), dweller=_chat_dweller()
        )
    assert audio == b"mp3-bytes"
    assert generate.await_args is not None
    assert generate.await_args.kwargs["voice"] in {"echo", "fable", "onyx"}


async def test_cast_failure_reuses_a_cached_legacy_line(monkeypatch: pytest.MonkeyPatch) -> None:
    """A failed cast synthesis must find the legacy cache instead of paying a provider again."""
    monkeypatch.setattr(settings, "VOICE_CAST_ENABLED", True)
    dweller = _dweller()
    legacy_key = narration_cache_key("Line", "echo")
    storage = _storage()
    storage.file_exists.side_effect = lambda *, file_name, bucket_name: file_name == legacy_key
    tts = MagicMock(is_enabled=True, generate_speech=AsyncMock(side_effect=TTSProviderException(detail="down")))
    with ai_env(storage=storage) as d, patch(OPENROUTER, return_value=tts), patch(ELEVENLABS, return_value=MagicMock()):
        d.crud.get_full_info = AsyncMock(return_value=dweller)
        with patch.object(dweller_ai, "ai_service", MagicMock(generate_audio=AsyncMock())) as ai:
            await dweller_ai.generate_audio("Line", make_user(), fake_db(), dweller_info=dweller)
            ai.generate_audio.assert_not_awaited()

    asked = [call.kwargs.get("file_name") for call in storage.file_exists.call_args_list]
    assert legacy_key in asked, asked
    storage.upload_file.assert_not_called()
    d.quota.check_quota.assert_not_called()


async def test_conversation_flag_off_still_uses_the_legacy_picker(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "VOICE_CAST_ENABLED", False)
    generate = AsyncMock(return_value=b"audio")
    with (
        patch.object(conversation_service, "ai_service", MagicMock(generate_audio=generate)),
        patch.object(conversation_service, "storage_service", None),
    ):
        await conversation_service._generate_tts_audio(
            "One", GenderEnum.MALE, uuid4(), uuid4(), dweller=_chat_dweller()
        )
    assert generate.await_args.kwargs["voice"] in ["echo", "fable", "onyx"]
