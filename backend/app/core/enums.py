"""Shared game-world enums (StrEnum) used across models, schemas, and services."""

from enum import StrEnum


class ExpeditionSceneId(StrEnum):
    DESERT_HIGHWAY = "desert_highway"
    SUPERMARKET_INTERIOR = "supermarket_interior"
    SUBWAY_STATION = "subway_station"
    AMUSEMENT_PARK = "amusement_park"
    ARCTIC_RESEARCH_STATION = "arctic_research_station"
    GLOOMWATER_BOG = "gloomwater_bog"
    GLOOMWATER_BOG_NIGHT = "gloomwater_bog_night"
    OUTSKIRTS_INTERCHANGE = "outskirts_interchange"
    RED_ROCKET = "red_rocket"
    RAIDER_TOLLBOOTH = "raider_tollbooth"
    CAMP_SITE = "campsite"


class CaseInsensitiveEnum(StrEnum):
    @classmethod
    def _missing_(cls, value: object):
        if not isinstance(value, str):
            return None
        for member in cls:
            if member.lower() == value.lower():
                return member
        return None


class RadioModeEnum(StrEnum):
    RECRUITMENT = "recruitment"
    HAPPINESS = "happiness"


class VaultModeEnum(CaseInsensitiveEnum):
    """Per-vault difficulty mode, chosen at creation and immutable afterwards.

    SURVIVAL makes every death permanent (immediate memorial, no caps revival window).
    Stored as a plain string column.
    """

    STANDARD = "standard"
    SURVIVAL = "survival"


class DwellerStatusEnum(CaseInsensitiveEnum):
    IDLE = "idle"
    WORKING = "working"
    EXPLORING = "exploring"
    QUESTING = "questing"
    TRAINING = "training"
    RESTING = "resting"
    FIGHTING = "fighting"
    RAIDING = "raiding"
    DEAD = "dead"


#: Statuses that place a dweller outside the vault for assignment/travel purposes.
AWAY_STATUSES: frozenset[DwellerStatusEnum] = frozenset(
    {DwellerStatusEnum.EXPLORING, DwellerStatusEnum.QUESTING, DwellerStatusEnum.RAIDING}
)


class DwellerRosterFocus(CaseInsensitiveEnum):
    """Wire-only roster attention filters; not a persisted database enum."""

    LOW_HAPPINESS = "low_happiness"
    NEEDS_CARE = "needs_care"


class DeathCauseEnum(CaseInsensitiveEnum):
    HEALTH = "health"
    RADIATION = "radiation"
    INCIDENT = "incident"
    EXPLORATION = "exploration"
    COMBAT = "combat"
    EXILE = "exile"


class LifecycleEnum(CaseInsensitiveEnum):
    """Canonical dweller lifecycle — exactly one, independent of availability.

    WASTELAND is a living unaffiliated person, not a journey; a departure is not a death and
    must never surface in the graveyard. is_dead/is_permanently_dead are compatibility projections.
    """

    ALIVE = "alive"
    DEAD_REVIVABLE = "dead_revivable"
    DEAD_PERMANENT = "dead_permanent"
    WASTELAND = "wasteland"


class AvailabilityEnum(CaseInsensitiveEnum):
    """Canonical availability — where a person exists, not a death; exactly one, enforced by the application.

    Death metadata exists only for DEAD_PERMANENT; soft deletion and paid sales are not deaths.
    ARCHIVE is retired content; DEPARTURE is a private living departure.
    """

    VAULT = "vault"
    DEPARTURE = "departure"
    POOL = "pool"
    MARKET = "market"
    ARCHIVE = "archive"


class ContentProvenanceEnum(CaseInsensitiveEnum):
    """Who authored a person's identity content, for safe cross-vault reuse.

    Stored as VARCHAR, not a PostgreSQL enum; only system-authored or curated content may be
    reused. None means unknown provenance (defaults to private departure).
    """

    CURATED = "curated"
    GENERATED = "generated"
    PLAYER_EDITED = "player_edited"


