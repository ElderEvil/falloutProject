"""Synthesis reads the cleaned prose; the stored message keeps its stage directions."""

from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import pytest

from app.core.config import settings
from app.core.enums import GenderEnum
from app.schemas.chat_models import VoiceMessagePayload
from app.services.conversation_service import conversation_service
from app.services.dweller_ai_service import dweller_ai
from app.tests.test_services.test_dweller_ai_helpers import ai_env, fake_db, make_dweller, make_user
from app.utils.exceptions import ValidationException
from app.utils.narration_keys import narration_cache_key
from app.utils.voice_cast import cast_cache_key, resolve_voice

ELEVENLABS = "app.services.dweller_ai_service.get_elevenlabs_tts_service"
OPENROUTER = "app.services.dweller_ai_service.get_openrouter_tts_service"
MARKED = "*A shy, crackly huff escapes me, something like a laugh.* Favorite, huh? That's... nice to hear."
SPOKEN = "Favorite, huh? That's... nice to hear."
ONLY_BEAT = "*A gentle, broken smile flickers through the scars.*"


@pytest.fixture(autouse=True)
def _legacy_tts_chain(monkeypatch: pytest.MonkeyPatch) -> None:
    """Default to the legacy chain; cast tests opt back in explicitly."""
    monkeypatch.setattr(settings, "VOICE_CAST_ENABLED", False)


def _storage() -> MagicMock:
    storage = MagicMock(enabled=True)
    storage.file_exists.return_value = False
    storage.upload_file.return_value = "https://cdn.example.com/pa/line"
    return storage


def _dweller(**overrides) -> MagicMock:
    identity = {
        "age_group": "adult",
        "gender": "male",
        "health": 100,
        "max_health": 100,
        "radiation": 0,
        "status": "idle",
        "visual_attributes": {"race": "human"},
    }
    identity.update(overrides)
    return make_dweller(**identity)


async def test_voice_chat_speaks_only_the_prose() -> None:
    generate = AsyncMock(return_value=b"audio")
    with (
        patch.object(conversation_service, "ai_service", MagicMock(generate_audio=generate)),
        patch.object(conversation_service, "storage_service", None),
    ):
        await conversation_service._generate_tts_audio(MARKED, GenderEnum.MALE, uuid4(), uuid4())

    assert generate.await_args.kwargs["text"] == SPOKEN
    # The message the caller holds — and that gets persisted — is untouched.
    assert MARKED == "*A shy, crackly huff escapes me, something like a laugh.* Favorite, huh? That's... nice to hear."


async def test_voice_chat_with_only_stage_directions_fails_before_the_provider(caplog) -> None:
    generate = AsyncMock(return_value=b"audio")
    with (
        patch.object(conversation_service, "ai_service", MagicMock(generate_audio=generate)),
        patch.object(conversation_service, "storage_service", None),
        caplog.at_level("WARNING", logger="app.services.conversation_service"),
        pytest.raises(ValidationException, match="only stage directions"),
    ):
        await conversation_service._generate_tts_audio(ONLY_BEAT, GenderEnum.FEMALE, uuid4(), uuid4())
    generate.assert_not_awaited()
    assert "broken smile" not in caplog.text


async def test_legacy_audio_path_cleans_text_and_cache_key() -> None:
    dweller = _dweller()
    storage = _storage()
    eleven = MagicMock(is_enabled=True, generate_speech=AsyncMock(return_value=b"mp3-bytes"))
    with ai_env(storage=storage) as d, patch(ELEVENLABS, return_value=eleven):
        d.crud.get_full_info = AsyncMock(return_value=dweller)
        await dweller_ai.generate_audio(MARKED, make_user(), fake_db(), dweller_info=dweller)

    eleven.generate_speech.assert_awaited_once()
    assert eleven.generate_speech.await_args.kwargs["text"] == SPOKEN
    upload = storage.upload_file.call_args.kwargs
    assert upload["file_name"] == narration_cache_key(SPOKEN, "echo")
    # The stored line keeps the author's markup for the UI.
    assert d.crud.update.await_args.args[2].visual_attributes.voice_line_text == MARKED


