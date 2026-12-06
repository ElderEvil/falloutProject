"""Domain exceptions, transport-free by contract.

HTTP semantics ride as plain data attributes (status_code/detail/headers); never inherit
fastapi.HTTPException. Services raise them; main.py owns the single mapping via
domain_exception_handler.
"""

from typing import Any
from uuid import UUID

from sqlmodel import SQLModel
from starlette import status


class DomainError(Exception):
    """Base for all domain exceptions; mapped to HTTP only at the API boundary."""

    status_code: int = status.HTTP_500_INTERNAL_SERVER_ERROR
    default_detail: str = "An unexpected error occurred."

    def __init__(self, detail: str | dict[str, Any] | None = None, headers: dict[str, Any] | None = None) -> None:
        self.detail: str | dict[str, Any] = detail if detail is not None else self.default_detail
        self.headers = headers
        super().__init__(self.detail)


class AccessDeniedException(DomainError):
    """Raised when a user attempts an action without the necessary permissions."""

    status_code = status.HTTP_403_FORBIDDEN
    default_detail = "Access denied due to insufficient permissions."


class BarbershopRequiredException(DomainError):
    """Raised when a staffed Barbershop is required for an appearance change."""

    status_code = status.HTTP_403_FORBIDDEN
    default_detail = "Build and staff a Barbershop to change appearance or regenerate portraits."


class ResourceNotFoundException(DomainError):
    """Raised when a resource identified by its unique identifier or name is not found."""

    status_code = status.HTTP_404_NOT_FOUND

    def __init__(
        self,
        model: type[SQLModel],
        identifier: str | UUID,
        identifier_type: str = "id",
        headers: dict[str, Any] | None = None,
    ) -> None:
        self.model = model
        super().__init__(f"Unable to find the {model.__name__} with {identifier_type} {identifier}.", headers)


def ensure_found[T](obj: T | None, model: type[SQLModel], identifier: str | UUID, *, identifier_type: str = "id") -> T:
    """Return obj, raising ResourceNotFoundException when None.

    Reassigning the result (obj = ensure_found(obj, ...)) narrows T | None to T for type
    checkers.
    """
    if obj is None:
        raise ResourceNotFoundException(model, identifier, identifier_type)
    return obj


class StorageNotFoundException(DomainError):
    """Raised when a vault has no storage row."""

    status_code = status.HTTP_404_NOT_FOUND
    default_detail = "Storage not found for vault"


class ResourceAlreadyExistsException(DomainError):
    """Raised when creating or updating a resource would violate unique constraints."""

    status_code = status.HTTP_409_CONFLICT

    def __init__(self, model: type[SQLModel], name: str, headers: dict[str, Any] | None = None) -> None:
        super().__init__(f"The {model.__name__} name {name} already exists.", headers)


class ResourceConflictException(DomainError):
    """Generic exception for handling conflicts during operations on resources."""

    status_code = status.HTTP_409_CONFLICT
    default_detail = "Resource conflict encountered."


class QuestRushPriceChangedException(ResourceConflictException):
    """The rush quote the player confirmed is stale; nothing is charged.

    The structured detail lets the client re-quote without re-deriving the price:
    ``{"code": "price_changed", "expected": <confirmed>, "actual": <server price now>}``.
    """

    def __init__(self, *, expected: int, actual: int, headers: dict[str, Any] | None = None) -> None:
        super().__init__(
            detail={"code": "price_changed", "expected": expected, "actual": actual},
            headers=headers,
        )


class ContentNoChangeException(DomainError):
    """Raised when an attempted update operation does not change any data."""

    status_code = status.HTTP_400_BAD_REQUEST
    default_detail = "No changes detected in the content update."


class ValidationException(DomainError, ValueError):
    """Raised when domain validation fails; also a ValueError so existing CLI/worker callers
    catching ValueError keep working.
    """

    status_code = status.HTTP_400_BAD_REQUEST
    default_detail = "Validation failed."


