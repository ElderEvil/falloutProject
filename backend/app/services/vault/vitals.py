"""Vault vitals history: bucketed resource/happiness samples on the game state row.

The series lives in ``GameState.vitals_samples`` (a JSON array) instead of its own
table: one reading per 5 game-minutes, bounded to a day, is only ever read as a
whole and never queried per-row.
"""

from uuid import UUID

from sqlmodel.ext.asyncio.session import AsyncSession

from app.crud import game_state_crud
from app.crud import vault as vault_crud
from app.models.game_state import GameState
from app.models.vault import Vault
from app.schemas.system import VaultVitalsHistoryResponse, VaultVitalsSample
from app.utils.time import utcnow

SAMPLE_BUCKET_SECONDS = 300  # 5 game-minutes
MAX_SAMPLES = 288  # 24h at that bucket


def build_sample(vault: Vault, total_game_time: int) -> dict:
    """Build one readable vitals reading; ints only keep the array compact."""
    return {
        "game_time": int(total_game_time),
        "sampled_at": int(utcnow().timestamp()),
        "power": int(vault.power),
        "power_max": int(vault.power_max),
        "food": int(vault.food),
        "food_max": int(vault.food_max),
        "water": int(vault.water),
        "water_max": int(vault.water_max),
        "happiness": int(vault.happiness),
        "caps": int(vault.bottle_caps),
    }


def should_sample(samples: list[dict], total_game_time: int) -> bool:
    """True when the current 5 game-minute bucket has no sample yet."""
    if not samples:
        return True
    last = samples[-1]
    if not isinstance(last, dict) or not isinstance(last.get("game_time"), int):
        return True
    return total_game_time // SAMPLE_BUCKET_SECONDS != last["game_time"] // SAMPLE_BUCKET_SECONDS


def append_sample(samples: list[dict], sample: dict) -> list[dict]:
    """Return a new bounded list; the tracked JSON value is never mutated in place."""
    return [*samples, sample][-MAX_SAMPLES:]


def read_history(samples: list[dict], window_seconds: int) -> list[dict]:
    """Return valid samples inside (latest - window, latest], oldest first."""
    stamped: list[tuple[int, dict]] = []
    for sample in samples:
        game_time = _game_time(sample) if isinstance(sample, dict) else None
        if game_time is not None:
            stamped.append((game_time, sample))
    if not stamped:
        return []
    latest = max(game_time for game_time, _ in stamped)
    return [sample for game_time, sample in sorted(stamped) if latest - window_seconds < game_time <= latest]


async def record_sample(db_session: AsyncSession, vault_id: UUID, game_state: GameState) -> bool:
    """Persist one sample for the current bucket; a no-op inside an already sampled bucket."""
    samples = game_state.vitals_samples or []
    if not should_sample(samples, game_state.total_game_time):
        return False

    vault = await vault_crud.get(db_session, vault_id)
    game_state.vitals_samples = append_sample(samples, build_sample(vault, game_state.total_game_time))
    db_session.add(game_state)
    await db_session.commit()
    return True


async def get_history(db_session: AsyncSession, vault_id: UUID, window_hours: int) -> VaultVitalsHistoryResponse:
    """Read the series a client asked for; a vault that never ticked reads as empty.

    Deliberately a read: the endpoint must not materialise a game state row just
    because someone opened a chart.
    """
    game_state = await game_state_crud.get_by_vault_id(db_session, vault_id)
    window_seconds = window_hours * 3600
    samples = read_history(game_state.vitals_samples or [], window_seconds) if game_state else []

    return VaultVitalsHistoryResponse(
        bucket_seconds=SAMPLE_BUCKET_SECONDS,
        window_seconds=window_seconds,
        samples=[VaultVitalsSample(**sample) for sample in samples],
    )


def _game_time(sample: dict) -> int | None:
    """Return the sample's game time, or None when the entry is malformed/legacy."""
    value = sample.get("game_time")
    return value if isinstance(value, int) and not isinstance(value, bool) else None