class RarityEnum(CaseInsensitiveEnum):
    COMMON = "common"
    RARE = "rare"
    LEGENDARY = "legendary"


class ExpeditionRunStatus(StrEnum):
    """Status of one expedition-site attempt."""

    IN_ROOM = "in_room"
    RETREATED = "retreated"
    CLEARED = "cleared"
    DEFEATED = "defeated"
    DIED = "died"


class ObjectiveCategoryEnum(CaseInsensitiveEnum):
    DAILY = "daily"
    WEEKLY = "weekly"
    ACHIEVEMENT = "achievement"
    STARTER = "starter"


class WorldEventStatus(StrEnum):
    """Lifecycle of a server-wide co-op world event."""

    SCHEDULED = "SCHEDULED"
    ACTIVE = "ACTIVE"
    COMPLETED = "COMPLETED"
    EXPIRED = "EXPIRED"


class PvpDuelStatus(StrEnum):
    """Lifecycle of a cross-vault exhibition duel; stored as VARCHAR, not a PG enum.

    No DECLINED: a defender who does not want the fight ignores it and it expires.
    """

    OPEN = "OPEN"
    ACCEPTED = "ACCEPTED"
    CANCELLED = "CANCELLED"
    EXPIRED = "EXPIRED"


class RaidStatus(StrEnum):
    """Lifecycle of a war raid; VARCHAR-backed, so no PG enum migration."""

    TRAVELLING = "TRAVELLING"
    RESOLVED = "RESOLVED"


class VaultRelationStatus(StrEnum):
    """A vault pair's diplomatic state; stored as VARCHAR, not a PG enum.

    EMBARGO is a modifier on the pair, not a rung on this ladder.
    """

    UNMET = "UNMET"
    CONTACT = "CONTACT"
    CEASEFIRE = "CEASEFIRE"
    ACCORD = "ACCORD"
    COMPACT = "COMPACT"
    WAR = "WAR"


class DiplomaticFilingKind(StrEnum):
    """The filings the Envoy Terminal accepts, one active per pair per direction."""

    HAIL = "HAIL"
    CEASEFIRE = "CEASEFIRE"
    ACCORD = "ACCORD"
    COMPACT = "COMPACT"
    DEMAND = "DEMAND"
    EMBARGO = "EMBARGO"
    DECLARATION = "DECLARATION"


class DiplomaticFilingStatus(StrEnum):
    """Lifecycle of a filing: it waits, is answered, or lapses unfiled."""

    PENDING = "PENDING"
    ACCEPTED = "ACCEPTED"
    REFUSED = "REFUSED"
    VOID = "VOID"
    EXPIRED = "EXPIRED"


class SPECIALEnum(CaseInsensitiveEnum):
    STRENGTH = "strength"
    PERCEPTION = "perception"
    ENDURANCE = "endurance"
    CHARISMA = "charisma"
    INTELLIGENCE = "intelligence"
    AGILITY = "agility"
    LUCK = "luck"


#: Canonical SPECIAL attribute names in S.P.E.C.I.A.L. order.
SPECIAL_STATS: tuple[str, ...] = tuple(stat.value for stat in SPECIALEnum)

#: SPECIAL member -> canonical lowercase attribute name (single source of truth).
STAT_BY_SPECIAL: dict[SPECIALEnum, str] = {stat: stat.value for stat in SPECIALEnum}

#: Single-letter S.P.E.C.I.A.L. initial -> canonical lowercase attribute name.
STAT_BY_LETTER: dict[str, str] = {stat.name[0]: stat.value for stat in SPECIALEnum}


class GenderEnum(CaseInsensitiveEnum):
    MALE = "male"
    FEMALE = "female"


class AgeGroupEnum(CaseInsensitiveEnum):
    CHILD = "child"
    TEEN = "teen"
    ADULT = "adult"
    ELDER = "elder"


#: Grown-up age groups for work, combat, exploration and auto-assignment.
#: Breeding stays ADULT-only; prefer this set over `== ADULT` so a new
#: adult-tier group is never silently locked out of a gameplay gate.
ADULT_AGE_GROUPS: frozenset[AgeGroupEnum] = frozenset({AgeGroupEnum.ADULT, AgeGroupEnum.ELDER})


