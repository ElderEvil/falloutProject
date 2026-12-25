"""Avatar import: block internal hosts, cap the payload, and store what was actually an image."""

import asyncio
import base64
from collections.abc import AsyncGenerator
from uuid import uuid4

import httpx
import pytest
from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.core.config import settings
from app.crud.user_profile import profile_crud
from app.schemas.user import UserCreate
from app.services import avatar_import_service
from app.services.avatar_import_service import MAX_AVATAR_BYTES, import_avatar
from app.tests.test_services._transaction_helpers import fail_sql
from app.tests.utils.utils import random_lower_string
from app.utils.exceptions import AvatarImportRejectedException, AvatarImportUpstreamException

# Real 1x1 transparent PNG.
PNG_BYTES = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg=="
)
# Only the magic bytes matter to the sniffer, which is all this test needs a JPEG to have.
JPEG_BYTES = b"\xff\xd8\xff\xe0" + b"\x00" * 16
PUBLIC_IP = "93.184.216.34"
AVATAR_HOST = "cdn.example.com"
# A *.evillab.tech host is allowed whatever the local .env says about public storage.
STORAGE_BASE = "https://cdn.evillab.tech"


def _updates_profile(statement: str) -> bool:
    return statement.lower().startswith("update userprofile")


class _FakeStorage:
    """Stands in for RustFSAdapter; records uploads, objects and deletes by key."""

    def __init__(self, base_url: str = STORAGE_BASE) -> None:
        self.base_url = base_url.rstrip("/")
        self.objects: dict[str, bytes] = {}
        self.uploads: list[dict] = []
        self.deleted: list[str] = []
        # Objects present at the moment of each upload: proves an import never overwrites a live one.
        self.snapshots: list[dict[str, bytes]] = []

    def upload_file(
        self, *, file_data: bytes, file_name: str, file_type: str = "image/png", bucket_name: str | None = None
    ) -> str:
        self.uploads.append(
            {"file_data": file_data, "file_name": file_name, "file_type": file_type, "bucket_name": bucket_name}
        )
        self.snapshots.append(dict(self.objects))
        self.objects[file_name] = file_data
        return self.public_url(file_name=file_name, bucket_name=bucket_name)

    def public_url(self, *, file_name: str, bucket_name: str | None = None) -> str:
        return f"{self.base_url}/{bucket_name}/{file_name}"

    def delete_file(self, *, file_name: str, bucket_name: str | None = None) -> bool:
        self.deleted.append(file_name)
        return self.objects.pop(file_name, None) is not None


@pytest.fixture
def public_resolver(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(avatar_import_service, "_resolve_host", lambda host, port: [PUBLIC_IP])


@pytest.fixture
async def user_with_profile(async_session: AsyncSession):
    suffix = random_lower_string()
    user = await crud.user.create(
        async_session,
        obj_in=UserCreate(username=suffix, email=f"{suffix}@example.com", password="Secret123!"),
    )
    await profile_crud.create_for_user(async_session, user.id)
    await async_session.commit()
    return user


def _client(handler) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.MockTransport(handler), follow_redirects=False)


def _image_response(body: bytes = PNG_BYTES, content_type: str = "image/png") -> httpx.Response:
    return httpx.Response(200, content=body, headers={"content-type": content_type})


async def test_import_rejects_non_https_scheme(async_session, user_with_profile, public_resolver):
    with pytest.raises(AvatarImportRejectedException) as error:
        await import_avatar(async_session, user_with_profile.id, "http://cdn.example.com/a.png")

    assert error.value.status_code == 422


async def test_import_rejects_a_malformed_url(async_session, user_with_profile):
    """urlparse raises ValueError for ``https://[bad``; unmapped that is a 500, not a rejection."""
    with pytest.raises(AvatarImportRejectedException) as error:
        await import_avatar(async_session, user_with_profile.id, "https://[bad")

    assert error.value.status_code == 422


@pytest.mark.parametrize("address", ["127.0.0.1", "169.254.169.254", "::ffff:127.0.0.1"])
async def test_import_rejects_non_public_resolution(
    async_session, user_with_profile, monkeypatch: pytest.MonkeyPatch, address: str
):
    monkeypatch.setattr(avatar_import_service, "_resolve_host", lambda host, port: [address])

    with pytest.raises(AvatarImportRejectedException):
        await import_avatar(async_session, user_with_profile.id, "https://cdn.example.com/a.png")