async def test_cast_audio_path_cleans_text_and_cast_cache_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "VOICE_CAST_ENABLED", True)
    dweller = _dweller()
    storage = _storage()
    tts = MagicMock(is_enabled=True, generate_speech=AsyncMock(return_value=b"wav-bytes"))
    with ai_env(storage=storage) as d, patch(OPENROUTER, return_value=tts):
        d.crud.get_full_info = AsyncMock(return_value=dweller)
        await dweller_ai.generate_audio(MARKED, make_user(), fake_db(), dweller_info=dweller)

    assert tts.generate_speech.await_args.kwargs["text"] == SPOKEN
    assert storage.upload_file.call_args.kwargs["file_name"] == cast_cache_key(
        SPOKEN, resolve_voice("human", "adult", "male")
    )


async def test_audio_line_with_only_stage_directions_fails_before_any_provider() -> None:
    dweller = _dweller()
    tts = MagicMock(is_enabled=True, generate_speech=AsyncMock(return_value=b"wav"))
    eleven = MagicMock(is_enabled=True, generate_speech=AsyncMock(return_value=b"mp3"))
    with (
        ai_env(storage=_storage()) as d,
        patch(OPENROUTER, return_value=tts),
        patch(ELEVENLABS, return_value=eleven),
    ):
        d.crud.get_full_info = AsyncMock(return_value=dweller)
        with pytest.raises(ValidationException, match="no speakable text"):
            await dweller_ai.generate_audio(ONLY_BEAT, make_user(), fake_db(), dweller_info=dweller)
    tts.generate_speech.assert_not_awaited()
    eleven.generate_speech.assert_not_awaited()
    d.quota.check_quota.assert_not_awaited()
    d.crud.update.assert_not_awaited()


async def test_audio_line_with_no_text_at_all_fails_before_any_provider() -> None:
    """An empty line has nothing to speak: reject it instead of uploading silently."""
    dweller = _dweller()
    tts = MagicMock(is_enabled=True, generate_speech=AsyncMock(return_value=b"wav"))
    eleven = MagicMock(is_enabled=True, generate_speech=AsyncMock(return_value=b"mp3"))
    with (
        ai_env(storage=_storage()) as d,
        patch(OPENROUTER, return_value=tts),
        patch(ELEVENLABS, return_value=eleven),
    ):
        d.crud.get_full_info = AsyncMock(return_value=dweller)
        with pytest.raises(ValidationException, match="no speakable text"):
            await dweller_ai.generate_audio("", make_user(), fake_db(), dweller_info=dweller)
    tts.generate_speech.assert_not_awaited()
    eleven.generate_speech.assert_not_awaited()
    d.quota.check_quota.assert_not_awaited()


async def test_save_messages_writes_the_marked_text_unchanged() -> None:
    """The audio path cleans its own copy; what reaches the message write keeps the stage directions.

    This is a routing test over the write argument, not a persistence test: it pins that cleaning
    happens on the synthesis copy only. End-to-end persistence is covered where real sessions run.
    """
    payload = VoiceMessagePayload(
        transcribed_text="Are you okay?",
        user_audio_url=None,
        audio_duration=None,
        dweller_response_text=ONLY_BEAT + " Fine.",
        dweller_audio_url=None,
    )
    user = MagicMock(id=uuid4())
    dweller = MagicMock(id=uuid4(), vault=MagicMock(id=uuid4()))
    with (
        patch(
            "app.services.conversation_service.llm_interaction_crud.create",
            new=AsyncMock(return_value=MagicMock(id=uuid4())),
        ),
        patch(
            "app.services.conversation_service.chat_message_crud.create_message",
            new=AsyncMock(return_value=MagicMock(id=uuid4())),
        ) as create_message,
    ):
        await conversation_service._save_messages_to_db(MagicMock(), user, dweller, payload)

    stored = create_message.await_args_list[1].kwargs["obj_in"]
    assert stored.message_text == ONLY_BEAT + " Fine."
