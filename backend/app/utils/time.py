"""Application clock and game-specific deadline handling."""

from datetime import datetime, timedelta

from evillab_kit import as_naive_utc, as_utc, utcnow

__all__ = ["as_naive_utc", "as_utc", "shift_deadline_window", "utcnow"]


def shift_deadline_window(
    started_at: datetime, ends_at: datetime, *, paused: timedelta, resumed_at: datetime
) -> tuple[datetime, datetime]:
    """Defer a start/deadline pair by the paused span its game clock skipped.

    Clipped at ``resumed_at`` so a session begun inside the pause keeps zero elapsed.
    """
    shift = max(timedelta(0), min(paused, resumed_at - started_at))
    return started_at + shift, ends_at + shift