async def test_import_rejects_redirect_onto_link_local(
    async_session, user_with_profile, monkeypatch: pytest.MonkeyPatch
):
    def resolver(host: str, port: int) -> list[str]:
        return [PUBLIC_IP] if host == AVATAR_HOST else ["169.254.169.254"]

    def handler(request: httpx.Request) -> httpx.Response:
        if request.headers["host"] == AVATAR_HOST:
            return httpx.Response(302, headers={"location": "https://169.254.169.254/latest/meta-data/"})
        return _image_response()

    monkeypatch.setattr(avatar_import_service, "_resolve_host", resolver)
    async with _client(handler) as client:
        with pytest.raises(AvatarImportRejectedException):
            await import_avatar(async_session, user_with_profile.id, "https://cdn.example.com/a.png", client=client)


async def test_import_rejects_redirect_to_a_malformed_location(
    async_session, user_with_profile, public_resolver
) -> None:
    """A Location of ``https://[bad`` makes urljoin raise; it must be a rejection, not a 500."""

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(302, headers={"location": "https://[bad"})

    async with _client(handler) as client:
        with pytest.raises(AvatarImportRejectedException):
            await import_avatar(async_session, user_with_profile.id, "https://cdn.example.com/a.png", client=client)


async def test_import_rejects_redirect_loop(async_session, user_with_profile, public_resolver):
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(302, headers={"location": "https://cdn.example.com/a.png"})

    async with _client(handler) as client:
        with pytest.raises(AvatarImportRejectedException):
            await import_avatar(async_session, user_with_profile.id, "https://cdn.example.com/a.png", client=client)


async def test_import_rejects_oversize_stream(async_session, user_with_profile, public_resolver):
    oversized = PNG_BYTES + b"\x00" * MAX_AVATAR_BYTES

    async with _client(lambda request: _image_response(oversized)) as client:
        with pytest.raises(AvatarImportRejectedException):
            await import_avatar(async_session, user_with_profile.id, "https://cdn.example.com/a.png", client=client)


async def test_import_rejects_body_that_is_not_the_declared_image(async_session, user_with_profile, public_resolver):
    async with _client(lambda request: _image_response(b"<html>not a png</html>", "image/png")) as client:
        with pytest.raises(AvatarImportRejectedException):
            await import_avatar(async_session, user_with_profile.id, "https://cdn.example.com/a.png", client=client)


async def test_import_rejects_a_declared_type_that_contradicts_the_bytes(
    async_session, user_with_profile, public_resolver
):
    """A PNG announced as image/jpeg must not be stored under the JPEG content type."""
    async with _client(lambda request: _image_response(PNG_BYTES, "image/jpeg")) as client:
        with pytest.raises(AvatarImportRejectedException) as error:
            await import_avatar(async_session, user_with_profile.id, "https://cdn.example.com/a.png", client=client)

    assert "declared" in error.value.detail


async def test_import_accepts_an_octet_stream_declaration(
    async_session, user_with_profile, public_resolver, monkeypatch: pytest.MonkeyPatch
):
    """S3 presigned URLs and several CDNs serve images as application/octet-stream."""
    storage = _FakeStorage()
    monkeypatch.setattr(avatar_import_service, "get_storage_client", lambda: storage)

    async with _client(lambda request: _image_response(PNG_BYTES, "application/octet-stream")) as client:
        await import_avatar(async_session, user_with_profile.id, "https://cdn.example.com/a.png", client=client)

    assert storage.uploads[0]["file_type"] == "image/png"


async def test_import_normalises_content_type_parameters_and_the_jpg_alias(
    async_session, user_with_profile, public_resolver, monkeypatch: pytest.MonkeyPatch
):
    storage = _FakeStorage()
    monkeypatch.setattr(avatar_import_service, "get_storage_client", lambda: storage)

    async with _client(lambda request: _image_response(JPEG_BYTES, 'image/jpg; charset="binary"')) as client:
        await import_avatar(async_session, user_with_profile.id, "https://cdn.example.com/a.png", client=client)

    assert storage.uploads[0]["file_type"] == "image/jpeg"


async def test_import_maps_timeout_to_bad_gateway(async_session, user_with_profile, public_resolver):
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectTimeout("timed out", request=request)

    async with _client(handler) as client:
        with pytest.raises(AvatarImportUpstreamException) as error:
            await import_avatar(async_session, user_with_profile.id, "https://cdn.example.com/a.png", client=client)

    assert error.value.status_code == 502


async def test_slow_dribbling_host_hits_the_absolute_deadline(
    async_session, user_with_profile, public_resolver, monkeypatch: pytest.MonkeyPatch
):
    """One byte every 20 ms never trips a per-read timeout; the absolute deadline must."""
    monkeypatch.setattr(avatar_import_service, "FETCH_DEADLINE", 0.05)

    async def dribble() -> AsyncGenerator[bytes]:
        for _ in range(500):
            await asyncio.sleep(0.02)
            yield b"\x00"

    response = httpx.Response(200, content=dribble(), headers={"content-type": "image/png"})
    async with _client(lambda request: response) as client:
        with pytest.raises(AvatarImportUpstreamException) as error:
            await import_avatar(async_session, user_with_profile.id, "https://cdn.example.com/a.png", client=client)

    assert error.value.status_code == 502


