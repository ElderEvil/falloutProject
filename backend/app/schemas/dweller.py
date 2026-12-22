from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, Field, computed_field, model_validator
from sqlmodel import SQLModel
from sqlmodel.main import SQLModelConfig

from app.core.enums import (
    STAT_BY_LETTER,
    STATE_OF_BEING_TYPE,
    AgeGroupEnum,
    AvailabilityEnum,
    DeathCauseEnum,
    DwellerRosterFocus,
    DwellerStatusEnum,
    FactionEnum,
    GenderEnum,
    LifecycleEnum,
    RaceEnum,
    RarityEnum,
    RelationshipTypeEnum,
    SPECIALEnum,
    WeaponSubtypeEnum,
    WeaponTypeEnum,
)
from app.models.dweller import DwellerBase
from app.options.factions import FactionOption, faction_restrictions
from app.options.identity_modifiers import identity_modifiers_for
from app.options.pet_modifiers import pet_effect_for_name
from app.options.races import RaceOption
from app.schemas.outfit import OutfitRead
from app.schemas.pet import PetRead
from app.schemas.room import RoomRead
from app.schemas.vault import VaultRead
from app.schemas.weapon import WeaponRead
from app.utils.dweller_assets import is_default_dweller_image
from app.utils.partial import optional
from app.utils.places import normalize_place_name
from app.utils.serialize_types import OptionalUTCDateTimeJSON, UTCDateTimeJSON

LETTER_TO_STAT = STAT_BY_LETTER

STATS_RANGE_BY_RARITY = {
    RarityEnum.COMMON: (1, 3),
    RarityEnum.RARE: (3, 6),
    RarityEnum.LEGENDARY: (6, 10),
}


class DwellerRosterFilters(BaseModel):
    """Roster identity filters/sort, shared by endpoint and service so filters cannot drift apart."""

    status: DwellerStatusEnum | None = None
    focus: DwellerRosterFocus | None = None
    age_group: AgeGroupEnum | None = None
    gender: GenderEnum | None = None
    rarity: RarityEnum | None = None
    search: str | None = None
    race: RaceEnum | None = None
    faction: FactionEnum | None = None
    sort_by: str = "created_at"
    order: str = "desc"


class DwellerCreateWithoutVaultID(DwellerBase):
    weapon: str | None = Field(default=None, max_length=32)
    outfit: str | None = Field(default=None, max_length=32)
    visual_attributes: dict | None = Field(default=None)

    model_config = SQLModelConfig(use_enum_values=True)


class DwellerCreate(DwellerCreateWithoutVaultID):
    vault_id: UUID


class DwellerVisualAttributes(BaseModel):
    """User + AI visual fields; all optional — only populated fields land in the JSONB column."""

    race: RaceEnum | None = None
    faction: FactionEnum | None = None

    height: str | None = Field(None, description="Height: tall, average, short")
    build: str | None = Field(None, description="Build: slim, athletic, muscular, stocky, average, overweight")
    skin_tone: str | None = None
    eye_color: str | None = None
    age: int | None = Field(default=None, ge=18, le=80, description="Only for humans")
    state_of_being: STATE_OF_BEING_TYPE | None = Field(
        None, description="For non-humans: ghoul feralness, super mutant mutation, synth type"
    )
    progression: int | None = Field(
        None, ge=0, description="Monotonic state-of-being exposure toward the race ladder's next step"
    )

    appearance: str | None = Field(None, description="Appearance: attractive, cute, average, unattractive")
    hair_style: str | None = Field(None, description="Hair style: short, long, curly, straight, wavy, bald")
    hair_color: str | None = None
    facial_hair: str | None = None
    makeup: str | None = None
    expression: str | None = None
    headgear: str | None = None
    distinguishing_features: list[str] | None = Field(
        None,
        description=(
            "Distinguishing features: scar, tattoo, mole, freckles, birthmark, piercing, eyepatch, prosthetic limb"
        ),
    )
    clothing_style: str | None = Field(None, description="Clothing style: casual, military, formal, rugged, eclectic")

    accessory: str | None = None
    object_held: str | None = None

    pose: str | None = None
    background: str | None = None

    voice_line_text: str | None = None
    voice_line_url: str | None = Field(default=None, max_length=500)

    @model_validator(mode="before")
    @classmethod
    def normalize_provider_scalar_lists(cls, data: object) -> object:
        """Accept singleton scalar lists emitted by some local structured-output models."""
        if not isinstance(data, dict):
            return data

        normalized = {
            field: value[0]
            if field != "distinguishing_features" and isinstance(value, list) and len(value) == 1
            else value
            for field, value in data.items()
        }
        age = normalized.get("age")
        if isinstance(age, str) and age.removesuffix("s").isdigit():
            normalized["age"] = int(age.removesuffix("s"))
        return normalized

    @model_validator(mode="after")
    def validate_identity_combination(self) -> "DwellerVisualAttributes":
        """Reject race/faction pairs that the canonical options data excludes."""
        if self.race is None or self.faction is None:
            return self
        race = RaceOption(self.race)
        faction = FactionOption(self.faction)
        if faction not in faction_restrictions[race]:
            raise ValueError(f"Faction '{faction.value}' is not valid for race '{race.value}'")
        return self

    model_config = SQLModelConfig(use_enum_values=True)


