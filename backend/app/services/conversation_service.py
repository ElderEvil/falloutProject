"""Service for handling audio conversations between users and dwellers."""

import asyncio
import logging
import random
from uuid import UUID, uuid4

from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.config import settings
from app.core.enums import GenderEnum
from app.crud.chat_message import chat_message as chat_message_crud
from app.crud.llm_interaction import llm_interaction as llm_interaction_crud
from app.models import User
from app.models.chat_message import ChatMessageCreate
from app.options.races import RaceOption, race_of
from app.schemas.chat import VoiceChatResult
from app.schemas.chat_models import AgentChatResult, VoiceMessagePayload
from app.schemas.llm_interaction import LLMInteractionCreate
from app.services.access_service import get_accessible_dweller
from app.services.ai_service import get_ai_service
from app.services.chat.agent_runner import run_chat_agent
from app.services.chat.continuation import (
    begin_exchange,
    complete_exchange,
    record_exchange,
    schedule_exchange_finish,
)
from app.services.chat.guardrail import screen_input
from app.services.chat.notifications import send_chat_notification, unlock_places_after_conversation
from app.services.openrouter_tts_service import get_openrouter_tts_service
from app.services.prompt_service import get_instructions, get_provider_model_snapshot
from app.services.quota_service import quota_service
from app.services.storage import get_storage_client
from app.utils.exceptions import TTSProviderException, ValidationException
from app.utils.speech_text import speech_text
from app.utils.voice_cast import ResolvedVoice, conditions_for, resolve_voice

logger = logging.getLogger(__name__)


VOICE_MAP = {
    GenderEnum.MALE: ["echo", "fable", "onyx"],
    GenderEnum.FEMALE: ["nova", "shimmer", "alloy"],
}