class FeatureDisabledException(DomainError):
    """Raised when a caller uses a feature whose switch is off."""

    status_code = status.HTTP_422_UNPROCESSABLE_CONTENT
    default_detail = "This feature is currently disabled."


class NotFoundException(DomainError):
    """Raised when a requested resource is not found."""

    status_code = status.HTTP_404_NOT_FOUND
    default_detail = "Not found."


class InvalidItemAssignmentException(DomainError):
    """Raised when attempting to assign an item to both a storage and a dweller."""

    status_code = status.HTTP_400_BAD_REQUEST

    def __init__(self, model: type[SQLModel], headers: dict[str, Any] | None = None) -> None:
        super().__init__(f"The {model.__name__} cannot be assigned to both a storage and a dweller.", headers)


class InvalidVaultTransferException(ContentNoChangeException):
    """Raised when attempting to move an item between vaults."""

    default_detail = "Items can only be moved within the same vault."


class VaultOperationException(DomainError):
    """Base exception for errors that occur during operations within the vault."""

    def __init__(
        self, detail: str, headers: dict[str, Any] | None = None, status_code: int = status.HTTP_400_BAD_REQUEST
    ) -> None:
        self.status_code = status_code
        super().__init__(detail, headers)


class IncidentsDisabledException(VaultOperationException):
    """Raised when an incident spawn is attempted on a vault with incidents disabled."""

    def __init__(self, headers: dict[str, Any] | None = None) -> None:
        super().__init__("Incidents are disabled for this vault.", headers)


class NoSpaceAvailableException(VaultOperationException):
    """Raised when attempting to build a room in a vault with no available space."""

    def __init__(self, space_needed: int | None = None, headers: dict[str, Any] | None = None) -> None:
        detail = "No available space in vault to place the new room."
        if space_needed is not None:
            detail += f" {space_needed} units of space needed."
        super().__init__(detail, headers)


class NoLivingSpaceError(DomainError):
    """Raised when a due birth cannot be delivered because the vault is full."""

    status_code = status.HTTP_400_BAD_REQUEST
    default_detail = "No living space available for a newborn."


class InsufficientResourcesException(VaultOperationException):
    """Raised when attempting to perform an action without sufficient resources."""

    def __init__(
        self,
        resource_name: str | None = None,
        resource_amount: int | None = None,
        headers: dict[str, Any] | None = None,
    ) -> None:
        detail = "Insufficient resources to perform the action."
        if resource_name and resource_amount is not None:
            detail += f" Not enough {resource_name}; {resource_amount} more needed."
        super().__init__(detail, headers)


class UniqueRoomViolationException(VaultOperationException):
    """Raised when attempting to create a room that violates the unique room constraint."""

    def __init__(
        self,
        room_name: str | None = None,
        headers: dict[str, Any] | None = None,
        detail: str | None = None,
    ) -> None:
        if detail is None:
            detail = "A unique room of this type already exists in the vault."
            if room_name is not None:
                detail += f" Room name: {room_name}."
        super().__init__(detail, headers)


class DwellerNotFoundError(NotFoundException):
    """Raised when a dweller is not found."""


class AccountChangeCooldownException(DomainError):
    """Raised when an account field is changed again before its cooldown elapses."""

    status_code = status.HTTP_429_TOO_MANY_REQUESTS
    default_detail = "This change is temporarily unavailable. Please try again later."


class QuotaExceededException(DomainError):
    """Raised when a user exceeds their monthly token quota."""

    status_code = status.HTTP_429_TOO_MANY_REQUESTS
    default_detail = "Monthly token quota exceeded. Please try again next month or contact support."

    def __init__(
        self,
        detail: str | None = None,
        headers: dict[str, Any] | None = None,
        *,
        remaining: int | None = None,
        warning: bool = False,
    ) -> None:
        super().__init__(detail, headers)
        self.remaining = remaining
        self.warning = warning


class AIProviderCreditsExhaustedException(DomainError):
    """Raised when the configured AI provider has no remaining credits."""

    status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    default_detail = "AI provider credits are exhausted. Please try again later."


