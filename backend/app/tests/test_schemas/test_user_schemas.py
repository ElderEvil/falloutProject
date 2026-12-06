"""User schema boundaries: verification is readable, secrets never serialize, avatars stay bounded."""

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


def test_profile_update_accepts_avatar_urls_up_to_the_column_limit() -> None:
    for avatar_url in (None, "", "/static/x.png", "https://s3-api.evillab.tech/user-avatars/abc.png", "/" + "a" * 2047):
        assert ProfileUpdate(avatar_url=avatar_url).avatar_url == avatar_url


def test_profile_update_rejects_an_avatar_url_over_the_column_limit() -> None:
    with pytest.raises(ValidationError):
        ProfileUpdate(avatar_url="/" + "a" * 2048)


def test_profile_update_schema_does_not_judge_the_avatar_host() -> None:
    """Host policy lives in user_service.update_profile, which can see the stored value."""
    assert ProfileUpdate(avatar_url="https://example.com/a.png").avatar_url == "https://example.com/a.png"
