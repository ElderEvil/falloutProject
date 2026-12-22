"""RustFS blob storage, constructed once per process."""

import logging
from functools import lru_cache

from .rustfs_adapter import RustFSAdapter

logger = logging.getLogger(__name__)


@lru_cache
def get_storage_client() -> RustFSAdapter | None:
    """Cached RustFS adapter, or None when it fails to initialise."""
    try:
        return RustFSAdapter()
    except Exception:
        logger.exception("Failed to initialize RustFS")
        return None


__all__ = ["get_storage_client"]