class AIProviderException(DomainError):
    """Raised when an AI provider call fails in a retryable way."""

    status_code = status.HTTP_502_BAD_GATEWAY
    default_detail = "AI provider request failed. Please try again."


class AIStorageException(DomainError):
    """Raised when media storage is unavailable or disabled."""

    status_code = status.HTTP_503_SERVICE_UNAVAILABLE
    default_detail = "Storage service is not available."


class AIAudioException(DomainError):
    """Raised when audio generation fails."""

    status_code = status.HTTP_500_INTERNAL_SERVER_ERROR
    default_detail = "Failed to generate audio. Please try again."


class ElevenLabsProviderException(DomainError):
    """Raised when an ElevenLabs API call fails."""

    status_code = status.HTTP_502_BAD_GATEWAY
    default_detail = "ElevenLabs provider request failed. Please try again."


class TTSProviderException(DomainError):
    """Raised when a TTS provider call fails."""

    status_code = status.HTTP_502_BAD_GATEWAY
    default_detail = "TTS provider request failed. Please try again."


class BroadcastRateLimitException(DomainError):
    """Raised when a vault exceeds its manual broadcast regeneration limit."""

    status_code = status.HTTP_429_TOO_MANY_REQUESTS
    default_detail = "Manual broadcast regeneration limit reached."


class RadioRoomRequiredException(DomainError):
    """Raised when Vault Radio Hour is requested for a vault with no radio room."""

    status_code = status.HTTP_404_NOT_FOUND
    default_detail = "Build a Radio Studio to air Vault Radio Hour."


class OverseersOfficeRequiredException(ResourceConflictException):
    """Raised when a vault-wide assignment pass runs without an Overseer's Office."""

    default_detail = "Build the Overseer's Office to auto-assign dwellers."


class BucketNotFoundError(DomainError):
    """Raised when a storage bucket is not found or cannot be created."""

    status_code = status.HTTP_500_INTERNAL_SERVER_ERROR
    default_detail = "Storage bucket not found."


class FileUploadError(DomainError):
    """Raised when a file upload operation fails."""

    status_code = status.HTTP_500_INTERNAL_SERVER_ERROR
    default_detail = "File upload failed."


class FileDownloadError(DomainError):
    """Raised when a file download operation fails."""

    status_code = status.HTTP_500_INTERNAL_SERVER_ERROR
    default_detail = "File download failed."


class EmailDeliveryException(DomainError):
    """Raised when an outbound email cannot be delivered via the configured SMTP server."""

    status_code = status.HTTP_502_BAD_GATEWAY
    default_detail = "Failed to deliver email via the configured SMTP server."


class OAuthFlowError(DomainError):
    """OAuth flow failure carrying a stable error code for redirects or JSON bodies."""

    status_code = status.HTTP_400_BAD_REQUEST

    def __init__(self, code: str, detail: str | None = None, status_code: int | None = None) -> None:
        self.code = code
        if status_code is not None:
            self.status_code = status_code
        super().__init__(detail=detail or code)


class AvatarImportRejectedException(DomainError):
    """Raised when a remote avatar URL or payload is not importable (scheme, host, type, size)."""

    status_code = status.HTTP_422_UNPROCESSABLE_CONTENT
    default_detail = "The avatar URL cannot be imported."


class AvatarImportUpstreamException(DomainError):
    """Raised when the avatar host is unreachable, times out or answers with an error status."""

    status_code = status.HTTP_502_BAD_GATEWAY
    default_detail = "The avatar host could not be reached."


class AvatarUrlNotAllowedException(DomainError):
    """Raised when a profile avatar_url points outside our own storage hosts (422, not 400)."""

    status_code = status.HTTP_422_UNPROCESSABLE_CONTENT
    default_detail = (
        "avatar_url must be a relative path starting with '/' or an https URL on evillab.tech. "
        "Use POST /api/v1/users/me/profile/avatar/import to import an external image."
    )
