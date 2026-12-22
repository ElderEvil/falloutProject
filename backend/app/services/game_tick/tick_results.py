"""Internal result shapes for tick phases.

These are working contracts between tick collaborators, not wire schemas:
every field is optional (error keys appear only on failure paths) so assembly
code can build results incrementally. ``ty`` checks every key read and write;
tests keep subscripting unchanged.
"""

from typing import Any, TypedDict


class ExplorationStats(TypedDict, total=False):
    active_count: int
    events_generated: int
    returning: int
    completed: int
    error: str


class WorkXpStats(TypedDict, total=False):
    xp_awarded: int
    leveled_up: int


class DwellersStats(TypedDict, total=False):
    health_updated: int
    leveled_up: int
    xp_awarded: int
    deaths: int
    deprived: int
    exit_requests_raised: int


class ApprenticeStats(TypedDict, total=False):
    active_count: int
    stats_awarded: int


class TrainingStats(TypedDict, total=False):
    sessions_updated: int
    completed: int
    active_count: int
    error: str


class SeekingStats(TypedDict, total=False):
    moved: int
    skipped_no_capacity: int
    skipped_cooldown: int


class CraftingStats(TypedDict, total=False):
    completed: int


class EventsStats(TypedDict, total=False):
    triggered: int
    events: list[dict[str, Any]]


class NeglectStats(TypedDict):
    """One tick of the petition deadline: cases counted, cases soured, cases cleared."""

    ignored: int
    soured: int
    cleared: int


class RelationshipsStats(TypedDict, total=False):
    relationships_updated: int
    social_events: int
    social_events_swept: int
    neglect: NeglectStats


class PregnancyStats(TypedDict, total=False):
    conceptions: int
    births: int


class AgeStats(TypedDict, total=False):
    children_aged: int


class BreedingStats(TypedDict, total=False):
    relationships_updated: int
    conceptions: int
    births: int
    children_aged: int
    adoptions: int
    neglect: NeglectStats


class ResourcesStats(TypedDict, total=False):
    power: float
    food: float
    water: float
    events: dict[str, Any]
    error: str


class RadioStats(TypedDict, total=False):
    recruited: int
    raids: int
    error: str


class ArenaEventStats(TypedDict):
    created_at: str | None
    id: str
    round_seq: int
    kind: str
    actor_id: str | None
    action: dict | None
    message: str


class ArenaRoomStats(TypedDict):
    room_id: str
    fight_started: bool
    match_done: bool
    events: list[ArenaEventStats]


class ArenaStats(TypedDict, total=False):
    rooms: list[ArenaRoomStats]
    error: str


class DwellerTickSnapshot(TypedDict):
    """Authoritative post-tick dweller state carried in the SSE payload."""

    id: str
    health: int
    max_health: int
    radiation: int
    happiness: int
    level: int
    experience: int
    status: str
    room_id: str | None
    is_dead: bool
    is_pregnant: bool
    effective_max_health: int


class TickUpdates(TypedDict, total=False):
    arena: ArenaStats
    resources: ResourcesStats
    dweller_snapshot: list[DwellerTickSnapshot]
    explorations: ExplorationStats
    dwellers: DwellersStats
    apprenticeships: ApprenticeStats
    training: TrainingStats
    crafting: CraftingStats
    storage: dict[str, int]
    seeking: SeekingStats
    happiness: dict[str, Any]
    breeding: BreedingStats
    events: EventsStats
    radio: RadioStats
    #: Whether Vault 99 or 66 held a vote this tick.
    election: bool


class VaultTickResult(TypedDict, total=False):
    vault_id: str
    seconds_passed: int
    updates: TickUpdates
    status: str


class GameTickResult(TypedDict, total=False):
    vaults_processed: int
    vaults_skipped: int
    errors: int
    total_time: float