async def test_import_stores_image_and_commits_avatar_url(
    async_session, user_with_profile, public_resolver, monkeypatch: pytest.MonkeyPatch
):
    storage = _FakeStorage()
    monkeypatch.setattr(avatar_import_service, "get_storage_client", lambda: storage)

    async with _client(lambda request: _image_response()) as client:
        profile = await import_avatar(
            async_session, user_with_profile.id, "https://cdn.example.com/a.png", client=client
        )

    (upload,) = storage.uploads
    assert upload["file_data"] == PNG_BYTES
    assert upload["file_type"] == "image/png"
    assert upload["bucket_name"] == "user-avatars"
    # Unique key per import: a fixed {user_id}.png let a retry land on the live object.
    assert upload["file_name"].startswith(f"{user_with_profile.id}/")
    assert upload["file_name"].endswith(".png")
    assert profile.avatar_url == f"{STORAGE_BASE}/user-avatars/{upload['file_name']}"
    reloaded = await profile_crud.get_by_user_id(async_session, user_with_profile.id)
    assert reloaded is not None
    assert reloaded.avatar_url == profile.avatar_url


async def test_second_import_never_overwrites_the_live_object(
    async_session, user_with_profile, public_resolver, monkeypatch: pytest.MonkeyPatch
):
    storage = _FakeStorage()
    monkeypatch.setattr(avatar_import_service, "get_storage_client", lambda: storage)

    async with _client(lambda request: _image_response()) as client:
        first = await import_avatar(async_session, user_with_profile.id, "https://cdn.example.com/a.png", client=client)
    assert first.avatar_url is not None
    first_key = first.avatar_url.removeprefix(f"{STORAGE_BASE}/user-avatars/")

    async with _client(lambda request: _image_response(JPEG_BYTES, "image/jpeg")) as client:
        second = await import_avatar(
            async_session, user_with_profile.id, "https://cdn.example.com/b.jpg", client=client
        )
    assert second.avatar_url is not None
    second_key = second.avatar_url.removeprefix(f"{STORAGE_BASE}/user-avatars/")

    assert first_key != second_key
    # The first object still held the original bytes when the second upload ran.
    assert storage.snapshots[1][first_key] == PNG_BYTES
    assert storage.deleted == [first_key]
    assert storage.objects == {second_key: JPEG_BYTES}


async def test_failed_commit_keeps_the_previous_avatar_and_object(
    async_session, user_with_profile, public_resolver, monkeypatch: pytest.MonkeyPatch
):
    storage = _FakeStorage()
    monkeypatch.setattr(avatar_import_service, "get_storage_client", lambda: storage)
    user_id = user_with_profile.id  # a rollback expires the user row; no lazy loads in async
    previous_key = f"{user_id}.png"
    previous_url = f"{STORAGE_BASE}/user-avatars/{previous_key}"
    storage.objects[previous_key] = b"previous-avatar"
    profile = await profile_crud.get_by_user_id(async_session, user_id)
    assert profile is not None
    profile.avatar_url = previous_url
    await async_session.commit()

    async with (
        _client(lambda request: _image_response()) as client,
        fail_sql(async_session, _updates_profile, "injected profile update failure"),
    ):
        with pytest.raises(RuntimeError, match="injected profile update failure"):
            await import_avatar(async_session, user_id, "https://cdn.example.com/a.png", client=client)

    new_key = storage.uploads[0]["file_name"]
    reloaded = await profile_crud.get_by_user_id(async_session, user_id)
    assert reloaded is not None
    assert reloaded.avatar_url == previous_url
    assert storage.objects == {previous_key: b"previous-avatar"}
    # The orphaned upload is cleaned up; the live object is not touched.
    assert storage.deleted == [new_key]


async def test_import_never_deletes_another_users_object(
    async_session, user_with_profile, public_resolver, monkeypatch: pytest.MonkeyPatch
):
    """A known public URL for someone else's object is not ownership; the cleanup must leave it alone."""
    storage = _FakeStorage()
    monkeypatch.setattr(avatar_import_service, "get_storage_client", lambda: storage)
    foreign_key = f"{uuid4()}/their-avatar.png"
    storage.objects[foreign_key] = b"their-avatar"
    profile = await profile_crud.get_by_user_id(async_session, user_with_profile.id)
    assert profile is not None
    profile.avatar_url = f"{STORAGE_BASE}/user-avatars/{foreign_key}"
    await async_session.commit()

    async with _client(lambda request: _image_response()) as client:
        await import_avatar(async_session, user_with_profile.id, "https://cdn.example.com/a.png", client=client)

    assert storage.deleted == []
    assert storage.objects[foreign_key] == b"their-avatar"


