from urllib.parse import urlparse
from uuid import UUID

from pydantic import Field, field_validator
from sqlmodel import SQLModel

from app.core.config import settings
from app.core.profile_preferences import validate_profile_preferences
from app.models.user_profile import UserProfileBase
from app.utils.partial import optional
from app.utils.serialize_types import UTCDateTimeJSON

AVATAR_HOST_SUFFIX = "evillab.tech"
DEFAULT_AVATAR_HOST = "s3-api.evillab.tech"


def _allowed_avatar_host() -> str:
    """Public avatar host: the configured RustFS public URL, else the production CDN."""
    public_url = getattr(settings, "RUSTFS_PUBLIC_URL", None)
    if not public_url:
        return DEFAULT_AVATAR_HOST
    return urlparse(public_url).hostname or DEFAULT_AVATAR_HOST


def _is_internal_avatar_url(avatar_url: str) -> bool:
    parsed = urlparse(avatar_url)
    if parsed.scheme == "" and parsed.netloc == "":
        return avatar_url.startswith("/")
    # Absolute must be https: the frontend CSP allows https://*.evillab.tech only, and an http
    # avatar would be blocked as mixed content on the https page anyway.
    if parsed.scheme != "https":
        return False
    host = (parsed.hostname or "").lower()
    return host == _allowed_avatar_host() or host.endswith(f".{AVATAR_HOST_SUFFIX}")


class ProfileRead(UserProfileBase):
    id: UUID
    user_id: UUID
    created_at: UTCDateTimeJSON
    updated_at: UTCDateTimeJSON


class AvatarImportRequest(SQLModel):
    url: str = Field(min_length=1, max_length=2048)


class ProfileUpdate(SQLModel):
    bio: str | None = None
    avatar_url: str | None = Field(default=None, max_length=2048)
    preferences: dict | None = None

    @field_validator("preferences")
    @classmethod
    def validate_preferences(cls, preferences: dict | None) -> dict | None:
        if preferences is not None:
            validate_profile_preferences(preferences)
            if "pause_on_incident" in preferences and type(preferences["pause_on_incident"]) is not bool:
                raise ValueError("pause_on_incident must be a boolean")
        return preferences

    @field_validator("avatar_url")
    @classmethod
    def validate_avatar_url(cls, avatar_url: str | None) -> str | None:
        """Only relative paths and evillab.tech URLs stay settable; external images are imported."""
        if not avatar_url or _is_internal_avatar_url(avatar_url):
            return avatar_url
        raise ValueError(
            f"avatar_url must be a relative path starting with '/' or an https URL on {AVATAR_HOST_SUFFIX}. "
            "Use POST /api/v1/users/me/profile/avatar/import to import an external image."
        )


@optional()
class ProfileUpdateStatistics(SQLModel):
    """For internal use only - updating statistics."""

    total_dwellers_created: int | None = None
    total_caps_earned: int | None = None
    total_explorations: int | None = None
    total_rooms_built: int | None = None
    total_incidents: int | None = None
    total_incidents_won: int | None = None
    total_incidents_lost: int | None = None
    total_dwellers_born: int | None = None
    total_dwellers_died: int | None = None
    deaths_by_health: int | None = None
    deaths_by_radiation: int | None = None
    deaths_by_incident: int | None = None
    deaths_by_exploration: int | None = None
    deaths_by_combat: int | None = None
