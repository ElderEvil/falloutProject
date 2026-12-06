"""User schema boundaries: verification is readable, secrets never serialize, avatars stay internal."""

import pytest
from pydantic import ValidationError

from app.schemas.user import UserRead, UserUpdate
from app.schemas.user_profile import ProfileUpdate

SECRET_FIELDS = {
    "email_verification_token",
    "password_reset_token",
    "password_reset_expires",
}


def test_user_schemas_keep_verification_readable_and_secrets_private() -> None:
    assert ("email_verified" in UserRead.model_fields, SECRET_FIELDS.isdisjoint(UserRead.model_fields)) == (True, True)
    assert ("email_verified" in UserUpdate.model_fields, SECRET_FIELDS.isdisjoint(UserUpdate.model_fields)) == (
        False,
        True,
    )


@pytest.mark.parametrize(
    "avatar_url",
    [None, "", "/static/x.png", "https://s3-api.evillab.tech/user-avatars/abc.png"],
)
def test_profile_update_accepts_internal_avatar_urls(avatar_url: str | None) -> None:
    assert ProfileUpdate(avatar_url=avatar_url).avatar_url == avatar_url


def test_profile_update_rejects_external_avatar_url() -> None:
    with pytest.raises(ValidationError, match="avatar/import"):
        ProfileUpdate(avatar_url="https://example.com/a.png")


def test_profile_update_rejects_plain_http_even_on_our_own_host() -> None:
    """CSP is https-only for *.evillab.tech, so an http avatar would render broken."""
    with pytest.raises(ValidationError, match="avatar/import"):
        ProfileUpdate(avatar_url="http://s3-api.evillab.tech/user-avatars/abc.png")
