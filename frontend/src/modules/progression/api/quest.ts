import type { components, operations } from '@/core/types/api.generated'
import { apiGet, apiPost } from '@/core/utils/api'
import type {
  DungeonAction,
  DungeonRoom,
  QuestSupplies,
  QuestPartyMember,
  QuestRequirement,
  QuestReward,
  VaultQuest,
} from '../models/quest'

type QuestCompleteResponse = components['schemas']['QuestCompleteResponse']
type RushQuestPayload =
  operations['rush_quest_api_v1_quests__vault_id___quest_id__rush_post']['responses'][200]['content']['application/json']
type EligibleDwellerRead = components['schemas']['EligibleDwellerRead']
type QuestPartyMemberRead = components['schemas']['QuestPartyMemberRead']
type QuestRead = components['schemas']['QuestRead']
type QuestRequirementRead = components['schemas']['QuestRequirementRead']
type QuestRewardRead = components['schemas']['QuestRewardRead']

export interface EligibleDweller {
  id: string
  first_name: string
  last_name: string | null
  level: number
  rarity: string
}

function toQuestRequirement(requirement: QuestRequirementRead, questId: string): QuestRequirement {
  return {
    ...requirement,
    quest_id: questId,
    requirement_type: requirement.requirement_type as QuestRequirement['requirement_type'],
  }
}

function toQuestReward(reward: QuestRewardRead, questId: string): QuestReward {
  return {
    ...reward,
    quest_id: questId,
    reward_type: reward.reward_type as QuestReward['reward_type'],
    item_data: reward.item_data ?? undefined,
  }
}

function toVaultQuest(quest: QuestRead): VaultQuest {
  return {
    ...quest,
    quest_category: quest.quest_category ?? null,
    chain_id: quest.chain_id ?? null,
    previous_quest_id: quest.previous_quest_id ?? null,
    next_quest_id: quest.next_quest_id ?? null,
    created_at: '',
    updated_at: '',
    lock_reason: quest.lock_reason ?? null,
    started_at: quest.started_at ?? null,
    duration_minutes: quest.duration_minutes ?? null,
    return_started_at: quest.return_started_at ?? null,
    return_completes_at: quest.return_completes_at ?? null,
    completed_at: quest.completed_at ?? null,
    quest_requirements: quest.quest_requirements?.map((item) => toQuestRequirement(item, quest.id)),
    quest_rewards: quest.quest_rewards?.map((item) => toQuestReward(item, quest.id)),
  }
}

function toQuestPartyMember(member: QuestPartyMemberRead): QuestPartyMember {
  return {
    ...member,
    status: member.status as QuestPartyMember['status'],
    created_at: member.created_at ?? '',
    updated_at: member.updated_at ?? '',
  }
}

function toEligibleDweller(dweller: EligibleDwellerRead): EligibleDweller {
  return { ...dweller, last_name: dweller.last_name ?? null }
}

// One request per list: the server paginates over stable membership, so a client loop
// can skip rows when the reveal window shifts between pages.
const QUEST_LIST_LIMIT = 1000

export function listQuests(): Promise<QuestRead[]> {
  return apiGet<QuestRead[]>('/api/v1/quests/', { params: { limit: QUEST_LIST_LIMIT } })
}

export async function listVaultQuests(
  vaultId: string,
  { silent = false } = {}
): Promise<VaultQuest[]> {
  const data = await apiGet(`/api/v1/quests/${vaultId}/`, {
    params: { limit: QUEST_LIST_LIMIT },
    skipErrorNotification: silent,
  })
  if (!Array.isArray(data)) {
    throw new TypeError('Expected a list of vault quests')
  }
  return (data as QuestRead[]).map(toVaultQuest)
}

export function assignQuest(vaultId: string, questId: string, isVisible = true): Promise<void> {
  return apiPost(`/api/v1/quests/${vaultId}/${questId}/assign`, null, {
    params: { is_visible: isVisible },
  })
}

export function claimRewards(vaultId: string, questId: string): Promise<QuestCompleteResponse> {
  return apiPost<QuestCompleteResponse>(`/api/v1/quests/${vaultId}/${questId}/claim-rewards`)
}

/** A settled rush: the quest as the server left it, plus what the bottles bought. */
export interface QuestRushResult {
  quest: VaultQuest
  bottles_spent: number
  bottles_remaining: number
}

/**
 * Spend stored Nuka-Cola to finish a quest's live leg now. The server prices the
 * rush and settles it, so the response — not any client estimate — is the receipt.
 * `expectedPrice` is the quote the player confirmed: a mismatch is refused (409
 * `price_changed`) instead of silently charging a price they never saw.
 */
export async function rushQuest(
  vaultId: string,
  questId: string,
  expectedPrice: number | null = null
): Promise<QuestRushResult> {
  const data = await apiPost<RushQuestPayload>(`/api/v1/quests/${vaultId}/${questId}/rush`, {
    expected_price: expectedPrice,
  })
  return { ...data, quest: toVaultQuest(data.quest) }
}

export async function getParty(vaultId: string, questId: string): Promise<QuestPartyMember[]> {
  const data = await apiGet<QuestPartyMemberRead[]>(`/api/v1/quests/${vaultId}/${questId}/party`)
  return data.map(toQuestPartyMember)
}

export async function getEligibleDwellers(
  vaultId: string,
  questId: string
): Promise<EligibleDweller[]> {
  const data = await apiGet<EligibleDwellerRead[]>(
    `/api/v1/quests/${vaultId}/${questId}/eligible-dwellers`
  )
  return data.map(toEligibleDweller)
}

export async function startQuest(
  vaultId: string,
  questId: string,
  dwellerIds?: string[],
  supplies?: QuestSupplies
): Promise<VaultQuest> {
  const quest = await apiPost<QuestRead>(
    `/api/v1/quests/${vaultId}/${questId}/start`,
    dwellerIds ? { dweller_ids: dwellerIds, ...(supplies && { supplies }) } : undefined
  )
  return toVaultQuest(quest)
}

export function fetchCurrentRoom(vaultId: string, questId: string) {
  return apiGet<DungeonRoom | null>(`/api/v1/quests/${vaultId}/${questId}/dungeon`)
}

export function playRoom(vaultId: string, questId: string, action: DungeonAction) {
  return apiPost<DungeonRoom>(`/api/v1/quests/${vaultId}/${questId}/dungeon`, action)
}