class RelationshipTypeEnum(CaseInsensitiveEnum):
    ACQUAINTANCE = "acquaintance"
    FRIEND = "friend"
    ROMANTIC = "romantic"
    PARTNER = "partner"
    MARRIED = "MARRIED"
    RIVAL = "rival"
    EX = "ex"


PARTNER_LINKED_STAGES: frozenset[RelationshipTypeEnum] = frozenset(
    {RelationshipTypeEnum.PARTNER, RelationshipTypeEnum.MARRIED}
)


class PregnancyStatusEnum(CaseInsensitiveEnum):
    PREGNANT = "pregnant"
    DELIVERED = "delivered"
    MISCARRIED = "miscarried"


class RaceEnum(CaseInsensitiveEnum):
    HUMAN = "human"
    GHOUL = "ghoul"
    SUPER_MUTANT = "super_mutant"
    SYNTH = "synth"


class FactionEnum(CaseInsensitiveEnum):
    NONE = "none"
    VAULT_DWELLER = "vault_dweller"
    BROTHERHOOD_OF_STEEL = "brotherhood_of_steel"
    ENCLAVE = "enclave"
    MINUTEMEN = "minutemen"
    RAIDERS = "raiders"
    SUPER_MUTANT_TRIBE = "super_mutant_tribe"
    CHILDREN_OF_ATOM = "children_of_atom"
    THE_INSTITUTE = "the_institute"
    RAILROAD = "railroad"
    NCR = "ncr"
    CAESARS_LEGION = "caesars_legion"


class SynthTypeEnum(CaseInsensitiveEnum):
    GEN_1 = "gen_1"
    GEN_2 = "gen_2"
    GEN_3 = "gen_3"


class GhoulFeralnessEnum(CaseInsensitiveEnum):
    SANE = "sane"
    WILD = "wild"
    FERAL = "feral"


class SuperMutantMutationEnum(CaseInsensitiveEnum):
    MILD = "mild"
    AVERAGE = "average"
    BEHEMOTH = "behemoth"


class ItemTypeEnum(CaseInsensitiveEnum):
    MISC = "misc"
    WEAPON = "weapon"
    OUTFIT = "outfit"
    JUNK = "junk"
    CONSUMABLE = "consumable"
    LUNCHBOX = "lunchbox"
    PET_CARRIER = "pet_carrier"
    PET = "pet"
    DWELLER = "dweller"


class JunkTypeEnum(CaseInsensitiveEnum):
    CIRCUITRY = "circuitry"
    LEATHER = "leather"
    ADHESIVE = "adhesive"
    CLOTH = "cloth"
    SCIENCE = "science"
    STEEL = "steel"
    VALUABLES = "valuables"


class OutfitTypeEnum(CaseInsensitiveEnum):
    COMMON = "common_outfit"
    RARE = "rare_outfit"
    LEGENDARY = "legendary_outfit"
    POWER_ARMOR = "power_armor"
    TIERED = "tiered_outfit"


class RoomActionEnum(CaseInsensitiveEnum):
    BUILD = "build"
    UPGRADE = "upgrade"
    DESTROY = "destroy"


class RoomTypeEnum(CaseInsensitiveEnum):
    CAPACITY = "capacity"
    CRAFTING = "crafting"
    MISC = "misc."
    PRODUCTION = "production"
    QUESTS = "quests"
    THEME = "theme"
    TRAINING = "training"
    ARENA = "arena"
    RESPONSE = "response"


class ArenaMode(CaseInsensitiveEnum):
    DUEL = "duel"
    BRAWL = "brawl"
    TRAINING = "training"
    HUNT = "hunt"


class CombatZoneStance(StrEnum):
    """A party's command for the next Combat Zone micro-round."""

    AGGRESSIVE = "aggressive"
    DEFENSIVE = "defensive"
    FOCUS = "focus"
    RETREAT = "retreat"


