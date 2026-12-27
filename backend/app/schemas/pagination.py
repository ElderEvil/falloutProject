"""Keep the game-specific page sizes alongside the shared query types."""

from evillab_kit import OffsetPagination, PageLimit, Pagination
from pydantic import Field

__all__ = ["NotificationPagination", "OffsetPagination", "PageLimit", "Pagination", "PetPagination"]


class NotificationPagination(OffsetPagination):
    limit: PageLimit = 50


class PetPagination(Pagination):
    limit: int = Field(100, ge=1, le=100)
