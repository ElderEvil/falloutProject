import asyncio
import json
import logging
from datetime import timedelta
from math import ceil
from typing import Any
from uuid import UUID

from pydantic_ai.exceptions import AgentRunError, ModelHTTPError, UnexpectedModelBehavior
from sqlmodel.ext.asyncio.session import AsyncSession

from app.agents.deps import BackstoryDeps, ExtendBioDeps, MilestoneLineDeps, VisualAttributesDeps
from app.agents.dweller_agents import (
    backstory_agent,
    bio_extension_agent,
    milestone_line_agent,
    visual_attributes_agent,
)
from app.core.config import settings, voice_line_kind_allowed
from app.crud.dweller import dweller as dweller_crud
from app.crud.llm_interaction import llm_interaction as llm_interaction_crud
from app.crud.room import room as room_crud
from app.crud.social_event import social_event_crud
from app.crud.user import user as user_crud
from app.crud.vault import vault as vault_crud
from app.models import User
from app.models.base import SPECIALModel
from app.models.dweller import BIO_MAX_CHARS, Dweller
from app.options.appearance import face_accessory_options
from app.options.races import RaceOption, passes_as_human, race_of
from app.schemas.dweller import DwellerReadFull, DwellerUpdate, DwellerVisualAttributes
from app.schemas.llm_interaction import LLMInteractionCreate
from app.services.ai_service import get_ai_service
from app.services.bio_service import bio_service, compile_bio, truncate_bio
from app.services.dweller_service import dweller_service
from app.services.elevenlabs_service import get_elevenlabs_tts_service
from app.services.map import bio_registration
from app.services.openrouter_tts_service import get_openrouter_tts_service
from app.services.prompt_service import get_instructions, get_provider_model_snapshot
from app.services.quota_service import quota_service
from app.services.storage import get_storage_client
from app.utils.dweller_assets import is_default_dweller_image
from app.utils.exceptions import (
    AIAudioException,
    AIProviderException,
    AIStorageException,
    ContentNoChangeException,
    ElevenLabsProviderException,
    QuotaExceededException,
    TTSProviderException,
    ValidationException,
)
from app.utils.narration_keys import elevenlabs_voice_id, narration_cache_key
from app.utils.speech_text import speech_text
from app.utils.time import utcnow
from app.utils.voice_cast import ResolvedVoice, cast_cache_key, conditions_for, resolve_voice

logger = logging.getLogger(__name__)

BIO_MAX_LENGTH = 900

#: A pair voiced for a kind within this span is not re-paid when it re-transitions to that kind.
VOICE_LINE_REPEAT_SECONDS = 24 * 3600
#: Rows younger than this are voice candidates; a provider miss is retried each tick until it closes.
VOICE_LINE_WINDOW_SECONDS = 5 * 60


def _require_image_bytes(data: bytes | str) -> bytes:
    """Narrow generated image data: only bytes are uploadable, a URL is not."""
    if not isinstance(data, bytes):
        raise AIProviderException(detail="Image generation did not return image data")
    return data


async def _resolve_dweller(
    db_session: AsyncSession,
    dweller_info: DwellerReadFull | None,
    dweller_id: UUID | None,
) -> DwellerReadFull:
    """Return the supplied dweller, or load the full read model by id."""
    if dweller_info is not None:
        return dweller_info
    if dweller_id is None:
        raise ValidationException(detail="Either a dweller id or an existing dweller is required")
    return await dweller_crud.get_full_info(db_session, dweller_id)


# Visual-attribute fields that may only reflect items the dweller owns/equips.
EQUIPMENT_RESTRICTED_FIELDS = ("accessory", "object_held")


def restrict_equipment_fields(visual_attributes: dict[str, Any], equipped_items: list[str]) -> None:
    """Remove accessory/object_held fields that do not match equipped items or a cosmetic face accessory."""
    allowed = {"accessory": {*equipped_items, *face_accessory_options}, "object_held": set(equipped_items)}
    for field in EQUIPMENT_RESTRICTED_FIELDS:
        if visual_attributes.get(field) not in allowed[field]:
            visual_attributes.pop(field, None)


