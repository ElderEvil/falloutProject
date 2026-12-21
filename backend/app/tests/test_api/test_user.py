from datetime import UTC, datetime
from inspect import signature
from typing import get_args
from unittest.mock import AsyncMock, patch
from uuid import UUID, uuid4

import pytest

from app import crud
from app.api.v1.endpoints.user import import_my_avatar
from app.core.config import settings
from app.core.security import create_access_token, verify_password
from app.crud.game_state import game_state_crud
from app.schemas.user import UserCreate
from app.services import avatar_import_service
from app.services.user_service import user_service
from app.tests.factory.users import create_fake_user
from app.tests.utils.user import user_authentication_headers
from app.utils.exceptions import AvatarImportRejectedException

pytestmark = pytest.mark.asyncio(scope="module")


async def create_isolated_user_with_token(
    async_client,
    async_session,
) -> tuple[dict[str, str], dict]:
    """Create an isolated user and return auth token headers along with user data."""
    user_data = create_fake_user()
    user = await crud.user.create(db_session=async_session, obj_in=UserCreate(**user_data))
    token_headers = await user_authentication_headers(
        client=async_client, email=user_data["email"], password=user_data["password"]
    )
    return token_headers, {"id": str(user.id), **user_data}


@pytest.mark.smoke
async def test_create_user_new_email(async_client, superuser_token_headers, async_session):
    user_data = create_fake_user()
    response = await async_client.post("/users/", headers=superuser_token_headers, json=user_data)
    assert 200 <= response.status_code < 300
    created_user = response.json()
    user = await crud.user.get_by_email(db_session=async_session, email=user_data["email"])
    assert user
    assert user.email == created_user["email"]


@pytest.mark.smoke
async def test_get_existing_user(async_client, superuser_token_headers, async_session):
    user_data = create_fake_user()
    user = await crud.user.create(db_session=async_session, obj_in=UserCreate(**user_data))
    response = await async_client.get(f"/users/{user.id}", headers=superuser_token_headers)
    assert 200 <= response.status_code < 300
    api_user = response.json()
    existing_user = await crud.user.get_by_email(db_session=async_session, email=user_data["email"])
    assert existing_user
    assert existing_user.email == api_user["email"]


async def test_create_user_by_normal_user(async_client, normal_user_token_headers):
    response = await async_client.post("/users/", headers=normal_user_token_headers, json=create_fake_user())
    # Insufficient privileges is an authorization failure, not a bad request.
    assert response.status_code == 403


async def test_reading_another_user_hides_existence(async_client, async_session, normal_user_token_headers):
    other = await crud.user.create(db_session=async_session, obj_in=UserCreate(**create_fake_user()))

    existing = await async_client.get(f"/users/{other.id}", headers=normal_user_token_headers)
    unknown = await async_client.get(f"/users/{uuid4()}", headers=normal_user_token_headers)

    assert existing.status_code == 404
    assert unknown.status_code == 404


async def test_reading_own_user_still_works(async_client, async_session, normal_user_token_headers):
    me = await crud.user.get_by_email(db_session=async_session, email=settings.EMAIL_TEST_USER)

    response = await async_client.get(f"/users/{me.id}", headers=normal_user_token_headers)

    assert response.status_code == 200
    assert response.json()["id"] == str(me.id)


async def test_retrieve_users(async_client, superuser_token_headers, async_session):
    for _ in range(2):
        await crud.user.create(db_session=async_session, obj_in=UserCreate(**create_fake_user()))

    response = await async_client.get("/users/", headers=superuser_token_headers)
    all_users = response.json()

    assert len(all_users) > 1
    for item in all_users:
        assert "email" in item


async def test_update_profile_partial(async_client, async_session):
    token_headers, _ = await create_isolated_user_with_token(async_client, async_session)
    await async_client.get("/users/me/profile", headers=token_headers)

    update_data = {"bio": "Updated bio only"}
    response = await async_client.put("/users/me/profile", json=update_data, headers=token_headers)
    assert response.status_code == 200
    assert response.json()["bio"] == update_data["bio"]


