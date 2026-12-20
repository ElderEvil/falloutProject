from uuid import UUID

from pydantic import Field, field_validator
from sqlmodel import SQLModel

from app.core.profile_preferences import validate_profile_preferences
from app.models.user_profile import UserProfileBase
from app.utils.partial import optional
from app.utils.serialize_types import UTCDateTimeJSON


class ProfileRead(UserProfileBase):
    id: UUID
    user_id: UUID
    created_at: UTCDateTimeJSON
    updated_at: UTCDateTimeJSON


class AvatarImportRequest(SQLModel):
    url: str = Field(min_length=1, max_length=2048)


class ProfileUpdate(SQLModel):
    bio: str | None = None
    # Host policy lives in user_service.update_profile: it needs the stored value to tell a
    # genuine change from ProfileEditor.vue resending the current one.
    avatar_url: str | None = Field(default=None, max_length=2048)
    preferences: dict | None = None

    @field_validator("preferences")
    @classmethod
    def validate_preferences(cls, preferences: dict | None) -> dict | None:
        if preferences is not None:
            validate_profile_preferences(preferences)
            if "pause_on_incident" in preferences and type(preferences["pause_on_incident"]) is not bool:
                raise ValueError("pause_on_incident must be a boolean")
            if (
                "classic_legendary_portraits" in preferences
                and type(preferences["classic_legendary_portraits"]) is not bool
            ):
                raise ValueError("classic_legendary_portraits must be a boolean")
        return preferences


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