class DwellerTemplate(DwellerBase):
    """Curated dweller JSON template: persistable fields plus creation-only map metadata.

    origin_place/visited_places are not Dweller columns — callers pass them to
    bio_registration.register_bio_places. visual_attributes may be null (companions).
    """

    template_id: str = Field(min_length=2, max_length=64, pattern=r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
    origin_place: str = Field(min_length=1, max_length=64)
    visited_places: list[Annotated[str, Field(max_length=64)]] = Field(default_factory=list, max_length=4)
    weapon: str | None = Field(default=None, max_length=32)
    outfit: str | None = Field(default=None, max_length=32)
    visual_attributes: DwellerVisualAttributes | None = Field(default=None)

    @model_validator(mode="after")
    def _validate_template_places(self) -> "DwellerTemplate":
        """Enforce place invariants: trimmed, unique, origin-disjoint, capped."""
        if not self.origin_place.strip():
            raise ValueError("origin_place must not be blank")
        self.origin_place = self.origin_place.strip()
        self.visited_places = [place.strip() for place in self.visited_places if place.strip()]
        if len(self.visited_places) > 4:
            raise ValueError("visited_places must contain at most 4 places")
        origin_norm = normalize_place_name(self.origin_place)
        seen: set[str] = set()
        for place in self.visited_places:
            norm = normalize_place_name(place)
            if norm == origin_norm:
                raise ValueError(f"visited_places must not contain the origin place: {place}")
            if norm in seen:
                raise ValueError(f"visited_places contains duplicate place: {place}")
            seen.add(norm)
        return self

    def to_create_payload(self) -> tuple[DwellerCreateWithoutVaultID, str | None, list[str]]:
        """Return (payload, origin_place, visited_places); map metadata is excluded from the payload, not dropped."""
        origin = self.origin_place
        visited = list(self.visited_places)
        data = self.model_dump(exclude={"origin_place", "visited_places"})
        payload = DwellerCreateWithoutVaultID.model_validate(data)
        return payload, origin, visited

    model_config = SQLModelConfig(use_enum_values=True)


class DwellerIdentityOptions(BaseModel):
    """Canonical identity choices used by dweller creation and editing clients."""

    races: list[str]
    factions_by_race: dict[str, list[str]]
    states_by_race: dict[str, list[str]]


class DwellerAppearanceOptions(BaseModel):
    """Canonical appearance choices used by the appearance editor."""

    skin_tones_by_race: dict[str, list[str]]
    builds_by_race: dict[str, list[str]]
    haircuts_by_race: dict[str, list[str]]
    headgear_by_race: dict[str, list[str]]
    expressions: list[str]
    poses: list[str]
    backgrounds: list[str]
    heights: list[str]
    eye_colors: list[str]
    hair_colors: list[str]


# Backward-compatible alias for migration
DwellerVisualAttributesInput = DwellerVisualAttributes


class DwellerCreateCommonOverride(SQLModel):
    """Common random dweller overrides."""

    first_name: str | None = Field(default=None, min_length=2, max_length=32)
    last_name: str | None = Field(default=None, min_length=2, max_length=32)
    gender: GenderEnum | None = Field(default=None)
    special_boost: SPECIALEnum | None = Field(default=None)
    visual_attributes: DwellerVisualAttributesInput | None = Field(default=None)


DwellerRenameName = Annotated[
    str,
    Field(
        min_length=2,
        max_length=32,
        pattern=r"^[A-Za-zÀ-ÖØ-öø-ÿА-Яа-яЁё]+(?:[ '\-][A-Za-zÀ-ÖØ-öø-ÿА-Яа-яЁё]+)*$",
    ),
]


class DwellerRename(SQLModel):
    """Human names without emoji or symbol spam; omitted surnames stay unchanged."""

    first_name: DwellerRenameName
    last_name: DwellerRenameName | None = None


class BioAddendumRequest(SQLModel):
    """A durable, player-confirmed conversation detail to append to a biography."""

    text: str = Field(min_length=8, max_length=240)


class DwellerHealthRead(BaseModel):
    """Current health for a link to this vault's medical controls."""

    id: UUID
    display_name: str
    health: int
    effective_max_health: int


class DwellerReadLess(SQLModel):
    id: UUID
    first_name: str
    last_name: str | None
    thumbnail_url: str | None
    level: int
    health: int
    max_health: int
    radiation: int
    happiness: int
    room_id: UUID | None = None
    status: DwellerStatusEnum
    age_group: AgeGroupEnum
    gender: GenderEnum
    rarity: RarityEnum
    birth_date: OptionalUTCDateTimeJSON = None
    apprentice_stat: SPECIALEnum | None = None
    apprentice_started_at: OptionalUTCDateTimeJSON = None
    visual_attributes: DwellerVisualAttributes | None = None
    is_pregnant: bool = False
    outfit_name: str | None = None

    strength: int
    perception: int
    endurance: int
    charisma: int
    intelligence: int
    agility: int
    luck: int

    weapon_type: WeaponTypeEnum | None = None
    weapon_subtype: WeaponSubtypeEnum | None = None
    weapon_family: str | None = None
    combat_power: float | None = None
    pet: PetRead | None = Field(default=None, validation_alias="pet_loaded")
    partner_id: UUID | None = None
    parent_1_id: UUID | None = None
    parent_2_id: UUID | None = None

    model_config = SQLModelConfig(from_attributes=True)

    @computed_field
    @property
    def is_default_portrait(self) -> bool:
        return is_default_dweller_image(self.thumbnail_url)

    @computed_field
    @property
    def effective_max_health(self) -> int:
        """Maximum health available after radiation damage."""
        pet = getattr(self, "pet", None)
        pet_bonus = pet_effect_for_name(pet.name).max_health if pet is not None else 0
        return max(1, self.max_health + pet_bonus - max(0, self.radiation))


class IdentityModifiersRead(BaseModel):
    """Wire shape for a dweller's combined race and faction effects."""

    strength: int = 0
    perception: int = 0
    endurance: int = 0
    charisma: int = 0
    intelligence: int = 0
    agility: int = 0
    luck: int = 0
    radiation_immune: bool = False
    radiation_resist_pct: float = 0.0
    energy_weapon_damage_pct: float = 0.0
    melee_damage_pct: float = 0.0
    incident_response_pct: float = 0.0
    production_pct: float = 0.0


class DwellerRead(DwellerBase):
    id: UUID
    created_at: UTCDateTimeJSON
    updated_at: UTCDateTimeJSON
    visual_attributes: dict | None = Field(default=None)
    pet: PetRead | None = Field(default=None, validation_alias="pet_loaded")

    @computed_field
    @property
    def is_default_portrait(self) -> bool:
        return is_default_dweller_image(self.image_url)

    @computed_field
    @property
    def effective_max_health(self) -> int:
        """Maximum health available after radiation damage."""
        pet = getattr(self, "pet", None)
        pet_bonus = pet_effect_for_name(pet.name).max_health if pet is not None else 0
        return max(1, self.max_health + pet_bonus - max(0, self.radiation))

    @computed_field
    @property
    def identity_modifiers(self) -> IdentityModifiersRead:
        """Race and faction effects on this dweller, so clients can explain its effectiveness."""
        return IdentityModifiersRead.model_validate(identity_modifiers_for(self), from_attributes=True)


class DwellerReadWithRoomID(DwellerRead):
    room_id: UUID

    model_config = SQLModelConfig(from_attributes=True)


class DwellerReadFull(DwellerRead):
    room_id: UUID | None
    vault_id: UUID
    vault: VaultRead
    room: RoomRead | None
    weapon: WeaponRead | None
    outfit: OutfitRead | None
    # pet_loaded reads the ORM __dict__: a non-eager-loaded pet serializes as None instead of triggering lazy IO; CRUD
    # feeders eager-load it, this is the backstop.
    pet: PetRead | None = Field(default=None, validation_alias="pet_loaded")

    model_config = SQLModelConfig(from_attributes=True)


@optional()
class DwellerUpdate(DwellerBase):
    room_id: UUID | None = None
    visual_attributes: DwellerVisualAttributesInput | None = Field(default=None)
    # System-written: death passes None here to clear the finder's bobblehead bonus. Never set
    # from player input — DwellerUpdateRequest is the client-facing schema and omits it.
    collectible_bonus: dict[str, int] | None = None
    # Same rule for the permanent magazine boon; only the read path and death/recycle write it.
    magazine_boon: dict | None = None
    # Canonical state is system-written (death/expiry/revival); deliberately absent from DwellerUpdateRequest.
    lifecycle: LifecycleEnum | None = None
    availability: AvailabilityEnum | None = None


@optional()
class DwellerUpdateRequest(SQLModel):
    """The only dweller fields a player may write; game state (health, radiation,
    level, XP, happiness, supplies, status, death fields) is loop-produced and
    rejected via extra="forbid". System callers use DwellerUpdate internally.
    """

    first_name: str | None = Field(default=None, min_length=2, max_length=32)
    last_name: str | None = Field(default=None, max_length=32)
    bio: str | None = Field(default=None, max_length=2048)
    bio_entries: list[dict] | None = None
    visual_attributes: DwellerVisualAttributesInput | None = Field(default=None)
    image_url: str | None = Field(default=None, max_length=255)
    thumbnail_url: str | None = Field(default=None, max_length=255)
    # Room assignment only via the move endpoints/auto_assign; PUT may only unassign.
    room_id: Literal[None] | None = None  # ruff: ignore[redundant-none-literal]  # @optional() ORs None in; only null is accepted

    # Reject game-state writes loudly instead of silently dropping them.
    model_config = SQLModelConfig(extra="forbid")


class DwellerDeadRead(SQLModel):
    """Schema for dead dweller list items."""

    id: UUID
    first_name: str
    last_name: str | None
    level: int
    thumbnail_url: str | None
    death_timestamp: OptionalUTCDateTimeJSON
    death_cause: DeathCauseEnum | None
    is_permanently_dead: bool
    epitaph: str | None
    days_until_permanent: int | None = None

    model_config = SQLModelConfig(from_attributes=True)


class DwellerReviveResponse(SQLModel):
    """Response schema for dweller revival."""

    dweller: DwellerRead
    caps_spent: int
    remaining_caps: int


class RevivalCostResponse(SQLModel):
    """Response schema for revival cost check."""

    dweller_id: UUID
    dweller_name: str
    level: int
    revival_cost: int
    days_until_permanent: int | None
    can_afford: bool
    vault_caps: int


class LineageMember(SQLModel):
    """A single dweller in a lineage response."""

    id: UUID
    first_name: str
    last_name: str | None
    generation: int
    is_dead: bool = False
    age_group: AgeGroupEnum = AgeGroupEnum.ADULT
    # Partner context — only populated for the `partners` array.
    relationship_type: RelationshipTypeEnum | None = None
    affinity: int | None = None


class LineageResponse(SQLModel):
    """Response schema for a dweller's computed family lineage."""

    dweller_id: UUID
    generation: int
    parents: list[LineageMember]
    children: list[LineageMember]
    siblings: list[LineageMember]
    partners: list[LineageMember]