class ConversationService:
    """Handles audio conversation logic: STT, LLM response, TTS."""

    def __init__(self):
        self.ai_service = get_ai_service()
        self.storage_service = get_storage_client()

    @staticmethod
    def _select_voice_for_gender(gender: GenderEnum | None) -> str:
        if gender is not None and gender in VOICE_MAP:
            return random.choice(VOICE_MAP[gender])
        return "alloy"

    @staticmethod
    def _cast_for(dweller) -> ResolvedVoice:
        """One archetype voice per dweller, stable across lines instead of a per-call random pick."""
        return resolve_voice(
            race_of(dweller) or RaceOption.HUMAN,
            dweller.age_group,
            dweller.gender,
            conditions_for(
                health=dweller.health,
                max_health=dweller.max_health,
                radiation=dweller.radiation,
                status=dweller.status,
            ),
        )

    async def _synthesize_cast(self, text: str, resolved: ResolvedVoice) -> bytes | None:
        """Synthesize through the cast provider; None when unavailable so the legacy chain still runs.

        Cast voice names (Puck, Kore, …) belong to the cast provider only — they must never be handed to a
        provider that validates its voice list.
        """
        tts = get_openrouter_tts_service()
        if not tts.is_enabled:
            return None
        try:
            return await tts.generate_speech(
                text=text,
                voice=resolved.voice,
                instructions=resolved.instructions,
                speed=resolved.speed,
                model=resolved.model,
                response_format="wav",
            )
        except TTSProviderException:
            logger.warning("Cast TTS failed for a voice reply, falling back to the legacy voice", exc_info=True)
            return None

    async def _transcribe_audio(
        self, audio_bytes: bytes, user_id: UUID, dweller_id: UUID, audio_filename: str
    ) -> tuple[str, str | None, float | None]:
        transcribed_text = await self.ai_service.transcribe_audio(audio_bytes, filename=audio_filename)
        logger.debug("Audio transcription completed")

        user_audio_url = None
        if self.storage_service is not None:
            # Opaque object key; v4 keeps stored paths unguessable.
            user_audio_filename = (
                f"chat/{user_id}/{dweller_id}/user_{uuid4()}.{audio_filename.rsplit('.', maxsplit=1)[-1]}"
            )
            user_audio_url = await asyncio.to_thread(
                self.storage_service.upload_file,
                file_data=audio_bytes,
                file_name=user_audio_filename,
                file_type="audio/webm",
                bucket_name="chat-audio",
            )

        return transcribed_text, user_audio_url, None

    async def _generate_response_with_agent(
        self, db_session: AsyncSession, dweller, transcribed_text: str, instructions: str, conversation=None
    ) -> AgentChatResult:
        return await run_chat_agent(
            db_session, dweller, transcribed_text, instructions, for_audio=True, conversation=conversation
        )

    async def _generate_tts_audio(
        self,
        text: str,
        gender: GenderEnum | None,
        user_id: UUID,
        dweller_id: UUID,
        *,
        dweller=None,
    ) -> tuple[bytes, str | None, str]:
        """Synthesize the dweller reply; returns (audio bytes, stored URL, content type)."""
        spoken_text = speech_text(text)
        if not spoken_text:
            logger.warning("Dweller voice reply has no speakable text after removing stage directions")
            raise ValidationException(detail="Voice reply contains only stage directions; nothing to speak.")
        resolved = self._cast_for(dweller) if settings.VOICE_CAST_ENABLED and dweller is not None else None
        audio_bytes: bytes | None = None
        content_type, extension = "audio/mpeg", "mp3"
        if resolved is not None:
            audio_bytes = await self._synthesize_cast(spoken_text, resolved)
            if audio_bytes is not None:
                content_type, extension = "audio/wav", "wav"
        if audio_bytes is None:
            voice = self._select_voice_for_gender(gender)
            logger.info("Generating TTS audio")
            audio_bytes = await self.ai_service.generate_audio(text=spoken_text, voice=voice, model="tts-1")
        audio_url = None
        if self.storage_service is not None:
            # Opaque object key; v4 keeps stored paths unguessable.
            audio_filename = f"chat/{user_id}/{dweller_id}/dweller_{uuid4()}.{extension}"
            audio_url = await asyncio.to_thread(
                self.storage_service.upload_file,
                file_data=audio_bytes,
                file_name=audio_filename,
                file_type=content_type,
                bucket_name="chat-audio",
            )
        return audio_bytes, audio_url, content_type

    async def _save_messages_to_db(
        self,
        db_session: AsyncSession,
        user: User,
        dweller,
        payload: VoiceMessagePayload,
        conversation=None,
    ) -> UUID:
        llm_int_create = LLMInteractionCreate(
            parameters=payload.transcribed_text,
            response=payload.dweller_response_text,
            usage="audio_chat",
            user_id=user.id,
            prompt_tokens=payload.prompt_tokens,
            completion_tokens=payload.completion_tokens,
            total_tokens=payload.total_tokens,
            provider=payload.provider,
            model=payload.model,
            prompt_id=payload.prompt_id,
            instructions_hash=payload.instructions_hash,
            instructions_snapshot=payload.instructions_snapshot,
        )
        llm_interaction = await llm_interaction_crud.create(db_session, obj_in=llm_int_create)
        await chat_message_crud.create_message(
            db_session,
            obj_in=ChatMessageCreate(
                vault_id=dweller.vault.id,
                from_user_id=user.id,
                to_dweller_id=dweller.id,
                message_text=payload.transcribed_text,
                audio_url=payload.user_audio_url,
                transcription=payload.transcribed_text,
                audio_duration=payload.audio_duration,
                conversation_id=conversation.id if conversation is not None else None,
            ),
        )
        chat_create_data = ChatMessageCreate(
            vault_id=dweller.vault.id,
            from_dweller_id=dweller.id,
            to_user_id=user.id,
            message_text=payload.dweller_response_text,
            audio_url=payload.dweller_audio_url,
            llm_interaction_id=llm_interaction.id,
            conversation_id=conversation.id if conversation is not None else None,
        )
        if payload.happiness_impact:
            chat_create_data.happiness_delta = payload.happiness_impact.delta
            chat_create_data.happiness_reason = payload.happiness_impact.reason_text
        dweller_message = await chat_message_crud.create_message(db_session, obj_in=chat_create_data)

        # Voice exchanges advance the same thread as text ones; without this the gap line
        # and the awareness digest keep measuring from the last typed message.
        if conversation is not None:
            await record_exchange(db_session, conversation, at=dweller_message.created_at)

        return dweller_message.id

    async def process_audio_message(
        self,
        db_session: AsyncSession,
        user: User,
        dweller_id: UUID,
        audio_bytes: bytes,
        audio_filename: str = "audio.webm",
    ) -> VoiceChatResult:
        if not audio_bytes:
            raise ValidationException(detail="Empty audio file")
        dweller = await get_accessible_dweller(dweller_id, user, db_session)
        if dweller.is_dead:
            raise ValidationException(detail="Cannot chat with a dead dweller.")

        logger.info("Transcribing audio message from user %s to dweller %s", user.id, dweller_id)
        transcribed_text, user_audio_url, audio_duration = await self._transcribe_audio(
            audio_bytes, user.id, dweller_id, audio_filename
        )

        # Check quota before spending a Jev call (after transcription, before the AI response).
        quota_result = await quota_service.check_quota(user.id, db_session)
        quota_result.ensure_allowed()

        # Shared boundary: a transcript is the same player text as a typed message and is judged
        # before the agent answers. The commit is deferred: the quota row lock taken above must
        # survive until the exchange's final commit (SERVICE_LAYER lock-scope rule).
        verdict = await screen_input(
            db_session, user_id=user.id, text=transcribed_text, age_group=dweller.age_group, commit=False
        )
        if verdict.blocked:
            raise ValidationException(detail=verdict.reason or "Message blocked by content screening.")

        async with db_session.begin_nested():
            instructions, prompt_id, instructions_hash = await get_instructions(db_session, "chat")
            provider, model = await get_provider_model_snapshot(db_session)
            instructions, conversation, thread = await begin_exchange(
                db_session, user_id=user.id, dweller=dweller, instructions=instructions
            )
            response = await self._generate_response_with_agent(
                db_session, dweller, transcribed_text, instructions, conversation=conversation
            )
            thread_id = await complete_exchange(db_session, thread=thread, state=response.conversation_state)
            dweller_audio_bytes, dweller_audio_url, dweller_audio_content_type = await self._generate_tts_audio(
                response.response_text, dweller.gender, user.id, dweller_id, dweller=dweller
            )
            payload = VoiceMessagePayload(
                transcribed_text=transcribed_text,
                user_audio_url=user_audio_url,
                audio_duration=audio_duration,
                dweller_response_text=response.response_text,
                dweller_audio_url=dweller_audio_url,
                happiness_impact=response.happiness_impact,
                action_suggestion=response.action_suggestion,
                prompt_tokens=response.prompt_tokens,
                completion_tokens=response.completion_tokens,
                total_tokens=response.total_tokens,
                provider=provider,
                model=model,
                prompt_id=prompt_id,
                instructions_hash=instructions_hash,
                instructions_snapshot=instructions,
            )
            dweller_message_id = await self._save_messages_to_db(
                db_session, user, dweller, payload, conversation=thread
            )
            unlocked_places = await unlock_places_after_conversation(db_session, dweller)
            result = VoiceChatResult(
                transcription=transcribed_text,
                user_audio_url=user_audio_url,
                dweller_response=response.response_text,
                dweller_audio_url=dweller_audio_url,
                dweller_audio_bytes=dweller_audio_bytes,
                dweller_audio_content_type=dweller_audio_content_type,
                dweller_message_id=dweller_message_id,
                happiness_impact=response.happiness_impact,
                action_suggestion=response.action_suggestion,
                unlocked_places=unlocked_places,
            )
        await db_session.commit()
        schedule_exchange_finish(thread_id)
        await send_chat_notification(
            user_id=user.id,
            dweller_id=dweller_id,
            dweller_message_id=result.dweller_message_id,
            happiness_impact=result.happiness_impact,
            action_suggestion=result.action_suggestion,
        )
        return result


# Singleton instance
conversation_service = ConversationService()
