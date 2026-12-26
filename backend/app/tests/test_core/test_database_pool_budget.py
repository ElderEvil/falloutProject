from typing import Any

import pytest
from pydantic import ValidationError

from app.core.config import Settings

_BUDGET_FIELDS = (
    "POSTGRES_MAX_CONNECTIONS",
    "POSTGRES_RESERVED_CONNECTIONS",
    "WEB_CONCURRENCY",
    "API_DB_POOL_SIZE",
    "API_DB_MAX_OVERFLOW",
    "API_DB_SESSION_CONCURRENCY",
    "API_DB_POOL_TIMEOUT",
    "DRAMATIQ_PROCESSES",
    "DRAMATIQ_THREADS",
    "TASK_DB_POOL_SIZE",
    "TASK_DB_MAX_OVERFLOW",
    "NOTIFICATION_READ_RETENTION_DAYS",
    "NOTIFICATION_UNREAD_RETENTION_DAYS",
)

# Supplied explicitly so the assertions do not depend on a developer's .env.
_REQUIRED_SETTINGS: dict[str, Any] = {
    "ENVIRONMENT": "local",
    "SECRET_KEY": "test-secret",
    "EMAIL_TEST_USER": "test@example.com",
    "FIRST_SUPERUSER_USERNAME": "admin",
    "FIRST_SUPERUSER_EMAIL": "admin@example.com",
    "FIRST_SUPERUSER_PASSWORD": "test-password",
    "USERS_OPEN_REGISTRATION": False,
    "POSTGRES_SERVER": "localhost",
    "POSTGRES_USER": "postgres",
    "POSTGRES_PASSWORD": "postgres",
    "POSTGRES_DB": "fallout_db",
    "REDIS_HOST": "localhost",
    "REDIS_PORT": "6379",
}


def _settings_with_documented_defaults(**overrides: Any) -> Settings:
    defaults = {name: Settings.model_fields[name].default for name in _BUDGET_FIELDS}
    return Settings(_env_file=None, **{**_REQUIRED_SETTINGS, **defaults, **overrides})


def test_default_connection_budget_keeps_headroom() -> None:
    settings = _settings_with_documented_defaults()

    assert settings.api_pool_connections == 15
    assert settings.task_pool_connections == 48
    assert settings.peak_database_connections == 66
    assert settings.POSTGRES_MAX_CONNECTIONS - settings.peak_database_connections == 34


def test_production_worker_pool_size_keeps_headroom() -> None:
    settings = _settings_with_documented_defaults(DRAMATIQ_PROCESSES=3, TASK_DB_POOL_SIZE=3)

    assert settings.task_pool_connections == 72
    assert settings.peak_database_connections == 90
    assert settings.POSTGRES_MAX_CONNECTIONS - settings.peak_database_connections == 10


def test_third_worker_process_needs_the_smaller_pool() -> None:
    with pytest.raises(ValidationError, match="connection budget"):
        _settings_with_documented_defaults(DRAMATIQ_PROCESSES=3, TASK_DB_POOL_SIZE=4)


def test_worker_process_increase_is_rejected() -> None:
    with pytest.raises(ValidationError, match="connection budget"):
        _settings_with_documented_defaults(DRAMATIQ_PROCESSES=6)


def test_api_process_increase_is_rejected() -> None:
    with pytest.raises(ValidationError, match="connection budget"):
        _settings_with_documented_defaults(WEB_CONCURRENCY=5)


def test_peak_equal_to_limit_is_rejected() -> None:
    with pytest.raises(ValidationError, match="connection budget"):
        _settings_with_documented_defaults(POSTGRES_MAX_CONNECTIONS=66)


def test_peak_one_below_limit_is_accepted() -> None:
    settings = _settings_with_documented_defaults(POSTGRES_MAX_CONNECTIONS=67)

    assert settings.peak_database_connections == 66


def test_unread_notification_retention_cannot_be_shorter_than_read() -> None:
    with pytest.raises(ValidationError, match="NOTIFICATION_UNREAD_RETENTION_DAYS"):
        _settings_with_documented_defaults(
            NOTIFICATION_READ_RETENTION_DAYS=90,
            NOTIFICATION_UNREAD_RETENTION_DAYS=30,
        )


@pytest.mark.parametrize("limit", [0, 15, 16])
def test_api_session_cap_requires_pool_headroom(limit: int) -> None:
    with pytest.raises(ValidationError):
        _settings_with_documented_defaults(API_DB_SESSION_CONCURRENCY=limit)


def test_api_session_cap_can_be_tuned_with_pool() -> None:
    settings = _settings_with_documented_defaults(
        API_DB_POOL_SIZE=3, API_DB_MAX_OVERFLOW=0, API_DB_SESSION_CONCURRENCY=2
    )
    assert settings.API_DB_SESSION_CONCURRENCY == 2


@pytest.mark.parametrize("timeout", [0, -1, float("inf"), float("nan")])
def test_api_pool_timeout_must_be_positive_and_finite(timeout: float) -> None:
    with pytest.raises(ValidationError):
        _settings_with_documented_defaults(API_DB_POOL_TIMEOUT=timeout)