class DwellerAIService:
    def __init__(self):
        self.storage_service = get_storage_client()
        self.ai_service = get_ai_service()

    async def _register_map_places_best_effort(
        self,
        db_session: AsyncSession,
        dweller_obj: DwellerReadFull,
        *,
        origin_place: str,
        visited_places: list[str],
        explicit_origin: str | None = None,
    ) -> bool:
        """Register bio-extracted places on the world map — best-effort, never raises."""
        try:
            return await bio_registration.register_bio_places(
                db_session,
                dweller_obj,
                origin_place=origin_place,
                visited_places=visited_places,
                explicit_origin=explicit_origin,
                commit=False,
            )
        except Exception:
            logger.exception("Failed to register map places for dweller %s", dweller_obj.id)
            return False

    def _extract_usage(self, result: Any, *, agent_name: str) -> tuple[int | None, int | None, int | None]:
        """Extract token usage from an agent result, tolerating provider failures."""
        try:
            usage = result.usage()
        except Exception:
            logger.exception("Failed to extract usage info from %s agent result", agent_name)
            return None, None, None
        else:
            return usage.input_tokens, usage.output_tokens, usage.total_tokens

    async def _record_llm_interaction(
        self,
        db_session: AsyncSession,
        *,
        user: User,
        parameters: str | None,
        response: str,
        usage: str,
        provider: str,
        model: str,
        prompt_id: UUID | None,
        instructions_hash: str,
        instructions: str,
        result: Any,
        agent_name: str,
    ) -> None:
        """Persist one LLM interaction, extracting token usage from the agent result."""
        prompt_tokens, completion_tokens, total_tokens = self._extract_usage(result, agent_name=agent_name)
        await llm_interaction_crud.create(
            db_session,
            obj_in=LLMInteractionCreate(
                parameters=parameters,
                response=response,
                usage=usage,
                user_id=user.id,
                prompt_tokens=prompt_tokens,
                completion_tokens=completion_tokens,
                total_tokens=total_tokens,
                provider=provider,
                model=model,
                prompt_id=prompt_id,
                instructions_hash=instructions_hash,
                instructions_snapshot=instructions,
            ),
        )

    @staticmethod
    def _provider_error_detail(error: ModelHTTPError) -> str:
        """Return a safe provider message suitable for a player-facing API response."""
        if isinstance(error.body, dict):
            message = error.body.get("message")
            if isinstance(message, str) and message:
                return message
        return f"AI provider request failed (HTTP {error.status_code})"

    async def generate_backstory(
        self,
        user: User,
        db_session: AsyncSession,
        *,
        dweller_id: UUID | None = None,
        dweller_info: DwellerReadFull | None = None,
        origin: str | None = None,
    ) -> DwellerReadFull:
        """Generate a backstory for a dweller using PydanticAI agent."""
        quota_result = await quota_service.check_quota(user.id, db_session)
        if not quota_result.allowed:
            raise QuotaExceededException(
                detail=f"Monthly token quota exceeded. Used: {quota_result.used}/{quota_result.limit} tokens."
            )

        dweller_obj = await _resolve_dweller(db_session, dweller_info, dweller_id)

        location = origin or "Wasteland"
        special_stats = SPECIALModel.format_special_stats(dweller_obj)

        # Create dependencies for the agent
        deps = BackstoryDeps(
            first_name=dweller_obj.first_name,
            gender=dweller_obj.gender,
            special_stats=special_stats,
            location=location,
        )

        instructions, prompt_id, instructions_hash = await get_instructions(db_session, "backstory")
        provider, model = await get_provider_model_snapshot(db_session)

        # Run the backstory agent
        result = await backstory_agent.run(
            f"Tell me about yourself, {dweller_obj.first_name}.", deps=deps, instructions=instructions
        )
        backstory = result.output.bio

        # Keep generated biographies within the prompt's rendering-friendly upper bound.
        if len(backstory) > BIO_MAX_LENGTH:
            backstory = truncate_bio(backstory, BIO_MAX_LENGTH)
            msg = f"Backstory exceeded max length, truncated to {BIO_MAX_LENGTH} characters"
            logger.warning(msg)

        entries = bio_service.with_origin(dweller_obj, backstory)
        await dweller_crud.update(
            db_session,
            dweller_obj.id,
            DwellerUpdate(bio=compile_bio(entries), bio_entries=entries),
        )

        # Register bio-extracted places on the world map (best-effort; after bio commit)
        registered = await self._register_map_places_best_effort(
            db_session,
            dweller_obj,
            origin_place=result.output.origin_place,
            visited_places=result.output.visited_places,
            explicit_origin=origin,
        )

        await self._record_llm_interaction(
            db_session,
            user=user,
            parameters=origin,
            response=backstory,
            usage="generate_backstory",
            provider=provider,
            model=model,
            prompt_id=prompt_id,
            instructions_hash=instructions_hash,
            instructions=instructions,
            result=result,
            agent_name="backstory",
        )
        await db_session.commit()
        if not registered:
            await bio_registration.notify_bio_registration_failure(db_session, dweller_obj)

        return dweller_obj

    async def extend_bio(self, db_session: AsyncSession, dweller_id: UUID, user: User) -> DwellerReadFull:
        """Extend existing dweller bio using PydanticAI agent."""
        # Check quota before making LLM call
        quota_result = await quota_service.check_quota(user.id, db_session)
        if not quota_result.allowed:
            raise QuotaExceededException(
                detail=f"Monthly token quota exceeded. Used: {quota_result.used}/{quota_result.limit} tokens."
            )

        dweller_obj = await dweller_crud.get_full_info(db_session, dweller_id)
        if not dweller_obj.bio:
            raise ContentNoChangeException(detail="Dweller doesn't have a bio to extend")

        # Extend the origin only: feeding the compiled bio would fold life entries into it.
        origin_text = bio_service.origin_text(dweller_obj)
        if not origin_text:
            raise ContentNoChangeException(detail="Dweller doesn't have a bio to extend")

        # Create dependencies for the agent
        deps = ExtendBioDeps(current_bio=origin_text)

        instructions, prompt_id, instructions_hash = await get_instructions(db_session, "extend_bio")
        provider, model = await get_provider_model_snapshot(db_session)

        # Run the bio extension agent
        result = await bio_extension_agent.run(
            "Please extend this biography with more details.", deps=deps, instructions=instructions
        )
        extended_bio = result.output.extended_bio

        full_bio = f"{origin_text}\n\n{extended_bio}"

        # Length guard (D15): ensure the combined bio fits within the model's max_length
        if len(full_bio) > BIO_MAX_CHARS:
            full_bio = truncate_bio(full_bio)
            msg = f"Extended bio exceeded max length, truncated to {BIO_MAX_CHARS} characters"
            logger.warning(msg)

        entries = bio_service.with_origin(dweller_obj, full_bio)
        await dweller_crud.update(db_session, dweller_id, DwellerUpdate(bio=compile_bio(entries), bio_entries=entries))

        # Register bio-extracted places on the world map (best-effort; after bio commit)
        registered = await self._register_map_places_best_effort(
            db_session,
            dweller_obj,
            origin_place="",
            visited_places=result.output.visited_places,
        )

        await self._record_llm_interaction(
            db_session,
            user=user,
            parameters=origin_text,
            response=extended_bio,
            usage="extend_bio",
            provider=provider,
            model=model,
            prompt_id=prompt_id,
            instructions_hash=instructions_hash,
            instructions=instructions,
            result=result,
            agent_name="bio extension",
        )
        await db_session.commit()
        if not registered:
            await bio_registration.notify_bio_registration_failure(db_session, dweller_obj)

        return await dweller_crud.get_full_info(db_session, dweller_id)

    async def generate_visual_attributes(
        self,
        user: User,
        db_session: AsyncSession,
        *,
        dweller_id: UUID | None = None,
        dweller_info: DwellerReadFull | None = None,
    ) -> DwellerReadFull:
        """Generate visual attributes for a dweller using PydanticAI agent."""
        # Check quota before making LLM call
        quota_result = await quota_service.check_quota(user.id, db_session)
        if not quota_result.allowed:
            raise QuotaExceededException(
                detail=f"Monthly token quota exceeded. Used: {quota_result.used}/{quota_result.limit} tokens."
            )

        dweller_obj = await _resolve_dweller(db_session, dweller_info, dweller_id)

        existing_attrs = dweller_obj.visual_attributes or {}

        dweller_race = existing_attrs.get("race") if isinstance(existing_attrs, dict) else None
        dweller_faction = existing_attrs.get("faction") if isinstance(existing_attrs, dict) else None
        dweller_state = existing_attrs.get("state_of_being") if isinstance(existing_attrs, dict) else None
        # A passing synth is presented to the agent as human so no synthetic descriptor reaches the portrait.
        portrait_race = RaceOption.HUMAN if passes_as_human(dweller_race, dweller_state) else dweller_race

        equipped_items = [item.name for item in (dweller_obj.weapon, dweller_obj.outfit) if item is not None]

        deps = VisualAttributesDeps(
            first_name=dweller_obj.first_name,
            last_name=dweller_obj.last_name or "",
            gender=dweller_obj.gender,
            bio=dweller_obj.bio,
            race=portrait_race,
            faction=dweller_faction,
            equipped_items=equipped_items,
        )

        instructions, prompt_id, instructions_hash = await get_instructions(db_session, "visual_attributes")
        provider, model = await get_provider_model_snapshot(db_session)

        try:
            result = await visual_attributes_agent.run(
                f"Create visual attributes for {dweller_obj.first_name} {dweller_obj.last_name}.",
                deps=deps,
                instructions=instructions,
            )
        except ModelHTTPError as error:
            logger.exception("Appearance generation provider request failed for dweller %s", dweller_obj.id)
            raise AIProviderException(detail=self._provider_error_detail(error)) from error
        except UnexpectedModelBehavior as error:
            logger.exception("Appearance generation returned invalid structured output for dweller %s", dweller_obj.id)
            raise AIProviderException(
                detail="The AI provider returned an invalid appearance response. Please try again.",
            ) from error

        visual_attributes = result.output.model_dump(exclude_none=True)

        restrict_equipment_fields(visual_attributes, equipped_items)

        if isinstance(existing_attrs, dict):
            for key in ("race", "faction", "age", "state_of_being", "progression"):
                if key in existing_attrs:
                    visual_attributes[key] = existing_attrs[key]
                else:
                    visual_attributes.pop(key, None)
            for key in ("voice_line_text", "voice_line_url"):
                if key in existing_attrs and key not in visual_attributes:
                    visual_attributes[key] = existing_attrs[key]

        await dweller_crud.update(db_session, dweller_obj.id, DwellerUpdate(visual_attributes=visual_attributes))

        prompt_tokens, completion_tokens, total_tokens = self._extract_usage(result, agent_name="visual attributes")

        llm_int_create = LLMInteractionCreate(
            parameters=dweller_obj.bio,
            response=str(visual_attributes),
            usage="generate_visual_attributes",
            user_id=user.id,
            prompt_tokens=prompt_tokens,
            completion_tokens=completion_tokens,
            total_tokens=total_tokens,
            provider=provider,
            model=model,
            prompt_id=prompt_id,
            instructions_hash=instructions_hash,
            instructions_snapshot=instructions,
        )
        await llm_interaction_crud.create(
            db_session,
            obj_in=llm_int_create,
        )
        await db_session.commit()

        return await dweller_crud.get_full_info(db_session, dweller_obj.id)

    async def generate_photo(
        self,
        user: User,
        db_session: AsyncSession,
        *,
        dweller_id: UUID | None = None,
        dweller_info: DwellerReadFull | None = None,
        force: bool = False,
    ) -> DwellerReadFull:
        """Generate a photo for a dweller."""
        dweller_obj = await _resolve_dweller(db_session, dweller_info, dweller_id)
        if dweller_obj.image_url and not is_default_dweller_image(dweller_obj.image_url) and not force:
            raise ContentNoChangeException(detail="Dweller already has a photo")

        if self.storage_service is None:
            raise AIStorageException(detail="Image upload service is not available. Cannot generate photo.")

        image_token_cost = settings.AI_IMAGE_TOKEN_COST
        quota_result = await quota_service.check_quota(user.id, db_session)
        if not quota_result.allowed or quota_result.remaining < image_token_cost:
            raise QuotaExceededException(
                detail=(
                    f"Monthly token quota exceeded. Used: {quota_result.used}/{quota_result.limit} tokens. "
                    f"Estimated image cost: {image_token_cost} tokens."
                )
            )

        prompt = (
            "Create a photo of a Fallout shelter game vault dweller."
            "Mood: post-apocalyptic, retro-futuristic, sci-fi"
            "Style: realistic, cartoon"
            "Color scheme: pastel, blue and yellow room color scheme"
            f"Dweller info: {dweller_obj.rarity} {dweller_obj.gender}"
            f"Dweller visual attributes: {dweller_obj.visual_attributes}"
        )
        try:
            image_bytes = _require_image_bytes(await self.ai_service.generate_image(prompt=prompt, return_bytes=True))
            image_url = await asyncio.to_thread(
                self.storage_service.upload_file,
                file_data=image_bytes,
                file_name=f"{dweller_obj.id}.png",
                bucket_name="dweller-images",
            )
            thumbnail_url = await asyncio.to_thread(
                self.storage_service.upload_thumbnail,
                file_data=image_bytes,
                file_name=f"{dweller_obj.id}_thumbnail.png",
                bucket_name="dweller-thumbnails",
            )
        except Exception as error:
            logger.exception("Portrait generation failed for dweller %s", dweller_obj.id)
            raise AIProviderException(detail="Portrait generation failed. Please try again.") from error

        await dweller_crud.update(
            db_session, dweller_obj.id, DwellerUpdate(image_url=image_url, thumbnail_url=thumbnail_url)
        )

        llm_int_create = LLMInteractionCreate(
            parameters=str(dweller_obj.visual_attributes),
            response=image_url,
            usage="generate_photo",
            user_id=user.id,
            provider="openai",
            model=settings.AI_IMAGE_MODEL,
            completion_tokens=image_token_cost,
            total_tokens=image_token_cost,
        )
        await llm_interaction_crud.create(
            db_session,
            obj_in=llm_int_create,
        )
        await db_session.commit()

        return dweller_obj

    @staticmethod
    def _cache_key(text: str, voice_type: str) -> str:
        """Return a deterministic cache filename from a sha256 of text + voice."""
        return narration_cache_key(text, voice_type)

    @staticmethod
    def _resolve_cast(dweller: DwellerReadFull) -> ResolvedVoice:
        """Resolve a dweller's archetype and active conditions into one cast voice."""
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

    async def _cast_speech(self, text: str, resolved: ResolvedVoice) -> bytes | None:
        """Synthesize the cast voice; None when unavailable so the legacy chain still runs."""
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
            logger.warning("OpenRouter cast TTS failed for dweller narration, falling back", exc_info=True)
            return None

    async def generate_audio(
        self,
        text: str,
        user: User,
        db_session: AsyncSession,
        *,
        dweller_id: UUID | None = None,
        dweller_info: DwellerReadFull | None = None,
        voice_type: str = "echo",
    ) -> DwellerReadFull:
        """Generates a voice line for a dweller, uploads it to storage, and updates dweller info.

        Cache-first: existing voice_line_url raises ContentNoChangeException; storage cache keyed by sha256(text+voice)
        reuses the URL. With VOICE_CAST_ENABLED the archetype cast is tried first (quota-exempt), then ElevenLabs
        (quota-exempt), then quota-checked OpenAI TTS on failure or when disabled.
        """
        dweller_obj = await _resolve_dweller(db_session, dweller_info, dweller_id)
        if dweller_obj.visual_attributes and dweller_obj.visual_attributes.get("voice_line_url"):
            raise ContentNoChangeException(detail="Dweller already has an audio line. Overwrite not implemented yet.")

        if self.storage_service is None or not self.storage_service.enabled:
            logger.warning("Storage service is disabled, cannot generate audio for dweller %s", dweller_obj.id)
            raise AIStorageException(detail="Audio upload service is not available. Cannot generate audio.")

        # Stage directions are prose, not speech: clean the synthesis input and its cache key, never the stored line.
        spoken_text = speech_text(text)
        if not spoken_text:
            logger.warning("Dweller audio line is only stage directions; nothing to synthesize")
            raise ValidationException(detail="Voice line has no speakable text after removing stage directions.")
        estimated_tokens = ceil(len(spoken_text) / 4)

        # ── cache lookup ──────────────────────────────────────────────────
        resolved = self._resolve_cast(dweller_obj) if settings.VOICE_CAST_ENABLED else None
        cache_key = (
            cast_cache_key(spoken_text, resolved) if resolved is not None else self._cache_key(spoken_text, voice_type)
        )
        audio_url: str | None = None
        provider, model = "cache", cache_key
        # Sync S3 head/URL calls — keep them off the event loop like upload_file.
        if await asyncio.to_thread(self.storage_service.file_exists, file_name=cache_key, bucket_name="dweller-audio"):
            # Cache hit — reconstruct the URL, skip generation and upload
            audio_url = await asyncio.to_thread(
                self.storage_service.public_url, file_name=cache_key, bucket_name="dweller-audio"
            )
            logger.info("Cache hit for audio: %s", cache_key)

        # ── provider dispatch ────────────────────────────────────────────
        if audio_url is None:
            audio_bytes: bytes | None = None
            provider = "openai"
            model = "tts-1"
            if resolved is not None:
                audio_bytes = await self._cast_speech(spoken_text, resolved)
                if audio_bytes is not None:
                    provider = "openrouter"
                    model = resolved.model
                else:
                    # The fallback below stores under the legacy key, so an existing legacy entry must win
                    # over paying a provider again — and over failing when every provider is unavailable.
                    legacy_key = self._cache_key(spoken_text, voice_type)
                    if await asyncio.to_thread(
                        self.storage_service.file_exists, file_name=legacy_key, bucket_name="dweller-audio"
                    ):
                        audio_url = await asyncio.to_thread(
                            self.storage_service.public_url, file_name=legacy_key, bucket_name="dweller-audio"
                        )
                        cache_key = legacy_key
                        provider, model = "cache", legacy_key
                        logger.info("Cache hit for legacy audio: %s", legacy_key)
            if audio_bytes is None and audio_url is None:
                elevenlabs_svc = get_elevenlabs_tts_service()

                if elevenlabs_svc.is_enabled:
                    provider = "elevenlabs"
                    model = "eleven_multilingual_v2"
                    try:
                        audio_bytes = await elevenlabs_svc.generate_speech(
                            text=spoken_text, voice_id=elevenlabs_voice_id(voice_type)
                        )
                    except ElevenLabsProviderException:
                        logger.warning(
                            "ElevenLabs TTS failed for dweller %s, falling back to OpenAI",
                            dweller_obj.id,
                            exc_info=True,
                        )
                        audio_bytes = None
                        # Reset provider/model for the OpenAI fallback
                        provider = "openai"
                        model = "tts-1"
                else:
                    audio_bytes = None

            if audio_bytes is None and audio_url is None:
                # OpenAI fallback — quota-checked
                quota_result = await quota_service.check_quota(user.id, db_session)
                if not quota_result.allowed or quota_result.remaining < estimated_tokens:
                    raise QuotaExceededException(
                        detail=f"Monthly token quota exceeded. Used: {quota_result.used}/{quota_result.limit} tokens. "
                        f"Estimated TTS cost: {estimated_tokens} tokens."
                    )

                try:
                    audio_bytes = await self.ai_service.generate_audio(
                        text=spoken_text, voice=voice_type, model="tts-1"
                    )
                    if not len(audio_bytes):
                        logger.warning("Empty audio bytes from OpenAI TTS")
                except (ValueError, RuntimeError) as e:
                    raise AIAudioException(detail=f"Failed to generate audio via OpenAI: {e}") from e

            # ── persist ──────────────────────────────────────────────────
            # Only upload when a provider actually produced bytes: a legacy cache hit already set audio_url.
            if audio_bytes is not None:
                # A legacy fallback stores mp3 bytes, so it keeps the legacy mp3 cache key.
                if provider != "openrouter":
                    cache_key = self._cache_key(spoken_text, voice_type)
                audio_url = await asyncio.to_thread(
                    self.storage_service.upload_file,
                    file_data=audio_bytes,
                    file_name=cache_key,
                    file_type="audio/wav" if provider == "openrouter" else "audio/mpeg",
                    bucket_name="dweller-audio",
                )

        # A line with cached or fresh audio must carry a URL; None here means no provider produced anything.
        if audio_url is None:
            raise AIAudioException(detail="No TTS provider produced audio for this line")

        # Cache-exempt paths bill nothing: check_quota() sums total_tokens across providers, so exempt paths must
        # record explicit zeros.
        billable_tokens = estimated_tokens if provider == "openai" else 0

        updated_visual_attributes = dweller_obj.visual_attributes or {}
        updated_visual_attributes["voice_line_text"] = text
        updated_visual_attributes["voice_line_url"] = audio_url

        await dweller_crud.update(
            db_session,
            dweller_obj.id,
            DwellerUpdate(visual_attributes=updated_visual_attributes),
        )

        await self._log_audio_result(
            db_session,
            user.id,
            spoken_text,
            voice_type,
            audio_url,
            provider=provider,
            model=model,
            estimated_tokens=billable_tokens,
        )
        await db_session.commit()

        return await dweller_crud.get_full_info(db_session, dweller_obj.id)

    async def _log_audio_result(
        self,
        db_session: AsyncSession,
        user_id: UUID,
        text: str,
        voice_type: str,
        audio_url: str,
        *,
        provider: str,
        model: str,
        estimated_tokens: int,
    ) -> None:
        """Record an LLM interaction log for audio generation."""
        llm_int_create = LLMInteractionCreate(
            parameters=f"text_input: {text}, voice_type: {voice_type}",
            response=audio_url,
            usage="generate_audio",
            user_id=user_id,
            prompt_tokens=None,
            completion_tokens=estimated_tokens,
            total_tokens=estimated_tokens,
            provider=provider,
            model=model,
        )
        await llm_interaction_crud.create(
            db_session,
            obj_in=llm_int_create,
        )

    async def generate_dweller_avatar(
        self,
        dweller_id: UUID,
        dweller_first_name: str,
        dweller_last_name: str,
        visual_attributes_input: DwellerVisualAttributes,
        db_session: AsyncSession,
        user: User,
    ) -> DwellerReadFull:
        """Save avatar choices, generate a photo, and optionally add a voice line."""
        # Validate the optional speech BEFORE any persistent change: a stage-direction-only line must not
        # leave a committed photo behind that a retry cannot regenerate.
        if visual_attributes_input.voice_line_text and not speech_text(visual_attributes_input.voice_line_text):
            raise ValidationException(detail="Voice line has no speakable text after removing stage directions.")
        update_data = DwellerUpdate(
            first_name=dweller_first_name,
            last_name=dweller_last_name,
            visual_attributes=visual_attributes_input,
        )
        # Player-supplied names are prompt material; this is the player-facing update path.
        updated_dweller = await dweller_service.update_player_dweller(
            db_session, dweller_id, update_data, user_id=user.id
        )

        dweller_obj = await self.generate_photo(db_session=db_session, dweller_id=updated_dweller.id, user=user)
        if visual_attributes_input.voice_line_text:
            return await self.generate_audio(
                db_session=db_session,
                dweller_info=dweller_obj,
                user=user,
                text=visual_attributes_input.voice_line_text,
            )
        return dweller_obj

    async def generate_milestone_line(
        self,
        db_session: AsyncSession,
        *,
        vault_id: UUID,
        dweller1: Dweller,
        dweller2: Dweller,
        kind: str,
        delta: int,
        room_name: str,
    ) -> str | None:
        """Voice one social milestone transition for a co-located pair.

        Gated behind ``SOCIAL_VOICE_LINES_ENABLED`` plus the kind allowlist. Provider
        failures are swallowed and return ``None`` — the catalog copy is the product of
        record; this line is the upgrade on top. Usage is staged; the caller commits.
        """
        if not voice_line_kind_allowed(kind):
            return None
        vault = await vault_crud.get(db_session, vault_id)
        if vault is None or vault.user_id is None:
            return None
        user_id = vault.user_id
        user = await user_crud.get(db_session, user_id)
        if user is None:
            return None
        # No row lock here: it would be held across the provider call. The lock is taken to record usage.
        quota_result = await quota_service.check_quota(user_id, db_session, lock=False)
        if not quota_result.allowed:
            logger.info("Milestone line skipped for vault %s: owner token quota exhausted", vault_id)
            return None
        dweller1_id, dweller2_id = dweller1.id, dweller2.id
        prompt = f"Voice this moment between {dweller1.first_name} and {dweller2.first_name}."
        deps = MilestoneLineDeps(
            dweller1_name=dweller1.first_name,
            dweller2_name=dweller2.first_name,
            dweller1_special=SPECIALModel.format_special_stats(dweller1),
            dweller2_special=SPECIALModel.format_special_stats(dweller2),
            kind=kind,
            direction="closer together" if delta >= 0 else "apart",
            room_name=room_name,
        )
        instructions, prompt_id, instructions_hash = await get_instructions(db_session, "milestone_line")
        provider, model = await get_provider_model_snapshot(db_session)
        # No pending writes: end the transaction so the connection is not idle in transaction during the call.
        await db_session.rollback()
        try:
            result = await milestone_line_agent.run(prompt, deps=deps, instructions=instructions)
        except AgentRunError:  # every provider failure: HTTP, connection/timeout, bad output, usage limits
            logger.exception(
                "Milestone line provider failed for pair %s↔%s; catalog fallback", dweller1_id, dweller2_id
            )
            return None
        line = (result.output or "").strip()
        if not line:
            return None
        # Serialize usage writes per owner; the caller's commit releases the lock.
        locked_user = await user_crud.get_for_update(db_session, user_id)
        if locked_user is None:
            return None
        await self._record_llm_interaction(
            db_session,
            user=locked_user,
            parameters=json.dumps({"kind": kind, "delta": delta, "room_name": room_name}),
            response=line,
            usage="generate_milestone_line",
            provider=provider,
            model=model,
            prompt_id=prompt_id,
            instructions_hash=instructions_hash,
            instructions=instructions,
            result=result,
            agent_name="milestone_line",
        )
        return line

    async def voice_vault_lines(self, db_session: AsyncSession, vault_id: UUID) -> int:
        """Voice a vault's fresh journal transitions from committed rows; commits once per voiced row.

        Candidates are each pair's newest row written within ``VOICE_LINE_WINDOW_SECONDS``,
        still unvoiced, of an allowed kind, whose pair has no voiced row of that kind within
        ``VOICE_LINE_REPEAT_SECONDS``. Reading the database rather than a hand-off queue means a
        rolled-back tick leaves nothing to voice and a deleted vault has no rows. The per-row
        commit releases the owner lock taken to record usage before the next provider call.
        Returns the number of rows voiced.
        """
        if not settings.SOCIAL_VOICE_LINES_ENABLED:
            return 0
        now = utcnow()
        repeat_cutoff = now - timedelta(seconds=VOICE_LINE_REPEAT_SECONDS)
        # Plain tuples: the provider call rolls back, which expires the ORM rows.
        rows = await social_event_crud.get_since(
            db_session, vault_id, now - timedelta(seconds=VOICE_LINE_WINDOW_SECONDS)
        )
        candidates = [
            (row.id, row.vault_id, row.dweller_1_id, row.dweller_2_id, row.kind, row.delta, row.room_id, row.voice_line)
            for row in rows
        ]
        seen: set[tuple[UUID, UUID]] = set()
        voiced = 0
        for event_id, event_vault_id, dweller_1_id, dweller_2_id, kind, delta, room_id, voice_line in candidates:
            pair = (dweller_1_id, dweller_2_id)
            if pair in seen:
                continue
            seen.add(pair)
            if voice_line or kind is None or not voice_line_kind_allowed(kind):
                continue
            if await social_event_crud.has_voiced_since(
                db_session,
                vault_id=event_vault_id,
                dweller_1_id=dweller_1_id,
                dweller_2_id=dweller_2_id,
                kind=kind,
                since=repeat_cutoff,
            ):
                continue
            line = await self._milestone_line_for(
                db_session,
                vault_id=event_vault_id,
                dweller_1_id=dweller_1_id,
                dweller_2_id=dweller_2_id,
                kind=kind,
                delta=delta,
                room_id=room_id,
            )
            if not line:
                continue
            event = await social_event_crud.get_fresh(db_session, event_id)
            if event is None or event.voice_line:
                continue
            event.voice_line = line
            db_session.add(event)
            await db_session.commit()
            voiced += 1
        return voiced

    async def _milestone_line_for(
        self,
        db_session: AsyncSession,
        *,
        vault_id: UUID,
        dweller_1_id: UUID,
        dweller_2_id: UUID,
        kind: str,
        delta: int,
        room_id: UUID | None,
    ) -> str | None:
        """Load the pair and room, then voice the transition; ``None`` when a dweller has vanished."""
        dweller1 = await dweller_crud.get(db_session, dweller_1_id)
        dweller2 = await dweller_crud.get(db_session, dweller_2_id)
        if dweller1 is None or dweller2 is None:
            return None
        room = await room_crud.get(db_session, room_id) if room_id else None
        return await self.generate_milestone_line(
            db_session,
            vault_id=vault_id,
            dweller1=dweller1,
            dweller2=dweller2,
            kind=kind,
            delta=delta,
            room_name=room.name if room else "",
        )

    def _has_substantial_visual_attributes(self, visual_attributes: dict | None) -> bool:
        """Check if visual_attributes has meaningful content beyond identity defaults."""
        if not visual_attributes:
            return False
        if not isinstance(visual_attributes, dict):
            return True
        non_identity_keys = [
            k
            for k, v in visual_attributes.items()
            if k not in ("race", "faction", "age", "state_of_being", "progression") and v
        ]
        return bool(non_identity_keys)

    async def dweller_generate_pipeline(
        self,
        db_session: AsyncSession,
        dweller_id: UUID,
        user: User,
        origin: str | None = None,
    ) -> DwellerReadFull:
        """Generate Dweller's bio, visual attributes, and photo."""
        dweller_obj = await dweller_crud.get_full_info(db_session, dweller_id)
        needs_photo = not dweller_obj.image_url or is_default_dweller_image(dweller_obj.image_url)
        if dweller_obj.bio and dweller_obj.visual_attributes and not needs_photo:
            raise ContentNoChangeException(detail="Dweller already has a bio, visual attributes, and photo")

        if not dweller_obj.bio:
            dweller_obj = await self.generate_backstory(
                db_session=db_session, dweller_info=dweller_obj, origin=origin, user=user
            )
        if not self._has_substantial_visual_attributes(dweller_obj.visual_attributes):
            dweller_obj = await self.generate_visual_attributes(
                db_session=db_session, dweller_info=dweller_obj, user=user
            )
        if needs_photo:
            dweller_obj = await self.generate_photo(db_session=db_session, dweller_info=dweller_obj, user=user)

        return dweller_obj


dweller_ai = DwellerAIService()
