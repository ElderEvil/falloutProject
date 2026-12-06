import io
import logging
from urllib.parse import urlparse

import httpx
from PIL import Image

logger = logging.getLogger(__name__)


async def image_url_to_bytes(url: str) -> bytes | None:
    """Fetch an image from a URL and return its bytes."""
    async with httpx.AsyncClient() as client:
        try:
            response = await client.get(url, timeout=10.0)
            response.raise_for_status()
        except httpx.RequestError as e:
            logger.warning(
                "Error fetching image from host",
                extra={"host": urlparse(url).hostname, "error_type": type(e).__name__},
            )
            return None
        else:
            return response.content


def generate_thumbnail(image_bytes: bytes, max_size: tuple[int, int] = (256, 256)) -> bytes:
    """Generate a thumbnail from an image."""
    image = Image.open(io.BytesIO(image_bytes))
    image.thumbnail(max_size)
    thumbnail_bytes = io.BytesIO()
    image.save(thumbnail_bytes, format="JPEG")
    return thumbnail_bytes.getvalue()


# Extension and content type per container signature. The header alone is attacker-controlled.
_SIGNATURES: tuple[tuple[bytes, str, str], ...] = (
    (b"\xff\xd8\xff", "jpg", "image/jpeg"),
    (b"\x89PNG\r\n\x1a\n", "png", "image/png"),
    (b"GIF8", "gif", "image/gif"),
)


def detect_image_format(data: bytes) -> tuple[str, str] | None:
    """Return ``(extension, content_type)`` from magic bytes, or None when unrecognised."""
    for signature, extension, content_type in _SIGNATURES:
        if data.startswith(signature):
            return extension, content_type
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp", "image/webp"
    return None
