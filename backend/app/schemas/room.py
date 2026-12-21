from typing import Literal
from uuid import UUID

from sqlmodel import Field, SQLModel
from sqlmodel._compat import SQLModelConfig

from app.core.grid_config import GRID_BUILD_X_MAX, GRID_BUILD_Y_MAX, GRID_X_MIN, GRID_Y_MIN
from app.models.room import RoomBase
from app.utils.partial import optional
from app.utils.serialize_types import UTCDateTimeJSON


class RoomCreateWithoutVaultID(RoomBase):
    capacity_formula: str | None = None
    output_formula: str | None = None


class RoomCreate(RoomCreateWithoutVaultID):
    vault_id: UUID


class RoomBuild(SQLModel):
    """The only player-controlled input for building a room."""

    model_config = SQLModelConfig(extra="forbid")

    vault_id: UUID
    room_name: str = Field(min_length=3, max_length=32)
    coordinate_x: int = Field(ge=GRID_X_MIN, le=GRID_BUILD_X_MAX)
    coordinate_y: int = Field(ge=GRID_Y_MIN, le=GRID_BUILD_Y_MAX)


RoomStyleName = Literal[
    "default",
    "party",
    "brotherhood",
    "halloween",
    "institute",
    "minutemen",
    "railroad",
    "thanksgiving",
    "xmas",
]


class RoomStyleUpdate(SQLModel):
    style: RoomStyleName


class RoomRead(RoomBase):
    id: UUID
    created_at: UTCDateTimeJSON
    updated_at: UTCDateTimeJSON


@optional()
class RoomUpdate(RoomBase):
    pass


class RoomMerge(SQLModel):
    model_config = SQLModelConfig(extra="forbid")

    other_room_id: UUID


class RoomConvert(SQLModel):
    """The room a corridor should become."""

    model_config = SQLModelConfig(extra="forbid")

    name: str = Field(min_length=3, max_length=32)
