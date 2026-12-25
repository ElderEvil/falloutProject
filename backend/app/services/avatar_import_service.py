"""Import a remote avatar image into RustFS so the profile only ever points at our own CDN."""

import asyncio
import ipaddress
import logging
import socket
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from typing import Protocol
from urllib.parse import urljoin, urlparse
from uuid import UUID, uuid4

import httpx
from sqlmodel.ext.asyncio.session import AsyncSession

from app.core.config import is_our_avatar_host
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
# Absolute ceiling for one import. httpx.Timeout bounds a single read, so a host dribbling
# one byte every few seconds would otherwise stream for as long as it likes.
FETCH_DEADLINE = 30.0

# Servers that serve images without knowing the type (S3 presigned URLs, several CDNs) send
# this; the magic-byte sniff below is the authority, so a declared octet-stream is allowed.
UNDECLARED_CONTENT_TYPES = frozenset({"application/octet-stream"})
_CONTENT_TYPE_ALIASES = {"image/jpg": "image/jpeg"}


class _AvatarStorage(Protocol):
    """The slice of the storage adapter this module uses; tests pass a fake with the same shape."""

    def delete_file(self, *, file_name: str, bucket_name: str | None = None) -> bool: ...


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


async def _resolve_import_url(url: str) -> tuple[httpx.URL, list[str]]:
    """Reject anything but https to a publicly routable host. Runs on every redirect hop."""
    try:
        parsed = httpx.URL(url)
        hostname = parsed.raw_host.decode("ascii")
        # urllib also rejects unmatched IPv6 brackets and out-of-range ports.
        port = urlparse(url).port or 443
    except (ValueError, httpx.InvalidURL) as error:
        # ``https://[bad`` and a non-numeric port both raise here, outside any handler.
        raise AvatarImportRejectedException(detail="Avatar URL is malformed.") from error
    if parsed.scheme != "https":
        raise AvatarImportRejectedException(detail="Avatar URL must use https.")
    if parsed.userinfo:
        raise AvatarImportRejectedException(detail="Avatar URL must not contain credentials.")
    if not hostname:
        raise AvatarImportRejectedException(detail="Avatar URL has no host.")
    try:
        addresses = await asyncio.to_thread(_resolve_host, hostname, port)
    except OSError as error:
        raise AvatarImportUpstreamException(detail=f"Avatar host {hostname} could not be resolved.") from error
    if not addresses:
        raise AvatarImportUpstreamException(detail=f"Avatar host {hostname} could not be resolved.")
    if any(_is_blocked_address(address) for address in addresses):
        logger.warning("Blocked avatar import for %s: resolves to a private or reserved address", hostname)
        raise AvatarImportRejectedException(detail="Avatar URL resolves to a private or reserved address.")
    return parsed, addresses


def _normalise_content_type(value: str) -> str:
    """Drop media-type parameters and the legacy ``image/jpg`` spelling."""
    base = value.split(";", 1)[0].strip().lower()
    return _CONTENT_TYPE_ALIASES.get(base, base)


async def _read_capped(response: httpx.Response) -> bytes:
    buffer = bytearray()
    async for chunk in response.aiter_bytes():
        if len(buffer) + len(chunk) > MAX_AVATAR_BYTES:
            raise AvatarImportRejectedException(detail="Avatar image exceeds 5 MiB.")
        buffer.extend(chunk)
    return bytes(buffer)


@asynccontextmanager
async def _open_stream(
    client: httpx.AsyncClient, url: httpx.URL, addresses: list[str]
) -> AsyncGenerator[httpx.Response]:
    """Dial the checked addresses directly, moving to the next only when one cannot connect.

    Keeps the original identity for virtual hosting and certificate verification, including across
    relative redirects.
    """
    for index, address in enumerate(addresses):
        request = client.build_request(
            "GET",
            url.copy_with(host=address),
            headers={"Accept": "image/*", "Host": url.netloc.decode("ascii")},
            extensions={"sni_hostname": url.raw_host.decode("ascii")},
        )
        try:
            response = await client.send(request, stream=True, follow_redirects=False)
        except httpx.ConnectError, httpx.ConnectTimeout:
            if index == len(addresses) - 1:
                raise
            continue
        try:
            yield response
        finally:
            await response.aclose()
        return


