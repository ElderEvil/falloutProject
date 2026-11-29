"""OpenRouter HeyGen TTS provider — mirrors ElevenLabsTtsService shape."""

import io
import logging
import wave

import httpx

from app.core.config import settings
from app.utils.exceptions import TTSProviderException

logger = logging.getLogger(__name__)

OPENROUTER_API_URL = "https://openrouter.ai/api/v1/audio/speech"
DEFAULT_MODEL = "heygen/heygen-voice-1-turbo:free"
DEFAULT_VOICE = "weston"


def _pcm_to_wav(pcm_data: bytes) -> bytes:
    """Wrap raw PCM (s16le, mono, 44100 Hz) into a WAV file using stdlib only."""
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)  # 16-bit
        wf.setframerate(44100)
        wf.writeframes(pcm_data)
    return buf.getvalue()


class OpenRouterTtsService:
    """Thin async wrapper around OpenRouter HeyGen text-to-speech REST API.

    Returns WAV bytes (wrapping the provider's PCM response) so callers
    don't need to handle PCM directly.
    """

    @property
    def is_enabled(self) -> bool:
        """True when an OpenRouter API key is configured."""
        return bool(settings.OPENROUTER_API_KEY.strip())

    async def generate_speech(
        self,
        text: str,
        *,
        voice: str | None = None,
        instructions: str | None = None,
        speed: float | None = None,
        model: str | None = None,
        response_format: str = "pcm",
    ) -> bytes:
        """Generate speech audio via OpenRouter, wrapping PCM into WAV by default."""
        if not self.is_enabled:
            raise TTSProviderException(detail="OpenRouter TTS is not configured")

        headers = {
            "Authorization": f"Bearer {settings.OPENROUTER_API_KEY.strip()}",
            "Content-Type": "application/json",
        }
        payload: dict[str, object] = {
            "model": model or DEFAULT_MODEL,
            "input": text,
            "voice": voice or DEFAULT_VOICE,
            "response_format": response_format,
        }
        if instructions is not None:
            payload["instructions"] = instructions
        if speed is not None:
            payload["speed"] = speed

        try:
            async with httpx.AsyncClient(timeout=30.0) as client:
                response = await client.post(
                    OPENROUTER_API_URL,
                    headers=headers,
                    json=payload,
                )
        except httpx.RequestError as e:
            logger.warning("OpenRouter TTS transport error: %s", e)
            raise TTSProviderException(detail=f"OpenRouter unreachable: {e}") from e

        if response.status_code != 200:
            logger.warning("OpenRouter TTS returned status %d: %s", response.status_code, response.text[:200])
            raise TTSProviderException(
                detail={401: "OpenRouter API key is invalid", 429: "OpenRouter rate limit exceeded"}.get(
                    response.status_code, f"OpenRouter error: HTTP {response.status_code}"
                )
            )

        # Wrap PCM → WAV; a provider-side WAV is already a container.
        if response_format != "pcm":
            return response.content
        return _pcm_to_wav(response.content)


# Module-level singleton for direct injection
def get_openrouter_tts_service() -> OpenRouterTtsService:
    """Return the shared OpenRouterTtsService instance."""
    return _OPENROUTER_TTS_INSTANCE


_OPENROUTER_TTS_INSTANCE = OpenRouterTtsService()
