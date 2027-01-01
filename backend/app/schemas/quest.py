from typing import Any, Literal, cast
from uuid import UUID

from pydantic import AliasChoices, BaseModel, Field, model_validator
from sqlmodel import SQLModel

from app.core.enums import QuestDungeonStatus
from app.models.quest import QuestBase
from app.schemas.expedition import SiteCombatView, SiteNodeView
from app.schemas.rewards import GrantedReward
from app.utils.junk_assets import get_junk_image_url
from app.utils.outfit_assets import get_outfit_image_url
from app.utils.partial import optional
from app.utils.pet_assets import PET_NAME_TO_IMAGE_FILE, get_pet_image_url
from app.utils.quest_duration import parse_duration_range
from app.utils.serialize_types import OptionalUTCDateTimeJSON
from app.utils.weapon_assets import get_weapon_image_url


class QuestCreate(QuestBase):
    pass


class QuestRequirementRead(SQLModel):
    id: UUID
    requirement_type: str
    requirement_data: dict[str, Any]
    is_mandatory: bool
    is_met: bool | None = None


class QuestRewardRead(SQLModel):
    id: UUID
    reward_type: str
    reward_data: dict[str, Any]
    reward_chance: float
    item_data: dict[str, Any] | None = None


class QuestEncounterRead(SQLModel):
    """Party-power thresholds a combat quest resolves against; only a clean band succeeds."""

    min_party: int
    required_power: float
    complete_power: float


class QuestRead(QuestBase):
    party_dweller_ids: list[UUID] | None = None
    dungeon_status: QuestDungeonStatus | None = None
    can_pack_supplies: bool = False
    id: UUID
    previous_quest_id: UUID | None = None
    next_quest_id: UUID | None = None
    is_visible: bool = True
    is_locked: bool = False
    lock_reason: str | None = None
    is_completed: bool = False
    is_reward_ready: bool = False
    started_at: OptionalUTCDateTimeJSON = None
    return_started_at: OptionalUTCDateTimeJSON = None
    return_completes_at: OptionalUTCDateTimeJSON = None
    completed_at: OptionalUTCDateTimeJSON = None
    granted_rewards: list[GrantedReward] | None = None
    quest_requirements: list[QuestRequirementRead] | None = None
    quest_rewards: list[QuestRewardRead] | None = None
    encounter: QuestEncounterRead | None = Field(
        default=None,
        description=(
            "Thresholds the start-time band is computed from, for a party outlook. None means the quest "
            "cannot fail on party strength; it can still suffer the baseline mishap."
        ),
    )
    rush_price_bottles: int | None = Field(
        default=None,
        description=(
            "The server's quote for rushing this quest right now, in stored Nuka-Cola bottles. "
            "None means it is not rushable (feature off, no live leg, or a window outside the "
            "NUKA_RUSH_* band); clients label the rush from this number and never re-derive the price."
        ),
    )
    estimated_duration_minutes: int | None = Field(
        default=None,
        description=(
            "Effective duration for the selected team before Start, including the party-strength pick "
            "and the Overseer's Office bonus. Null on a quest read without a duration."
        ),
    )


class QuestCompleteResponse(SQLModel):
    """Response schema for quest completion with granted rewards."""

    quest_id: UUID
    quest_title: str
    is_completed: bool = True
    granted_rewards: list[GrantedReward] = []


class QuestRushRequest(BaseModel):
    """The rush price the player confirmed in the dialog; a guard, never a charge.

    Optional and advisory: the server always prices the rush itself. When supplied,
    the service refuses (409 ``price_changed``) instead of charging a different price
    than the one the player agreed to, so a leg flip between the read and the POST
    can never cost more than the quote.
    """

    expected_price: int | None = None


class QuestRushResponse(SQLModel):
    """A Nuka-Cola rush: the rushed quest, bottles spent and bottles left in storage."""

    quest: QuestRead
    bottles_spent: int
    bottles_remaining: int


class QuestPartyMemberRead(SQLModel):
    """Quest party member read schema."""

    id: UUID
    quest_id: UUID
    vault_id: UUID
    dweller_id: UUID
    slot_number: int
    status: str
    created_at: str | None = None
    updated_at: str | None = None


class EligibleDwellerRead(SQLModel):
    """Eligible dweller for a quest."""

    id: UUID
    first_name: str
    last_name: str | None = None
    level: int
    rarity: str


class QuestSupplies(BaseModel):
    stimpaks: int = Field(default=0, ge=0, le=25)
    radaways: int = Field(default=0, ge=0, le=25)


