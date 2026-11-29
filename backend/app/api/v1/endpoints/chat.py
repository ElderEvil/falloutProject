"""Chat endpoints."""

from typing import Annotated
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, File, HTTPException, Query, UploadFile
from fastapi.responses import Response

from app.api.deps import CurrentActiveUser, DBSession, OffsetPaginationParams
from app.core.config import settings
from app.models.chat_message import ChatMessage as ChatMessageRow
from app.models.chat_message import ChatMessageRead
from app.schemas.chat import ChatMessage, DwellerChatResponse, DwellerVoiceChatResponse
from app.services.chat_service import chat_service
from app.services.conversation_service import conversation_service

router = APIRouter(prefix="/chat", tags=["Chat"])


@router.post("/{dweller_id}", response_model=DwellerChatResponse)
async def chat_with_dweller(
    dweller_id: UUID,
    user: CurrentActiveUser,
    message: ChatMessage,
    db_session: DBSession,
    debug: Annotated[
        bool, Query(description="Include dev diagnostics (tokens, guardrail/Jev) in the response")
    ] = False,
) -> DwellerChatResponse:
    """Send a text message and publish the resulting chat notifications."""
    response = await chat_service.process_text_message(
        db_session=db_session,
        user=user,
        dweller_id=dweller_id,
        message_text=message.message,
        debug=debug and user.is_superuser,
    )
    await chat_service.send_chat_notification(
        user_id=user.id,
        dweller_id=dweller_id,
        dweller_message_id=response.dweller_message_id,
        happiness_impact=response.happiness_impact,
        action_suggestion=response.action_suggestion,
    )
    return response


@router.get("/history/{dweller_id}", response_model=list[ChatMessageRead])
async def get_chat_history(
    dweller_id: UUID,
    user: CurrentActiveUser,
    db_session: DBSession,
    pagination: OffsetPaginationParams,
) -> list[ChatMessageRow]:
    """Get the user's conversation with an accessible dweller."""
    return await chat_service.get_history(db_session, user, dweller_id, pagination.limit, pagination.skip)


@router.post(
    "/{dweller_id}/voice",
    response_model=DwellerVoiceChatResponse,
    responses={400: {"description": "Empty audio file"}, 413: {"description": "Audio file too large"}},
)
async def voice_chat_with_dweller(
    dweller_id: UUID,
    user: CurrentActiveUser,
    db_session: DBSession,
    audio_file: Annotated[UploadFile, File()],
    *,
    return_audio: bool = True,
) -> Response | DwellerVoiceChatResponse:
    """Transcribe audio, generate a reply, and return MP3 bytes or conversation metadata.

    Binary responses percent-encode UTF-8 text in X-Transcription and X-Response-Text;
    clients must decode these headers with decodeURIComponent. JSON fields remain plain text.
    """
    if audio_file.size is not None and audio_file.size > settings.MAX_REQUEST_BODY_BYTES:
        raise HTTPException(
            status_code=413,
            detail=f"Audio upload exceeds the {settings.MAX_REQUEST_BODY_BYTES}-byte limit.",
        )

    result = await conversation_service.process_audio_message(
        db_session=db_session,
        user=user,
        dweller_id=dweller_id,
        audio_bytes=await audio_file.read(),
        audio_filename=audio_file.filename or "audio.webm",
    )
    if return_audio:
        # Cast voices synthesize WAV, the legacy chain MP3: the label must match the bytes.
        content_type = result.dweller_audio_content_type
        extension = "wav" if content_type.endswith("wav") else "mp3"
        return Response(
            content=result.dweller_audio_bytes,
            media_type=content_type,
            headers={
                "Content-Disposition": f'inline; filename="dweller_response.{extension}"',
                "X-Transcription": quote(result.transcription, safe=""),
                "X-Response-Text": quote(result.dweller_response, safe=""),
                "X-Message-Id": str(result.dweller_message_id),
            },
        )
    return result
