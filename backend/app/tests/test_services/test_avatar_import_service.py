"""Avatar import: block internal hosts, cap the payload, and store what was actually an image."""

import base64

import httpx
import pytest
from sqlmodel.ext.asyncio.session import AsyncSession

from app import crud
from app.crud.user_profile import profile_crud
from app.schemas.user import UserCreate
from app.services import avatar_import_service
from app.services.avatar_import_service import MAX_AVATAR_BYTES, import_avatar
from app.tests.utils.utils import random_lower_string
from app.utils.exceptions import AvatarImportRejectedException, AvatarImportUpstreamException

# Real 1x1 transparent PNG.
PNG_BYTES = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg=="
)
PUBLIC_IP = "93.184.216.34"
AVATAR_HOST = "cdn.example.com"


class _FakeStorage:
    """Stands in for RustFSAdapter; records what the service asked it to store."""

    def __init__(self, public_url: str) -> None:
        self._public_url = public_url
        self.uploads: list[dict] = []

    def upload_file(
        self, *, file_data: bytes, file_name: str, file_type: str = "image/png", bucket_name: str | None = None
    ):
        self.uploads.append(
            {"file_data": file_data, "file_name": file_name, "file_type": file_type, "bucket_name": bucket_name}
        )
        return self._public_url

    def public_url(self, *, file_name: str, bucket_name: str | None = None) -> str:
        return self._public_url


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
        if request.url.host == AVATAR_HOST:
            return httpx.Response(302, headers={"location": "https://169.254.169.254/latest/meta-data/"})
        return _image_response()

    monkeypatch.setattr(avatar_import_service, "_resolve_host", resolver)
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


async def test_import_maps_timeout_to_bad_gateway(async_session, user_with_profile, public_resolver):
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectTimeout("timed out", request=request)

    async with _client(handler) as client:
        with pytest.raises(AvatarImportUpstreamException) as error:
            await import_avatar(async_session, user_with_profile.id, "https://cdn.example.com/a.png", client=client)

    assert error.value.status_code == 502


async def test_import_stores_image_and_commits_avatar_url(
    async_session, user_with_profile, public_resolver, monkeypatch: pytest.MonkeyPatch
):
    expected_url = f"https://s3-api.evillab.tech/user-avatars/{user_with_profile.id}.png"
    storage = _FakeStorage(expected_url)
    monkeypatch.setattr(avatar_import_service, "get_storage_client", lambda: storage)

    async with _client(lambda request: _image_response()) as client:
        profile = await import_avatar(
            async_session, user_with_profile.id, "https://cdn.example.com/a.png", client=client
        )

    assert profile.avatar_url == expected_url
    assert storage.uploads == [
        {
            "file_data": PNG_BYTES,
            "file_name": f"{user_with_profile.id}.png",
            "file_type": "image/png",
            "bucket_name": "user-avatars",
        }
    ]
    reloaded = await profile_crud.get_by_user_id(async_session, user_with_profile.id)
    assert reloaded is not None
    assert reloaded.avatar_url == expected_url