class QuestPartyAssign(SQLModel):
    supplies: QuestSupplies | None = None
    dweller_ids: list[UUID]


@optional()
class QuestUpdate(QuestBase):
    pass


class QuestObjectiveJSON(SQLModel):
    """Schema for quest objectives in JSON files."""

    title: str


class QuestRequirementJSON(SQLModel):
    """Schema for quest requirements in JSON files."""

    requirement_type: str
    requirement_data: dict[str, Any]
    is_mandatory: bool = True


ItemType = Literal["weapon", "outfit", "junk", "consumable", "lunchbox", "pet_carrier", "pet", "dweller"]


class QuestItemData(SQLModel):
    """Typed authored data for an inventory reward, serialized into JSONB on persistence."""

    name: str | None = None
    item_type: ItemType | None = None
    rarity: str = "common"
    value: int | None = None
    image_url: str | None = None
    weapon_type: str | None = None
    weapon_subtype: str | None = None
    stat: str | None = None
    damage_min: int | None = None
    damage_max: int | None = None
    outfit_type: str | None = None
    gender: str | None = None
    junk_type: str | None = None
    description: str | None = None


def infer_item_type(name: str, item_data: QuestItemData | dict[str, Any] | None = None) -> str:
    """Infer the inventory category for an authored item reward."""
    explicit_type = item_data.item_type if isinstance(item_data, QuestItemData) else (item_data or {}).get("item_type")
    if explicit_type:
        return str(explicit_type).lower()
    normalized_name = name.lower()
    if "junk" in normalized_name:
        return "junk"
    if "lunchbox" in normalized_name:
        return "lunchbox"
    if normalized_name.strip() == "legendary dweller":
        return "dweller"
    if any(token in normalized_name for token in ("nuka", "quantum", "stimpak", "stim", "radaway", "cola")):
        return "consumable"
    if any(token in normalized_name for token in ("armor", "armour", "suit", "outfit", "robe", "coat")):
        return "outfit"
    if any(
        token in normalized_name
        for token in ("pool cue", "shotgun", "rifle", "pistol", "plasma", "weapon", "laser", "gun")
    ):
        return "weapon"
    if name.strip().casefold() in PET_NAME_TO_IMAGE_FILE:
        return "pet"
    return "junk"


def resolve_item_image_url(item_name: str, item_type: str | None) -> str | None:
    """Resolve reward art from the item factory's asset maps; photo-less types
    (dweller/consumable/lunchbox) and unmapped names return None, not a stand-in.
    """
    resolver = {
        "weapon": get_weapon_image_url,
        "outfit": get_outfit_image_url,
        "junk": get_junk_image_url,
        "pet": get_pet_image_url,
    }.get((item_type or "").lower())
    return resolver(item_name) if resolver else None


def normalize_item_reward(
    reward_data: dict[str, Any], item_data: QuestItemData | None
) -> tuple[dict[str, Any], QuestItemData]:
    """Return the canonical storage-ready representation of an item reward."""
    normalized_reward_data = dict(reward_data)
    normalized_item_data = item_data or QuestItemData()
    item_name = normalized_reward_data.get("item_name") or normalized_item_data.name or ""
    if normalized_item_data.name is None:
        normalized_item_data.name = item_name
    if normalized_item_data.item_type is None:
        normalized_item_data.item_type = cast(ItemType, infer_item_type(item_name, normalized_item_data))
    if not normalized_item_data.image_url:
        normalized_item_data.image_url = resolve_item_image_url(item_name, normalized_item_data.item_type)
    if "quantity" not in normalized_reward_data and "amount" in normalized_reward_data:
        normalized_reward_data["quantity"] = normalized_reward_data["amount"]
    if "quantity" in normalized_reward_data:
        try:
            quantity = int(normalized_reward_data["quantity"])
        except (TypeError, ValueError) as error:
            raise ValueError("Item reward quantity must be an integer") from error
        if (
            isinstance(normalized_reward_data["quantity"], float)
            and not normalized_reward_data["quantity"].is_integer()
        ):
            raise ValueError("Item reward quantity must be an integer")
        if quantity < 1:
            raise ValueError("Item reward quantity must be positive")
        normalized_reward_data["quantity"] = quantity
    return normalized_reward_data, normalized_item_data


