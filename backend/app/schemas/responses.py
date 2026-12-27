"""Shared acknowledgements and game-specific responses."""

from evillab_kit import NULL_BODY_RESPONSES, CountResponse, MessageResponse
from pydantic import BaseModel

__all__ = [
    "NULL_BODY_RESPONSES",
    "AssignedResponse",
    "BreedStatsResponse",
    "CountResponse",
    "JunkListResponse",
    "MarkReadResponse",
    "MessageResponse",
    "RadioModeResponse",
    "RelationshipActionResponse",
]


class MarkReadResponse(BaseModel):
    """Response for marking items as read."""

    marked_read: int


class AssignedResponse(BaseModel):
    """Response for assignment operations."""

    assigned: int
    message: str


class JunkListResponse(BaseModel):
    """Response containing a list of junk items."""

    junk: list


class RadioModeResponse(BaseModel):
    """Response for radio mode change."""

    message: str
    radio_mode: str


class RelationshipActionResponse(BaseModel):
    """Response for relationship actions."""

    message: str


class BreedStatsResponse(BaseModel):
    """Response for breeding processing."""

    message: str
    stats: dict