async def test_update_profile_preferences_nested_round_trip(async_client, async_session):
    token_headers, _ = await create_isolated_user_with_token(async_client, async_session)
    await async_client.get("/users/me/profile", headers=token_headers)

    preferences = {
        "sound": {"muted": False, "volumes": {"ui": 0.2, "sfx": 0.5, "music": 0.9}},
        "theme": "fnv",
        "notifications": {"version": 1, "disabled_categories": ["advancement"]},
    }
    response = await async_client.put("/users/me/profile", json={"preferences": preferences}, headers=token_headers)
    assert response.status_code == 200
    assert response.json()["preferences"] == preferences

    response = await async_client.get("/users/me/profile", headers=token_headers)
    assert response.status_code == 200
    persisted = response.json()["preferences"]
    assert persisted == preferences
    # Persisted as a nested object, not a serialized JSON string
    assert isinstance(persisted, dict)
    assert isinstance(persisted["sound"], dict)
    assert isinstance(persisted["sound"]["volumes"], dict)


async def test_update_profile_bio_only_preserves_preferences(async_client, async_session):
    token_headers, _ = await create_isolated_user_with_token(async_client, async_session)
    await async_client.get("/users/me/profile", headers=token_headers)

    preferences = {"sound": {"muted": False, "volumes": {"ui": 0.2, "sfx": 0.5, "music": 0.9}}, "theme": "fnv"}
    response = await async_client.put("/users/me/profile", json={"preferences": preferences}, headers=token_headers)
    assert response.status_code == 200

    response = await async_client.put("/users/me/profile", json={"bio": "Updated bio only"}, headers=token_headers)
    assert response.status_code == 200
    assert response.json()["bio"] == "Updated bio only"
    assert response.json()["preferences"] == preferences

    response = await async_client.get("/users/me/profile", headers=token_headers)
    assert response.status_code == 200
    profile = response.json()
    assert profile["bio"] == "Updated bio only"
    assert profile["preferences"] == preferences


async def test_profile_rejects_unknown_notification_category(async_client, async_session):
    token_headers, _ = await create_isolated_user_with_token(async_client, async_session)
    await async_client.get("/users/me/profile", headers=token_headers)

    response = await async_client.put(
        "/users/me/profile",
        json={"preferences": {"notifications": {"version": 1, "disabled_categories": ["combat_defeat"]}}},
        headers=token_headers,
    )

    assert response.status_code == 422


async def test_update_profile_rejects_external_avatar_url(async_client, async_session):
    token_headers, _ = await create_isolated_user_with_token(async_client, async_session)
    await async_client.get("/users/me/profile", headers=token_headers)

    response = await async_client.put(
        "/users/me/profile", json={"avatar_url": "https://example.com/a.png"}, headers=token_headers
    )

    assert response.status_code == 422


async def test_update_profile_saves_when_the_editor_resends_a_legacy_external_avatar(async_client, async_session):
    """ProfileEditor.vue resends avatar_url; a stored external URL must not 422 every save."""
    token_headers, user_data = await create_isolated_user_with_token(async_client, async_session)
    profile = await user_service.get_or_create_profile(async_session, UUID(user_data["id"]))
    legacy = "https://example.com/legacy.png"
    profile.avatar_url = legacy
    await async_session.commit()

    response = await async_client.put(
        "/users/me/profile", json={"bio": "Edited anyway", "avatar_url": legacy}, headers=token_headers
    )

    assert response.status_code == 200
    assert response.json()["bio"] == "Edited anyway"
    assert response.json()["avatar_url"] == legacy