class CombatZonePartyStatus(StrEnum):
    """Where a Combat Zone party is in the send → match → return lifecycle."""

    TRAVELING = "traveling"
    QUEUED = "queued"
    IN_MATCH = "in_match"
    RETURNING = "returning"
    HOME = "home"


class CombatZoneMatchStatus(StrEnum):
    """A live match is resolved by the 2 s Combat Zone actor until terminal."""

    ACTIVE = "active"
    FINISHED = "finished"


class WeaponTypeEnum(CaseInsensitiveEnum):
    MELEE = "melee"
    GUN = "gun"
    ENERGY = "energy"
    HEAVY = "heavy"


class WeaponSubtypeEnum(CaseInsensitiveEnum):
    BLUNT = "blunt"
    EDGED = "edged"
    POINTED = "pointed"
    PISTOL = "pistol"
    RIFLE = "rifle"
    SHOTGUN = "shotgun"
    AUTOMATIC = "automatic"
    EXPLOSIVE = "explosive"
    FLAMER = "flamer"


class AIModelType(CaseInsensitiveEnum):
    CHATGPT = "ChatGPT"
    DALLE = "DALL-E"
    OTHER = "Other"


class ObjectiveKindEnum(StrEnum):
    ANY = "Any"
    ASSIGN = "assign"
    COLLECT = "collect"


class PlaceKindEnum(StrEnum):
    """Canonical world-registry entry kind, used as the PostgreSQL `placekind` type."""

    PLACE = "place"
    VAULT = "vault"


class LocationTypeEnum(StrEnum):
    """Type of wasteland location — per-vault fog classification."""

    ORIGIN = "origin"
    VISITED = "visited"
    DISCOVERY = "discovery"
    HOME_VAULT = "home_vault"


class DwellerLocationRelationEnum(StrEnum):
    """How a dweller relates to a world location."""

    ORIGIN = "origin"
    VISITED = "visited"


class HazardTeam(CaseInsensitiveEnum):
    """A standing hazard-response team a dweller earns a place on.

    Membership is earned by fighting incidents of the team's hazard, never assigned (type
    mapping in models/incident.py, rule in services/hazard_team_service.py).
    """

    FIRE = "fire"
    RADIATION = "radiation"


class DamageChannel(StrEnum):
    """Damage channel a dweller can reduce; each channel has its own source set, resolved once
    per dweller per channel by utils/damage_reductions.py.
    """

    PHYSICAL = "physical"
    FIRE = "fire"
    RADIATION = "radiation"


STATE_OF_BEING_TYPE = GhoulFeralnessEnum | SuperMutantMutationEnum | SynthTypeEnum


class OAuthProviderEnum(StrEnum):
    """External identity providers supported by the sign-in flow."""

    GOOGLE = "google"
    GITHUB = "github"


class CraftingOrderStatus(StrEnum):
    """Lifecycle of a workshop order."""

    ACTIVE = "active"
    COMPLETED = "completed"
    COLLECTED = "collected"
    CANCELLED = "cancelled"


class ExplorationStatus(StrEnum):
    """Status of a wasteland exploration."""

    ACTIVE = "active"
    RETURNING = "returning"
    COMPLETED = "completed"
    RECALLED = "recalled"


class ExplorationPurpose(StrEnum):
    """What a targeted run is for: clearing a site, or trading with a settlement (issue 1493)."""

    CLEAR = "clear"
    TRADE = "trade"


class IncidentType(StrEnum):
    """Types of incidents that can occur in the vault."""

    RAIDER_ATTACK = "raider_attack"
    RADROACH_INFESTATION = "radroach_infestation"
    MOLE_RAT_ATTACK = "mole_rat_attack"
    DEATHCLAW_ATTACK = "deathclaw_attack"
    FERAL_GHOUL_ATTACK = "feral_ghoul_attack"
    RADSCORPION_ATTACK = "radscorpion_attack"
    FIRE = "fire"


class IncidentStatus(StrEnum):
    """Status of an incident."""

    ACTIVE = "active"
    SPREADING = "spreading"
    RESOLVED = "resolved"
    FAILED = "failed"


