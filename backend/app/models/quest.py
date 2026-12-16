from typing import TYPE_CHECKING
from uuid import UUID

import sqlalchemy as sa
from sqlmodel import Field, Relationship, SQLModel

from app.core.enums import QuestType
from app.models.base import BaseUUIDModel, TimeStampMixin
from app.models.vault_quest import (
    VaultQuestCompletionLink,
)

if TYPE_CHECKING:
    from app.models.quest_requirement import QuestRequirement
    from app.models.quest_reward import QuestReward
    from app.models.team import Team
    from app.models.vault import Vault


class QuestBase(SQLModel):
    title: str = Field(index=True, min_length=3, max_length=64)
    short_description: str = Field(min_length=3, max_length=128)
    long_description: str = Field(min_length=3, max_length=500)
    requirements: str = Field(min_length=3, max_length=500)
    rewards: str = Field(min_length=3, max_length=500)
    quest_type: QuestType = Field(default=QuestType.SIDE, index=True)
    quest_category: str | None = Field(default=None, max_length=64, index=True)
    duration_minutes: int = Field(default=60, description="Quest duration in minutes")
    danger: int | None = Field(
        default=None,
        ge=1,
        le=5,
        description="Combat danger 1-5 from the quest catalog; None leaves strength to the level gates alone.",
    )

    chain_id: str | None = Field(default=None, max_length=64, index=True)
    chain_order: int = Field(default=0)


class Quest(BaseUUIDModel, QuestBase, TimeStampMixin, table=True):
    previous_quest_id: UUID | None = Field(
        default=None,
        sa_column=sa.Column(sa.UUID, sa.ForeignKey("quest.id", ondelete="SET NULL"), nullable=True),
    )
    next_quest_id: UUID | None = Field(
        default=None,
        sa_column=sa.Column(sa.UUID, sa.ForeignKey("quest.id", ondelete="SET NULL"), nullable=True),
    )

    vaults: list["Vault"] = Relationship(
        back_populates="quests",
        link_model=VaultQuestCompletionLink,
    )
    quest_requirements: list["QuestRequirement"] = Relationship(
        back_populates="quest",
        sa_relationship_kwargs={"cascade": "all, delete-orphan"},
    )
    quest_rewards: list["QuestReward"] = Relationship(
        back_populates="quest",
        sa_relationship_kwargs={"cascade": "all, delete-orphan"},
    )
    teams: list["Team"] = Relationship(
        back_populates="quest",
        sa_relationship_kwargs={"cascade": "all, delete-orphan"},
    )

    def __str__(self) -> str:
        return self.title
