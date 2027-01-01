import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import * as questApi from '../api/quest'
import type { components } from '@/core/types/api.generated'
import type { QuestPartyMember, QuestSupplies, VaultQuest } from '../models/quest'
import { formatGrantedReward, isQuestReturning, isStateQuestCategory } from '../models/quest'
import { useToast } from '@/core/composables/useToast'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import { invalidateVaultProjections, useVaultStore } from '@/modules/vault/stores/vault'
import { notifyErrorOnce, handleStoreError } from '@/core/utils/errorHandler'

type PartyRoster = Record<
  string,
  (Pick<QuestPartyMember, 'dweller_id'> & Partial<QuestPartyMember>)[]
>
type QuestCompleteResponse = components['schemas']['QuestCompleteResponse']
type QuestRead = components['schemas']['QuestRead']

import type { EligibleDweller } from '../api/quest'

export type { EligibleDweller } from '../api/quest'

/** How a settled rush resolved; null when it did not run (refused, or the vault moved on). */
export type RushOutcome = 'claimable' | 'repelled' | 'waiting'

/** The raw backend detail, whichever shape the transport left it in. */
function errorDetail(error: unknown): unknown {
  const direct = (error as { detail?: unknown } | null)?.detail
  if (direct !== undefined && direct !== null) return direct
  return (error as { response?: { data?: { detail?: unknown } } } | null)?.response?.data?.detail
}

/** Prefer the backend's detail; a transport failure keeps the caller's fixed context. */
function apiErrorDetail(error: unknown, fallback: string): string {
  const detail = errorDetail(error)
  if (typeof detail === 'string' && detail) return detail
  // Structured details (e.g. `{ code, expected, actual }`) still read as copy.
  if (detail && typeof detail === 'object') {
    const message = (detail as { message?: unknown }).message
    if (typeof message === 'string' && message) return message
    const code = (detail as { code?: unknown }).code
    if (typeof code === 'string' && code) return code.replace(/_/g, ' ')
  }
  return fallback
}

/** The rush guard's structured refusal: the server's price no longer matches the quote. */
interface RushPriceChange {
  code: 'price_changed'
  expected: number
  actual: number
}

/** A 409 `price_changed` detail, or null for the plain string refusals. */
function rushPriceChange(error: unknown): RushPriceChange | null {
  const detail = errorDetail(error)
  if (!detail || typeof detail !== 'object') return null
  const { code, expected, actual } = detail as {
    code?: unknown
    expected?: unknown
    actual?: unknown
  }
  if (code !== 'price_changed') return null
  return { code, expected: Number(expected), actual: Number(actual) }
}

function httpStatus(error: unknown): number | undefined {
  const direct = (error as { status?: unknown } | null)?.status
  if (typeof direct === 'number') return direct
  const status = (error as { response?: { status?: unknown } } | null)?.response?.status
  return typeof status === 'number' ? status : undefined
}