async def _fetch_avatar(url: str, client: httpx.AsyncClient) -> tuple[bytes, str, str]:
    """Stream the image, following at most MAX_REDIRECTS hops with a fresh host check each time."""
    current = url
    for _ in range(MAX_REDIRECTS + 1):
        original, addresses = await _resolve_import_url(current)
        try:
            async with _open_stream(client, original, addresses) as response:
                if 300 <= response.status_code < 400:
                    location = response.headers.get("location")
                    if not location:
                        raise AvatarImportRejectedException(detail="Avatar host redirected without a Location header.")
                    try:
                        current = urljoin(current, location)
                    except ValueError as error:
                        # A Location such as ``https://[bad`` makes urljoin raise; reject it, never 500.
                        raise AvatarImportRejectedException(
                            detail="Avatar host redirected to a malformed URL."
                        ) from error
                    continue
                if response.status_code >= 400:
                    raise AvatarImportUpstreamException(detail=f"Avatar host returned HTTP {response.status_code}.")
                declared = _normalise_content_type(response.headers.get("content-type", ""))
                if declared not in UNDECLARED_CONTENT_TYPES and not declared.startswith("image/"):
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
        if declared not in UNDECLARED_CONTENT_TYPES and declared != sniffed_content_type:
            raise AvatarImportRejectedException(
                detail=f"Avatar host declared {declared} but the payload is {sniffed_content_type}."
            )
        return body, extension, sniffed_content_type

    raise AvatarImportRejectedException(detail=f"Avatar URL exceeded {MAX_REDIRECTS} redirects.")


async def fetch_avatar_payload(
    url: str,
    *,
    client: httpx.AsyncClient | None = None,
) -> tuple[bytes, str, str]:
    """Download and sniff an avatar, touching no database.

    The whole fetch — host checks, redirects and the body stream — runs under one absolute
    deadline, because a per-read timeout never ends a slow-dribbling response.
    """
    owns_client = client is None
    # Hosts sharing an IP must never reuse each other's TLS connection.
    http_client = client or httpx.AsyncClient(
        trust_env=False, limits=httpx.Limits(max_keepalive_connections=0), timeout=httpx.Timeout(REQUEST_TIMEOUT)
    )
    try:
        async with asyncio.timeout(FETCH_DEADLINE):
            return await _fetch_avatar(url, http_client)
    except TimeoutError as error:
        raise AvatarImportUpstreamException(detail="Avatar download timed out.") from error
    finally:
        if owns_client:
            await http_client.aclose()


def _avatar_key(avatar_url: str | None, user_id: UUID) -> str | None:
    """Object key of a previous avatar this user owns, or None when it is not ours to delete.

    Host membership does not prove ownership: user A can store user B's public avatar URL through
    ``update_profile``, and deleting its key would empty B's avatar.
    """
    if not avatar_url:
        return None
    try:
        parsed = urlparse(avatar_url)
        host = parsed.hostname or ""
    except ValueError:
        # A legacy value such as ``https://[bad`` must not fail an import that already committed.
        return None
    if not is_our_avatar_host(host):
        return None
    prefix = f"/{AVATAR_BUCKET}/"
    if not parsed.path.startswith(prefix):
        return None
    key = parsed.path.removeprefix(prefix)
    # Current scheme is ``{user_id}/{uuid}.{ext}``; the legacy one is ``{user_id}.{ext}``.
    if not key.startswith((f"{user_id}/", f"{user_id}.")):
        return None
    return key


async def _delete_avatar_object(storage: _AvatarStorage, file_name: str) -> None:
    """Best-effort cleanup: an orphaned object costs storage, a failed delete must not cost the request."""
    try:
        await asyncio.to_thread(storage.delete_file, file_name=file_name, bucket_name=AVATAR_BUCKET)
    except Exception:
        logger.warning("Could not delete avatar object %s from %s", file_name, AVATAR_BUCKET, exc_info=True)


async def import_avatar(
    db_session: AsyncSession,
    user_id: UUID,
    url: str,
    *,
    client: httpx.AsyncClient | None = None,
) -> UserProfile:
    """Copy an external image into the user-avatars bucket and point the profile at it.

    The download completes before the session is used: a slow or hostile host must not hold a
    database connection or an open transaction.
    """
    body, extension, content_type = await fetch_avatar_payload(url, client=client)

    storage = get_storage_client()
    if storage is None:
        raise AIStorageException(detail="Avatar storage is not available.")

    # Unique key per import: a fixed ``{user_id}.{ext}`` overwrote the live object before the
    # commit that advertises it, so a failed commit replaced the avatar with the new bytes.
    file_name = f"{user_id}/{uuid4().hex}.{extension}"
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
    previous_url = profile.avatar_url
    try:
        updated = await profile_crud.update(db_session, id=profile.id, obj_in={"avatar_url": avatar_url}, commit=False)
        await db_session.commit()
    except Exception:
        await db_session.rollback()
        await _delete_avatar_object(storage, file_name)
        raise

    previous_key = _avatar_key(previous_url, user_id)
    if previous_key is not None:
        # A parallel profile save can restore the previous URL after this commit; deleting its object
        # would leave that save pointing at nothing. The fresh read narrows the window to this check.
        stored = await profile_crud.get_by_user_id(db_session, user_id, fresh=True)
        if stored is not None and stored.avatar_url == avatar_url:
            await _delete_avatar_object(storage, previous_key)
    return updated
