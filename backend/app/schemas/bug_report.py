import json
from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, JsonValue, field_validator


def _reject_nul(value: JsonValue) -> None:
    # PostgreSQL text and JSONB cannot represent U+0000, even in JSON keys.
    if isinstance(value, str) and "\x00" in value:
        raise ValueError("NUL characters are not supported")
    if isinstance(value, dict):
        for key, item in value.items():
            _reject_nul(key)
            _reject_nul(item)
    elif isinstance(value, list):
        for item in value:
            _reject_nul(item)


class BugReportCreate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    description: str = Field(min_length=1, max_length=4000)
    context: dict[str, JsonValue] = Field(default_factory=dict)

    @field_validator("description", "context")
    @classmethod
    def validate_text[T: JsonValue](cls, value: T) -> T:
        _reject_nul(value)
        return value

    @field_validator("context")
    @classmethod
    def limit_context(cls, value: dict[str, JsonValue]) -> dict[str, JsonValue]:
        if "screenshot_key" in value:
            raise ValueError("Screenshot keys are assigned by the server")
        if len(json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode()) > 16_384:
            raise ValueError("Context exceeds 16 KiB")
        return value


class BugTriage(BaseModel):
    severity: Literal["low", "medium", "high", "critical"]
    component: str = Field(max_length=120)
    summary: str = Field(max_length=500)
    probable_cause: str = Field(max_length=1000)
    is_duplicate_of: UUID | None
    needs_user_reply: bool
    suggested_next_step: str = Field(max_length=1000)
