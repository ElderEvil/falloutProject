"""Import a remote avatar image into RustFS so the profile only ever points at our own CDN."""

import asyncio
import ipaddress
import logging
import socket
from urllib.parse import urljoin, urlparse
from uuid import UUID

import httpx
from sqlmodel.ext.asyncio.session import AsyncSession

from app.crud.user_profile import profile_crud
from app.models.user_profile import UserProfile
from app.services.storage import get_storage_client
from app.utils.exceptions import (
    AIStorageException,
    AvatarImportRejectedException,
    AvatarImportUpstreamException,
    ensure_found,
)
from app.utils.image_processing import detect_image_format

logger = logging.getLogger(__name__)

AVATAR_BUCKET = "user-avatars"
MAX_AVATAR_BYTES = 5 * 1024 * 1024
MAX_REDIRECTS = 3
REQUEST_TIMEOUT = 10.0


def _resolve_host(host: str, port: int) -> list[str]:
    """Resolve a host to every address it answers with; tests monkeypatch this, never the network."""
    infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    return sorted({str(info[4][0]) for info in infos})


def _is_blocked_address(address: str) -> bool:
    """True for private, loopback, link-local, reserved and IPv6-mapped equivalents."""
    ip = ipaddress.ip_address(address.split("%", 1)[0])
    candidates = [ip]
    mapped = getattr(ip, "ipv4_mapped", None)
    if mapped is not None:
        candidates.append(mapped)
    return any(
        candidate.is_private
        or candidate.is_loopback
        or candidate.is_link_local
        or candidate.is_reserved
        or candidate.is_multicast
        or candidate.is_unspecified
        for candidate in candidates
    )


async def _assert_importable_url(url: str) -> None:
    """Reject anything but https to a publicly routable host. Runs on every redirect hop."""
    parsed = urlparse(url)
    if parsed.scheme != "https":
        raise AvatarImportRejectedException(detail="Avatar URL must use https.")
    host = parsed.hostname
    if not host:
        raise AvatarImportRejectedException(detail="Avatar URL has no host.")
    try:
        port = parsed.port or 443
    except ValueError as error:
        raise AvatarImportRejectedException(detail="Avatar URL has an invalid port.") from error
    try:
        addresses = await asyncio.to_thread(_resolve_host, host, port)
    except OSError as error:
        raise AvatarImportUpstreamException(detail=f"Avatar host {host} could not be resolved.") from error
    if not addresses:
        raise AvatarImportUpstreamException(detail=f"Avatar host {host} could not be resolved.")
    if any(_is_blocked_address(address) for address in addresses):
        logger.warning("Blocked avatar import for %s: resolves to a private or reserved address", host)
        raise AvatarImportRejectedException(detail="Avatar URL resolves to a private or reserved address.")


async def _read_capped(response: httpx.Response) -> bytes:
    buffer = bytearray()
    async for chunk in response.aiter_bytes():
        if len(buffer) + len(chunk) > MAX_AVATAR_BYTES:
            raise AvatarImportRejectedException(detail="Avatar image exceeds 5 MiB.")
        buffer.extend(chunk)
    return bytes(buffer)


async def _fetch_avatar(url: str, client: httpx.AsyncClient) -> tuple[bytes, str, str]:
    """Stream the image, following at most MAX_REDIRECTS hops with a fresh host check each time."""
    current = url
    for _ in range(MAX_REDIRECTS + 1):
        await _assert_importable_url(current)
        try:
            async with client.stream("GET", current, headers={"Accept": "image/*"}) as response:
                if 300 <= response.status_code < 400:
                    location = response.headers.get("location")
                    if not location:
                        raise AvatarImportRejectedException(detail="Avatar host redirected without a Location header.")
                    current = urljoin(current, location)
                    continue
                if response.status_code >= 400:
                    raise AvatarImportUpstreamException(detail=f"Avatar host returned HTTP {response.status_code}.")
                content_type = response.headers.get("content-type", "").split(";", 1)[0].strip().lower()
                if not content_type.startswith("image/"):
                    raise AvatarImportRejectedException(detail="Avatar URL must serve an image content type.")
                body = await _read_capped(response)
        except httpx.TimeoutException as error:
            raise AvatarImportUpstreamException(detail="Avatar host timed out.") from error
        except httpx.RequestError as error:
            raise AvatarImportUpstreamException(detail="Avatar host could not be reached.") from error

        if not body:
            raise AvatarImportRejectedException(detail="Avatar payload is empty.")
        sniffed = detect_image_format(body)
        if sniffed is None:
            raise AvatarImportRejectedException(detail="Avatar payload is not a JPEG, PNG, WebP or GIF image.")
        extension, sniffed_content_type = sniffed
        return body, extension, sniffed_content_type

    raise AvatarImportRejectedException(detail=f"Avatar URL exceeded {MAX_REDIRECTS} redirects.")


async def import_avatar(
    db_session: AsyncSession,
    user_id: UUID,
    url: str,
    *,
    client: httpx.AsyncClient | None = None,
) -> UserProfile:
    """Copy an external image into the user-avatars bucket and point the profile at it."""
    owns_client = client is None
    http_client = client or httpx.AsyncClient(follow_redirects=False, timeout=httpx.Timeout(REQUEST_TIMEOUT))
    try:
        body, extension, content_type = await _fetch_avatar(url, http_client)
    finally:
        if owns_client:
            await http_client.aclose()

    storage = get_storage_client()
    if storage is None:
        raise AIStorageException(detail="Avatar storage is not available.")

    file_name = f"{user_id}.{extension}"
    uploaded_url = await asyncio.to_thread(
        storage.upload_file,
        file_data=body,
        file_name=file_name,
        file_type=content_type,
        bucket_name=AVATAR_BUCKET,
    )
    avatar_url = uploaded_url or await asyncio.to_thread(
        storage.public_url, file_name=file_name, bucket_name=AVATAR_BUCKET
    )
    if not avatar_url:
        raise AIStorageException(detail="Avatar storage did not return a public URL.")

    profile = await profile_crud.get_by_user_id(db_session, user_id)
    profile = ensure_found(profile, UserProfile, identifier=user_id, identifier_type="user_id")
    updated = await profile_crud.update(db_session, id=profile.id, obj_in={"avatar_url": avatar_url}, commit=False)
    await db_session.commit()
    return updated