class QuestRewardJSON(SQLModel):
    """Schema for quest rewards in JSON files."""

    reward_type: str
    reward_data: dict[str, Any]
    reward_chance: float = 1.0
    item_data: QuestItemData | None = Field(default=None, validation_alias="item_data")

    @property
    def item_data_json(self) -> dict[str, Any] | None:
        """Serialize typed item data for the JSONB persistence boundary."""
        return self.item_data.model_dump(exclude_none=True) if self.item_data else None

    @model_validator(mode="after")
    def _normalize_item_contract(self) -> "QuestRewardJSON":
        if self.reward_type.lower() == "item":
            self.reward_data, self.item_data = normalize_item_reward(self.reward_data, self.item_data)
        return self


class QuestJSON(SQLModel):
    """Schema for individual quests in JSON files with field aliases for JSON compatibility."""

    quest_name: str = Field(default="", alias="Quest name", validation_alias=AliasChoices("quest_name", "Quest name"))
    long_description: str = Field(
        default="", alias="Long description", validation_alias=AliasChoices("long_description", "Long description")
    )
    short_description: str = Field(
        default="", alias="Short description", validation_alias=AliasChoices("short_description", "Short description")
    )
    requirements: str | list[str] = Field(
        default="", alias="Requirements", validation_alias=AliasChoices("requirements", "Requirements")
    )
    rewards: str = Field(default="", alias="Rewards", validation_alias=AliasChoices("rewards", "Rewards"))
    quest_objective: str | list[QuestObjectiveJSON] | None = Field(
        default=None, alias="Quest objective", validation_alias=AliasChoices("quest_objective", "Quest objective")
    )
    quest_requirements: list[QuestRequirementJSON] = Field(default_factory=list, validation_alias="quest_requirements")
    quest_rewards: list[QuestRewardJSON] = Field(default_factory=list, validation_alias="quest_rewards")
    quest_type: str | None = Field(default=None, validation_alias="quest_type")
    quest_category: str | None = Field(default=None, validation_alias="quest_category")
    danger: int | None = Field(default=None, ge=1, le=5, validation_alias="danger")
    chain_order: int = Field(default=0, validation_alias="chain_order")
    duration_minutes: int | list[int] | None = Field(default=None, validation_alias="duration_minutes")

    @property
    def duration_range(self) -> tuple[int, int]:
        """Validated ``(min, max)`` duration pair; single values become a one-point range."""
        if self.duration_minutes is None:
            raise ValueError("duration_minutes was not resolved")
        return parse_duration_range(self.duration_minutes)

    @model_validator(mode="after")
    def set_duration_minutes(self) -> "QuestJSON":
        if self.duration_minutes is None:
            if self.quest_type == "main":
                self.duration_minutes = min(240, 60 + max(self.chain_order, 1) * 60)
            elif self.quest_category == "exploration":
                self.duration_minutes = min(240, max(self.chain_order, 1) * 60)
            else:
                self.duration_minutes = min(120, 15 * max(self.chain_order, 1))
        low, high = parse_duration_range(self.duration_minutes)
        if low < 15:
            raise ValueError("duration_minutes must be at least 15 minutes")
        if self.quest_type != "repeatable" and high > 240:
            raise ValueError("duration_minutes cannot exceed 240 for this quest_type")
        return self

    @model_validator(mode="before")
    @classmethod
    def normalize_quest_title(cls, data):
        """Use a legacy title when neither name alias supplies a non-empty name."""
        if isinstance(data, dict) and data.get("title") and not data.get("quest_name", data.get("Quest name")):
            return {**data, "quest_name": data["title"]}
        return data


class QuestChainJSON(SQLModel):
    """Schema for quest chains (collection of related quests)."""

    title: str
    chain_id: str | None = None
    chain_name: str | None = None
    chain_description: str | None = None
    quests: list[QuestJSON]


class DungeonAction(BaseModel):
    action: Literal["enter", "resolve", "retreat", "stimpak", "radaway"]
    run_id: UUID
    expected_room: int = Field(ge=0)
    expected_turn: int = Field(ge=0)
    choice_id: str | None = None
    fighter_id: UUID | None = None


class DungeonMember(BaseModel):
    id: UUID
    name: str
    health: int
    max_health: int
    radiation: int
    accepts_radaway: bool


class QuestDungeonView(BaseModel):
    members: list[DungeonMember] = Field(default_factory=list)
    run_id: UUID
    status: QuestDungeonStatus
    party_ids: list[UUID]
    room_index: int
    room_total: int
    turn: int
    room_name: str | None = None
    room_flavor: str | None = None
    node: SiteNodeView | None = None
    combat_state: SiteCombatView | None = None
    supplies: dict[str, int]
    outcome: str | None = None