async def test_cleanup_ignores_a_malformed_previous_url(
    async_session, user_with_profile, public_resolver, monkeypatch: pytest.MonkeyPatch
):
    """A legacy ``https://[bad`` makes urlparse raise; that must not 500 an import that already committed."""
    storage = _FakeStorage()
    monkeypatch.setattr(avatar_import_service, "get_storage_client", lambda: storage)
    profile = await profile_crud.get_by_user_id(async_session, user_with_profile.id)
    assert profile is not None
    profile.avatar_url = "https://[bad"
    await async_session.commit()

    async with _client(lambda request: _image_response()) as client:
        imported = await import_avatar(
            async_session, user_with_profile.id, "https://cdn.example.com/a.png", client=client
        )

    assert imported.avatar_url == f"{STORAGE_BASE}/user-avatars/{storage.uploads[0]['file_name']}"
    assert storage.deleted == []


async def test_cleanup_keeps_a_previous_object_the_profile_still_references(
    async_session, user_with_profile, public_resolver, monkeypatch: pytest.MonkeyPatch
):
    """A parallel save that restores the previous URL after our commit still points at its object."""
    storage = _FakeStorage()
    monkeypatch.setattr(avatar_import_service, "get_storage_client", lambda: storage)
    user_id = user_with_profile.id
    previous_key = f"{user_id}.png"
    previous_url = f"{STORAGE_BASE}/user-avatars/{previous_key}"
    storage.objects[previous_key] = b"previous-avatar"
    profile = await profile_crud.get_by_user_id(async_session, user_id)
    assert profile is not None
    profile.avatar_url = previous_url
    await async_session.commit()

    commit = async_session.commit

    async def commit_then_restore() -> None:
        await commit()
        # The interleaving: another save puts the previous URL back before the cleanup reads the row.
        restored = await profile_crud.get_by_user_id(async_session, user_id)
        assert restored is not None
        restored.avatar_url = previous_url
        async_session.add(restored)
        await commit()

    monkeypatch.setattr(async_session, "commit", commit_then_restore)

    async with _client(lambda request: _image_response()) as client:
        await import_avatar(async_session, user_id, "https://cdn.example.com/a.png", client=client)

    new_key = storage.uploads[0]["file_name"]
    assert storage.deleted == []
    assert storage.objects == {previous_key: b"previous-avatar", new_key: PNG_BYTES}
    reloaded = await profile_crud.get_by_user_id(async_session, user_id, fresh=True)
    assert reloaded is not None
    assert reloaded.avatar_url == previous_url


async def test_connects_to_validated_address_on_each_hop(monkeypatch):
    resolutions = []

    def resolve(host, port):
        resolutions.append((host, port))
        return [PUBLIC_IP if resolutions.count((host, port)) == 1 else "127.0.0.1"]

    def handler(request: httpx.Request):
        host = request.url.host
        address = host if host == PUBLIC_IP else resolve(host, request.url.port or 443)[0]
        assert address == PUBLIC_IP
        if request.url.path == "/start":
            assert request.headers["host"] == AVATAR_HOST
            assert request.extensions["sni_hostname"] == AVATAR_HOST
            return httpx.Response(302, headers={"location": "https://images.example.org:8443/avatar"})
        assert request.headers["host"] == "images.example.org:8443"
        assert request.extensions["sni_hostname"] == "images.example.org"
        return _image_response()

    monkeypatch.setattr(avatar_import_service, "_resolve_host", resolve)
    async with _client(handler) as client:
        await avatar_import_service.fetch_avatar_payload(f"https://{AVATAR_HOST}/start", client=client)
    assert resolutions == [(AVATAR_HOST, 443), ("images.example.org", 8443)]


async def test_falls_back_to_the_next_validated_address_when_one_cannot_connect(monkeypatch):
    other_ip = "93.184.216.35"
    monkeypatch.setattr(avatar_import_service, "_resolve_host", lambda host, port: [PUBLIC_IP, other_ip])
    dialled = []

    def handler(request: httpx.Request) -> httpx.Response:
        dialled.append((request.url.host, request.headers["host"], request.extensions["sni_hostname"]))
        if request.url.host == PUBLIC_IP:
            raise httpx.ConnectError("refused", request=request)
        return _image_response()

    async with _client(handler) as client:
        body, _extension, _content_type = await avatar_import_service.fetch_avatar_payload(
            "https://img.example.com/a.png", client=client
        )

    assert body == PNG_BYTES
    assert dialled == [(ip, "img.example.com", "img.example.com") for ip in (PUBLIC_IP, other_ip)]