class IncidentFamily(StrEnum):
    """Operational family used to present an incident truthfully."""

    HAZARD = "hazard"
    INFESTATION = "infestation"
    INTRUSION = "intrusion"


class IncidentObjective(StrEnum):
    """The single action outcome the player is working toward."""

    CONTAIN = "contain"
    DEFEAT = "defeat"


class NotificationType(StrEnum):
    """Types of notifications"""

    EXPLORATION_UPDATE = "exploration_update"  # Found item, low health, etc.
    EXPLORATION_COMPLETE = "exploration_complete"
    LEVEL_UP = "level_up"
    TRAINING_COMPLETE = "training_complete"
    TRAINING_STARTED = "training_started"

    CRAFTING_COMPLETE = "crafting_complete"
    RECIPE_UNLOCKED = "recipe_unlocked"

    COLLECTIBLE_FOUND = "collectible_found"

    STORAGE_ITEM_DEGRADED = "storage_item_degraded"
    STORAGE_ITEM_UPGRADED = "storage_item_upgraded"

    RELATIONSHIP_FORMED = "relationship_formed"
    PETITION_OPENED = "petition_opened"
    PREGNANCY_DETECTED = "pregnancy_detected"
    BABY_BORN = "baby_born"

    COMBAT_STARTED = "combat_started"
    COMBAT_VICTORY = "combat_victory"
    COMBAT_DEFEAT = "combat_defeat"
    ARENA_MORALE_BOOST = "arena_morale_boost"
    DWELLER_INJURED = "dweller_injured"
    DWELLER_DIED = "dweller_died"

    DWELLER_EXIT_REQUESTED = "dweller_exit_requested"

    HAZARD_TEAM_JOINED = "hazard_team_joined"

    RESOURCE_LOW = "resource_low"
    RESOURCE_CRITICAL = "resource_critical"
    POWER_OUTAGE = "power_outage"

    RUSH_SUCCEEDED = "rush_succeeded"
    RUSH_FAILED = "rush_failed"

    QUEST_COMPLETE = "quest_complete"
    OBJECTIVE_COMPLETED = "objective_completed"
    OBJECTIVES_REFRESHED = "objectives_refreshed"
    ROOM_UNLOCKED = "room_unlocked"
    ACHIEVEMENT_UNLOCKED = "achievement_unlocked"
    RADIO_NEW_DWELLER = "radio_new_dweller"
    RADIO_AUTO_SWITCHED_TO_HAPPINESS = "radio_auto_switched_to_happiness"
    MAP_REGISTRATION_FAILED = "map_registration_failed"

    LOCATION_CLEARED = "location_cleared"
    LOCATION_READY = "location_ready"
    WORLD_EVENT_COMPLETED = "world_event_completed"


class NotificationPriority(StrEnum):
    INFO = "info"  # FYI, dismissible
    NORMAL = "normal"  # Standard notification
    HIGH = "high"  # Important, deserves attention
    URGENT = "urgent"  # Critical, needs immediate action


class QuestType(StrEnum):
    MAIN = "main"
    SIDE = "side"
    DAILY = "daily"
    EVENT = "event"
    REPEATABLE = "repeatable"


class RequirementType(StrEnum):
    LEVEL = "level"
    ITEM = "item"
    ROOM = "room"
    DWELLER_COUNT = "dweller_count"
    QUEST_COMPLETED = "quest_completed"
    ATTACK = "attack"
    STAT = "stat"


class EncounterBand(StrEnum):
    """Danger-band outcome for map clearance."""

    CLEAN = "clean"
    COSTLY = "costly"
    REPELLED = "repelled"


class RewardType(StrEnum):
    CAPS = "caps"
    ITEM = "item"
    DWELLER = "dweller"
    RESOURCE = "resource"
    EXPERIENCE = "experience"
    STIMPAK = "stimpak"
    RADAWAY = "radaway"
    LUNCHBOX = "lunchbox"


class TrainingStatus(StrEnum):
    """Status of a training session."""

    ACTIVE = "active"
    COMPLETED = "completed"
    CANCELLED = "cancelled"