async def test_avatar_import_rejects_private_host(async_client, async_session, monkeypatch):
    monkeypatch.setattr(avatar_import_service, "_resolve_host", lambda host, port: ["169.254.169.254"])
    token_headers, _ = await create_isolated_user_with_token(async_client, async_session)

    response = await async_client.post(
        "/users/me/profile/avatar/import", json={"url": "https://example.com/a.png"}, headers=token_headers
    )

    assert response.status_code == 422


async def test_avatar_import_ends_the_auth_transaction_before_the_download(async_client, async_session, monkeypatch):
    """Auth's read must not still hold the session's transaction when the fetch starts."""
    token_headers, _ = await create_isolated_user_with_token(async_client, async_session)
    transaction_states: list[bool] = []

    async def probe(url: str, *, client=None) -> tuple[bytes, str, str]:
        transaction_states.append(async_session.in_transaction())
        raise AvatarImportRejectedException(detail="probe stops the import")

    monkeypatch.setattr(avatar_import_service, "fetch_avatar_payload", probe)
    response = await async_client.post(
        "/users/me/profile/avatar/import", json={"url": "https://example.com/a.png"}, headers=token_headers
    )

    assert response.status_code == 422
    assert transaction_states == [False]


def test_avatar_import_route_does_not_take_a_capped_session() -> None:
    """A request-scoped permit would be held for the whole download, so the route must not use one."""
    (session_dependency,) = get_args(signature(import_my_avatar).parameters["db_session"].annotation)[1:]
    assert session_dependency.max_concurrency is None


async def test_avatar_import_rejects_an_inactive_user(async_client, async_session):
    token_headers, user_data = await create_isolated_user_with_token(async_client, async_session)
    user = await crud.user.get(async_session, UUID(user_data["id"]))
    assert user is not None
    user.is_active = False
    await async_session.commit()

    response = await async_client.post(
        "/users/me/profile/avatar/import", json={"url": "https://example.com/a.png"}, headers=token_headers
    )

    assert response.status_code == 403


async def test_profile_endpoints_require_authentication(async_client):
    response = await async_client.get("/users/me/profile")
    assert response.status_code == 401

    response = await async_client.put("/users/me/profile", json={"bio": "No auth"})
    assert response.status_code == 401

    response = await async_client.post("/users/me/profile/avatar/import", json={"url": "https://example.com/a.png"})
    assert response.status_code == 401


async def test_read_user_me_excludes_server_only_secret_fields(async_client, async_session):
    token_headers, user_data = await create_isolated_user_with_token(async_client, async_session)
    user = await crud.user.get_by_email(db_session=async_session, email=user_data["email"])
    assert user is not None
    user.email_verification_token = "verification-secret"
    user.password_reset_token = "reset-secret"
    user.password_reset_expires = datetime.now(tz=UTC).replace(tzinfo=None)
    async_session.add(user)
    await async_session.commit()

    response = await async_client.get("/users/me", headers=token_headers)

    assert response.status_code == 200
    payload = response.json()
    assert payload["email_verified"] is False
    assert "email_verification_token" not in payload
    assert "password_reset_token" not in payload
    assert "password_reset_expires" not in payload


async def test_admin_update_cannot_mass_assign_verification_state(async_client, async_session, superuser_token_headers):
    _, user_data = await create_isolated_user_with_token(async_client, async_session)

    response = await async_client.put(
        f"/users/{user_data['id']}", json={"email_verified": True}, headers=superuser_token_headers
    )

    assert response.status_code == 200
    stored = await crud.user.get_by_email(db_session=async_session, email=user_data["email"])
    assert stored is not None
    assert stored.email_verified is False


async def test_update_me_applies_username_and_email_together(async_client, async_session):
    token_headers, _ = await create_isolated_user_with_token(async_client, async_session)
    new_username = f"nyx_{uuid4().hex[:8]}"
    new_email = f"{uuid4().hex[:8]}@example.com"

    with patch("app.services.user_service.send_verification_email", new_callable=AsyncMock):
        response = await async_client.put(
            "/users/me", json={"username": new_username, "email": new_email}, headers=token_headers
        )

    assert response.status_code == 200
    payload = response.json()
    assert payload["username"] == new_username
    assert payload["email"] == new_email

    stored = await crud.user.get_by_email(db_session=async_session, email=new_email)
    assert stored is not None
    assert stored.username == new_username