export const useQuestStore = defineStore('quest', () => {
  const toast = useToast()
  const authStore = useAuthStore()
  // Rooms render the roster slice; every party mutation refreshes both projections.
  const { filter: dwellerFilter, management } = useDwellerStore()

  // State
  const quests = ref<QuestRead[]>([])
  const vaultQuests = ref<VaultQuest[]>([])
  const pendingReads = ref(0)
  const isLoading = computed(() => pendingReads.value > 0)
  const questSlotLimit = ref(3)
  const questPartyMap = ref<PartyRoster>({})

  // Computed
  // Single pass classification of all vault quests
  const questCategories = computed(() => {
    const active: VaultQuest[] = []
    const returning: VaultQuest[] = []
    const readyToClaim: VaultQuest[] = []
    const completed: VaultQuest[] = []
    const available: VaultQuest[] = []
    const allVisible: VaultQuest[] = []

    for (const quest of vaultQuests.value) {
      if (!quest.is_visible) continue
      allVisible.push(quest)
      if (quest.is_completed) {
        completed.push(quest)
      } else if (quest.is_reward_ready) {
        readyToClaim.push(quest)
      } else if (quest.started_at != null && isQuestReturning(quest)) {
        returning.push(quest)
      } else if (quest.started_at != null) {
        active.push(quest)
      } else {
        available.push(quest)
      }
    }

    return { active, returning, readyToClaim, completed, available, allVisible }
  })

  const activeTimedQuestCount = computed(
    () =>
      vaultQuests.value.filter(
        (quest) =>
          quest.started_at &&
          !quest.is_completed &&
          !quest.is_reward_ready &&
          (quest.duration_minutes ?? 0) > 0 &&
          !isStateQuestCategory(quest.quest_category)
      ).length
  )
  const timedQuestLimitReached = computed(() => activeTimedQuestCount.value >= questSlotLimit.value)

  let vaultRequest = 0
  let adoptedVaultId: string | null = null
  let partyRequest = 0

  /**
   * Retire every vault-quest read in flight: their payloads were requested before
   * the mutation, so publishing them would roll the list back.
   */
  function invalidateVaultReads(): void {
    vaultRequest += 1
  }

  /** True while the list still belongs to the vault whose read published it. */
  function isCurrentVault(vaultId: string): boolean {
    const activeVaultId = useVaultStore().activeVaultId
    // A store with no adopted vault cannot contradict the caller's.
    return activeVaultId === null || activeVaultId === vaultId
  }

  // Actions
  let catalogRequest = 0
  async function fetchAllQuests(): Promise<void> {
    const request = ++catalogRequest
    const session = authStore.sessionGeneration
    const stale = () => request !== catalogRequest || session !== authStore.sessionGeneration
    try {
      pendingReads.value++
      const catalog = await questApi.listQuests()
      if (!stale()) quests.value = catalog
    } catch (error: unknown) {
      if (stale()) return
      notifyErrorOnce(error, 'Failed to load quests')
      throw error
    } finally {
      pendingReads.value--
    }
  }

  /** Quests belong to one vault: switching drops the old ones and any response still on its way. */
  function adoptVault(vaultId: string): void {
    if (adoptedVaultId !== null && adoptedVaultId !== vaultId) {
      vaultRequest += 1
      partyRequest += 1
      vaultQuests.value = []
      questPartyMap.value = {}
    }
    adoptedVaultId = vaultId
  }

  async function fetchVaultQuests(vaultId: string, options?: { silent?: boolean }): Promise<void> {
    const silent = options?.silent ?? false
    const request = ++vaultRequest
    const session = authStore.sessionGeneration
    try {
      if (!silent) pendingReads.value++
      const quests = await questApi.listVaultQuests(vaultId, { silent })
      if (request !== vaultRequest || session !== authStore.sessionGeneration) return
      // The board read settles elapsed legs. A successful or failed return
      // releases the team and can change health, so reconcile both roster views.
      const arrived =
        adoptedVaultId === vaultId &&
        isCurrentVault(vaultId) &&
        [...questCategories.value.active, ...questCategories.value.returning].some(({ id }) =>
          quests.some((q) => q.id === id && (q.is_reward_ready || q.is_completed || !q.started_at))
        )
      vaultQuests.value = quests
      adoptedVaultId = vaultId
      if (arrived) void dwellerFilter.refreshDwellerProjections(vaultId)
    } catch (error: unknown) {
      if (request !== vaultRequest || session !== authStore.sessionGeneration) return
      if (!silent) notifyErrorOnce(error, 'Failed to load vault quests')
      throw error
    } finally {
      if (!silent) pendingReads.value--
    }
  }

  async function fetchPartiesForActiveQuests(vaultId: string): Promise<void> {
    const request = ++partyRequest
    const session = authStore.sessionGeneration
    const active = vaultQuests.value.filter(
      (q) => q.is_visible && q.started_at != null && !q.is_completed
    )
    const nextPartyMap: PartyRoster = {}
    await Promise.all(
      active.map(async (quest) => {
        try {
          nextPartyMap[quest.id] =
            quest.party_dweller_ids?.map((dweller_id) => ({ dweller_id })) ??
            (await getParty(vaultId, quest.id))
        } catch (error: unknown) {
          handleStoreError(
            error,
            `Failed to fetch party for quest ${quest.id} in vault ${vaultId}`,
            false
          )
          nextPartyMap[quest.id] = []
        }
      })
    )
    if (request !== partyRequest || session !== authStore.sessionGeneration) return
    questPartyMap.value = nextPartyMap
  }

  async function assignQuest(vaultId: string, questId: string, isVisible = true): Promise<void> {
    try {
      await questApi.assignQuest(vaultId, questId, isVisible)
      toast.success('Quest assigned successfully')
    } catch (error: unknown) {
      const errorMessage = apiErrorDetail(error, 'Failed to assign quest')
      notifyErrorOnce(error, errorMessage)
      throw error
    }
    // Refresh vault quests (silent — mutation already succeeded)
    try {
      await fetchVaultQuests(vaultId, { silent: true })
    } catch {
      toast.warning('Quest was assigned, but the quest list could not refresh')
    }
  }

  function captureBoard(vaultId: string) {
    const session = authStore.sessionGeneration
    return () =>
      session === authStore.sessionGeneration &&
      isCurrentVault(vaultId) &&
      (adoptedVaultId === null || adoptedVaultId === vaultId)
  }

  async function claimOne(
    vaultId: string,
    questId: string,
    current: () => boolean
  ): Promise<QuestCompleteResponse | null> {
    let claimed: QuestCompleteResponse
    try {
      claimed = await questApi.claimRewards(vaultId, questId)
    } catch (error: unknown) {
      if (!current()) return null
      notifyErrorOnce(error, apiErrorDetail(error, 'Failed to claim quest rewards'))
      throw error
    }
    if (!current()) return null
    invalidateVaultReads()
    const quest = vaultQuests.value.find((q) => q.id === questId)
    if (quest) {
      quest.is_completed = claimed.is_completed
      quest.is_reward_ready = false
      quest.granted_rewards = claimed.granted_rewards
    }
    const rewards = claimed.granted_rewards?.map(formatGrantedReward).join(', ')
    toast.success(rewards ? `Rewards claimed: ${rewards}` : 'Quest rewards claimed!')
    return claimed
  }

  function refreshAfterClaims(vaultId: string, current: () => boolean) {
    void invalidateVaultProjections(vaultId)
    // Reconcile new unlocks and the server's completion time after showing the receipt.
    void fetchVaultQuests(vaultId, { silent: true }).catch(() => {
      if (current()) toast.warning('Rewards were claimed, but the quest list could not refresh')
    })
  }

  async function claimQuestRewards(vaultId: string, questId: string) {
    const current = captureBoard(vaultId)
    if (!current()) return null
    const result = await claimOne(vaultId, questId, current)
    if (result && current()) refreshAfterClaims(vaultId, current)
    return result
  }

  async function collectAllQuestRewards(vaultId: string): Promise<boolean> {
    const current = captureBoard(vaultId)
    if (!current()) return false
    let changed = false
    // Claims share a balance. Keep writes serial and leave rejected claims available.
    for (const { id } of questCategories.value.readyToClaim) {
      if (!current()) return false
      const receipt = await claimOne(vaultId, id, current).catch(() => null)
      if (receipt) changed = true
    }
    if (changed && current()) refreshAfterClaims(vaultId, current)
    return changed
  }

  async function getParty(vaultId: string, questId: string): Promise<QuestPartyMember[]> {
    try {
      return await questApi.getParty(vaultId, questId)
    } catch (error: unknown) {
      notifyErrorOnce(error, 'Failed to load quest party')
      throw error
    }
  }

  async function getEligibleDwellers(vaultId: string, questId: string): Promise<EligibleDweller[]> {
    // Clearance can include people beyond the filtered first page (GH-1683).
    // Start both reads together and only expose IDs once the roster is complete.
    const [eligible] = await Promise.all([
      questApi.getEligibleDwellers(vaultId, questId),
      dwellerFilter.allDwellersLoadedVaultId === vaultId
        ? undefined
        : dwellerFilter.fetchAllDwellers(vaultId, true),
    ])
    return eligible
  }

  async function startQuest(
    vaultId: string,
    questId: string,
    dwellerIds?: string[],
    supplies?: QuestSupplies
  ): Promise<void> {
    const current = captureBoard(vaultId)
    try {
      const started = await questApi.startQuest(vaultId, questId, dwellerIds, supplies)
      if (!current()) return
      invalidateVaultReads()
      vaultQuests.value = vaultQuests.value.map((q) => (q.id === questId ? started : q))
      if (started.started_at && !started.is_reward_ready)
        management.markPartyAway(started.party_dweller_ids ?? [])
      toast.success('Quest started!')
      if (supplies) void invalidateVaultProjections(vaultId)
      void dwellerFilter.refreshDwellerProjections(vaultId)
    } catch (error: unknown) {
      if (!current()) return
      notifyErrorOnce(error, apiErrorDetail(error, 'Failed to start quest'))
      throw error
    }
  }

  async function rushQuest(vaultId: string, questId: string): Promise<RushOutcome | null> {
    // The quote the player confirmed is the guard: the server refuses rather than
    // charging a price that was never on screen.
    const expectedPrice =
      vaultQuests.value.find((quest) => quest.id === questId)?.rush_price_bottles ?? null
    // Everything this rush publishes belongs to the vault and session that started
    // it; a completion that lands in another vault must not touch its list.
    const session = authStore.sessionGeneration
    const superseded = () => session !== authStore.sessionGeneration || !isCurrentVault(vaultId)

    let result: questApi.QuestRushResult
    try {
      result = await questApi.rushQuest(vaultId, questId, expectedPrice)
    } catch (error: unknown) {
      if (superseded()) return null
      // 409 means the quest moved on under us (already claimable or completed) or
      // was repriced: show the refreshed truth instead of an error the player
      // cannot act on.
      if (httpStatus(error) === 409) {
        const repriced = rushPriceChange(error)
        if (repriced) {
          toast.info(
            `Rush price changed to ${repriced.actual} bottles — check it and confirm again`
          )
          await fetchVaultQuests(vaultId, { silent: true }).catch(() => undefined)
          return null
        }
        toast.info('That quest has already moved on — the quest list is refreshed.')
        await fetchVaultQuests(vaultId, { silent: true }).catch(() => undefined)
        return null
      }
      notifyErrorOnce(error, apiErrorDetail(error, 'Failed to rush the quest'))
      throw error
    }

    if (superseded()) return null
    // A list read that started before this rush carries the pre-rush quest; retire
    // it so its stale copy cannot overwrite the settled one below.
    invalidateVaultReads()

    const rushed = result.quest
    vaultQuests.value = vaultQuests.value.map((quest) => (quest.id === rushed.id ? rushed : quest))
    // Bottles were spent from storage; the count and the item list both moved.
    void invalidateVaultProjections(vaultId)
    if (rushed.dungeon_status === 'waiting') return 'waiting'
    // Encounter damage lands on the party and a repelled party is released.
    if (!rushed.is_reward_ready) {
      const { [rushed.id]: _cancelled, ...remainingParties } = questPartyMap.value
      questPartyMap.value = remainingParties
    }
    // Encounter damage and a released party both change what rooms render.
    void dwellerFilter.refreshDwellerProjections(vaultId)

    if (rushed.is_reward_ready) {
      toast.success(
        `Rushed for ${result.bottles_spent} Nuka-Cola — "${rushed.title}" is home. Claim the rewards.`
      )
      return 'claimable'
    }
    toast.warning(
      `"${rushed.title}" failed: ${result.bottles_spent} Nuka-Cola spent and the party came home empty-handed. Retry the quest when you are ready.`
    )
    return 'repelled'
  }

  return {
    quests,
    vaultQuests,
    isLoading,
    questPartyMap,
    questCategories,
    activeTimedQuestCount,
    questSlotLimit,
    timedQuestLimitReached,
    fetchAllQuests,
    adoptVault,
    fetchVaultQuests,
    fetchPartiesForActiveQuests,
    assignQuest,
    claimQuestRewards,
    collectAllQuestRewards,
    getParty,
    getEligibleDwellers,
    startQuest,
    rushQuest,
  }
})