async def test_update_me_cannot_change_password(async_client, async_session):
    """Account updates carry no password field; only /auth/change-password may replace the hash."""
    token_headers, user_data = await create_isolated_user_with_token(async_client, async_session)
    new_password = "AttackerPassword123!"

    response = await async_client.put("/users/me", json={"password": new_password}, headers=token_headers)

    assert response.status_code == 200
    stored = await crud.user.get_by_email(db_session=async_session, email=user_data["email"])
    assert stored is not None
    assert stored.hashed_password is not None
    assert verify_password(user_data["password"], stored.hashed_password)
    relogin = await async_client.post("auth/login", data={"username": user_data["email"], "password": new_password})
    assert relogin.status_code == 400


@pytest.mark.parametrize(
    "operation", ["create-admin", "promote", "demote", "deactivate-admin", "reactivate-admin", "edit-admin"]
)
async def test_secondary_admin_cannot_bypass_first_superuser_policy_via_user_api(
    async_client, async_session, superuser, operation
):
    actor = await crud.user.create(async_session, UserCreate(**create_fake_user(), is_superuser=True))
    regular = await crud.user.create(async_session, UserCreate(**create_fake_user()))
    headers = {"Authorization": f"Bearer {create_access_token(str(actor.id))}"}
    if operation == "create-admin":
        response = await async_client.post(
            "/users/", headers=headers, json={**create_fake_user(), "is_superuser": True}
        )
    else:
        target = regular if operation == "promote" else superuser
        payload = {
            "promote": {"is_superuser": True},
            "demote": {"is_superuser": False},
            "deactivate-admin": {"is_active": False},
            "reactivate-admin": {"is_active": True},
            "edit-admin": {"username": "ChangedAdministrator"},
        }[operation]
        response = await async_client.put(f"/users/{target.id}", headers=headers, json=payload)
    assert response.status_code == 403
    await async_session.refresh(superuser)
    assert superuser.is_superuser
    assert superuser.is_active


async def test_secondary_admin_can_still_update_regular_users(async_client, async_session):
    actor = await crud.user.create(async_session, UserCreate(**create_fake_user(), is_superuser=True))
    target = await crud.user.create(async_session, UserCreate(**create_fake_user()))
    response = await async_client.put(
        f"/users/{target.id}",
        headers={"Authorization": f"Bearer {create_access_token(str(actor.id))}"},
        json={"username": "UpdatedRegularUser"},
    )
    assert response.status_code == 200
    await async_session.refresh(target)
    assert target.username == "UpdatedRegularUser"


@pytest.mark.parametrize(
    "payload", [{"is_superuser": False}, {"is_active": False}, {"is_superuser": None}, {"is_active": None}]
)
async def test_user_api_protects_first_superuser_and_rejects_null_flags(
    async_client, async_session, superuser, superuser_token_headers, payload
):
    response = await async_client.put(f"/users/{superuser.id}", headers=superuser_token_headers, json=payload)
    assert response.status_code == 400
    await async_session.refresh(superuser)
    assert superuser.is_active
    assert superuser.is_superuser
    assert superuser.is_first_superuser


async def test_user_api_deactivation_pauses_vault_and_keeps_data(
    async_client, async_session, superuser_token_headers, vault
):
    response = await async_client.put(
        f"/users/{vault.user_id}", headers=superuser_token_headers, json={"is_active": False}
    )
    assert response.status_code == 200
    user = await crud.user.get(async_session, vault.user_id)
    assert user.is_active is False
    assert user.is_deleted is False
    state = await game_state_crud.get_by_vault_id(async_session, vault.id)
    assert state is not None
    assert state.is_paused
