import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import { handleStoreError } from '@/core/utils/errorHandler'
import { useToast } from '@/core/composables/useToast'
import { useSse } from '@/core/composables/useEventStream'
import { addPendingReport } from '../composables/usePendingReports'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { explorationUpdatesDisabled } from '@/modules/profile/stores/profile'
import {
  explorationApi,
  type ExplorationCompleteResponse,
  type ExplorationPartyMember,
  type ExplorationRead,
  type ExplorationReadShort,
  type ExplorationSendRequest,
  type RedirectTarget,
  type PendingToll,
  type RoutePreview,
  type TollChoice,
} from '../api/exploration'
import type { ExplorationEventType } from '@/modules/exploration/models/exploration'
import type { components } from '@/core/types/api.generated'

type OverflowActionResponse = components['schemas']['OverflowActionResponse']

export interface ExplorationEvent {
  type: ExplorationEventType
  description: string
  timestamp: string
  time_elapsed_hours: number
  event?: string
  site_id?: string
  location_name?: string
  location_id?: string
  coord_x?: number
  coord_y?: number
  victory?: boolean
  health_loss?: number
  health_restored?: number
  radiation_gain?: number
  radiation_removed?: number
  loot?: {
    item: {
      name: string
      rarity: string
      value: number
    }
    item_type?: string
    caps: number
  }
}

export interface LootItem {
  item_name: string
  quantity: number
  rarity: string
  item_type?: string // 'junk', 'weapon', or 'outfit'
  /** Catalog price per unit, when the payload carries it; the modal quotes bulk sale totals from it. */
  value?: number
  found_at: string
  /** Carried in a gear slot rather than the pack; excluded from pack slots used. */
  equipped?: boolean
}

export interface Exploration {
  id: string
  vault_id: string
  dweller_id: string
  target_location_id?: string | null
  status: 'active' | 'returning' | 'completed' | 'recalled'
  duration: number
  start_time: string
  paused_at?: string | null
  end_time: string | null
  return_started_at?: string | null
  return_completes_at?: string | null
  recalled_early?: boolean
  events: ExplorationEvent[]
  loot_collected: LootItem[]
  total_distance: number
  total_caps_found: number
  enemies_encountered: number
  // The list payload (`ExplorationReadShort`) omits timestamps and the non-Strength SPECIAL
  // snapshot; only a full detail read carries them. Nothing on a list surface reads them.
  created_at?: string
  updated_at?: string
  dweller_strength: number
  dweller_perception?: number
  dweller_endurance?: number
  dweller_charisma?: number
  dweller_intelligence?: number
  dweller_agility?: number
  dweller_luck?: number
  stimpaks: number
  radaways: number
  /** Strength-based pack budget (15 + 2 x Strength); shown by ExplorationPackStrip. */
  carry_capacity: number
  /** Pack slots consumed by carried loot, as counted by the backend. */
  pack_slots_used: number
  health?: number
  radiation?: number
  /** Authoritative registry position for spatial runs; absent on legacy runs. */
  pos_x?: number | null
  pos_y?: number | null
  /** The current leg's planned road path, registry [x, y, hours]; null walks straight. */
  route?: number[][] | null
  /** Set while the run waits at a road tollbooth for the player's answer. */
  pending_toll?: PendingToll | null
}

/**
 * Convert a list row once, at the wire boundary. The generated short type is the source of truth
 * for which fields the list actually returns; `events`/`loot_collected` arrive as loose dicts and
 * are narrower here so the card can render them without reading `undefined`.
 */
export function fromExplorationShort(row: ExplorationReadShort): Exploration {
  return {
    ...row,
    // Generated schema types `dict` lists as loose records; the wire objects are the UI shapes.
    events: row.events as unknown as ExplorationEvent[],
    loot_collected: row.loot_collected as unknown as LootItem[],
  }
}

export interface ExplorationProgress {
  id: string
  status: 'ACTIVE' | 'RETURNING' | 'COMPLETED' | 'RECALLED'
  progress_percentage: number
  time_remaining_seconds: number
  elapsed_time_seconds: number
  return_completes_at?: string | null
  return_time_remaining_seconds?: number
  events: ExplorationEvent[]
  loot_collected: LootItem[]
  stimpaks: number
  radaways: number
}

export interface RewardsSummary {
  caps: number
  caps_credited?: number
  items: LootItem[]
  experience: number
  distance: number
  enemies_defeated: number
  events_encountered: number
  overflow_items?: LootItem[]
  progress_percentage?: number
  recalled_early?: boolean
  exploration_id?: string
  stimpaks?: number
  radaways?: number
  stimpaks_stored?: number
  radaways_stored?: number
}

export interface OverflowResolution {
  caps_granted: number
  unclaimed_loot: LootItem[]
}

/**
 * The API hands loot back as open-ended records (the list is shaped by the loot tables), so
 * normalize them once here instead of casting at every call site.
 */
function toLootItem(entry: Record<string, unknown>): LootItem {
  return {
    item_name: typeof entry.item_name === 'string' ? entry.item_name : 'Item',
    quantity: typeof entry.quantity === 'number' ? entry.quantity : 1,
    rarity: typeof entry.rarity === 'string' ? entry.rarity : 'common',
    found_at: typeof entry.found_at === 'string' ? entry.found_at : '',
    ...(typeof entry.item_type === 'string' ? { item_type: entry.item_type } : {}),
    ...(typeof entry.value === 'number' ? { value: entry.value } : {}),
    ...(entry.equipped === true ? { equipped: true } : {}),
  }
}

function toOverflowResolution(response: OverflowActionResponse): OverflowResolution {
  return {
    caps_granted: response.caps_granted,
    unclaimed_loot: (response.unclaimed_loot ?? []).map(toLootItem),
  }
}

export interface PendingOverflow {
  exploration_id: string
  dweller_id: string
  unclaimed_loot: LootItem[]
}

/** Cadence for the shared active-exploration list refresh used by its list surfaces. */
export const ACTIVE_EXPLORATIONS_REFRESH_MS = 15_000

/** Read a 404 from either an `ApiError` (the boundary) or a raw axios error. */
function isNotFoundError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false
  const status =
    (err as { status?: number | null }).status ??
    (err as { response?: { status?: number } }).response?.status
  return status === 404
}

export const useExplorationStore = defineStore('exploration', () => {
  const toast = useToast()
  const { filter: dwellerFilter, management } = useDwellerStore()
  const authStore = useAuthStore()

  const explorations = ref<Exploration[]>([])
  const activeExplorations = ref<Record<string, Exploration>>({})
  const explorationPartyMap = ref<Record<string, ExplorationPartyMember[]>>({})
  const lastRewards = ref<RewardsSummary | null>(null)
  const pendingSseRewards = ref<{
    rewards: RewardsSummary
    dwellerId: string
    explorationId?: string
  } | null>(null)
  const acknowledgedSseRewards = new Map<string, ReturnType<typeof setTimeout>>()
  const isLoading = ref(false)
  const error = ref<string | null>(null)
  let sseInstance: ReturnType<typeof useSse> | null = null
  let sseWatchStop: (() => void) | null = null
  let currentVaultId = ''
  /** The vault whose list was asked for last; slower answers for any other vault are dropped. */
  let listedVaultId = ''
  let loadingRequest = 0
  let sequence = 0
  let listRequest = 0
  let appliedList = 0
  let partyRequest = 0
  const runWrites = new Map<string, number>()

  function captureRead() {
    const listed = listedVaultId
    const session = authStore.sessionGeneration
    return (vaultId = listed) =>
      (listed === listedVaultId || (!listed && vaultId === listedVaultId)) &&
      session === authStore.sessionGeneration
  }

  function getExplorationByDwellerId(dwellerId: string) {
    const matches = explorations.value.filter(
      (e) => e.dweller_id === dwellerId && (e.status === 'active' || e.status === 'returning')
    )
    return matches.find((e) => e.status === 'active') ?? matches[0]
  }

  function getActiveExplorationsForVault(vaultId: string) {
    return explorations.value.filter(
      (e) => e.vault_id === vaultId && (e.status === 'active' || e.status === 'returning')
    )
  }

  function upsertExploration(exploration: Exploration, revision = ++sequence): void {
    runWrites.set(exploration.id, revision)
    const index = explorations.value.findIndex((e) => e.id === exploration.id)
    if (index !== -1) explorations.value[index] = exploration
    else explorations.value.push(exploration)

    if (exploration.status === 'active' || exploration.status === 'returning') {
      activeExplorations.value[exploration.id] = exploration
    } else {
      delete activeExplorations.value[exploration.id]
    }
  }

  function startSseSubscription(vaultId: string, token: string): void {
    stopSseSubscription()
    currentVaultId = vaultId

    const apiBase = import.meta.env.VITE_API_BASE_URL ?? ''
    sseInstance = useSse(`${apiBase}/api/v1/stream/exploration/${vaultId}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    void sseInstance.start()

    const seenEventKeys = new Set<string>()
    sseWatchStop = watch(
      () => sseInstance?.event.value,
      (evt) => {
        if (!evt || evt.event !== 'exploration') return
        const data = evt.data as Record<string, unknown> | undefined
        if (!data || typeof data.type !== 'string') return
        const explorationId = data.exploration_id as string | undefined
        if (data.type === 'exploration_complete' || data.type === 'exploration_recalled') {
          const rewards = (data.rewards ?? {
            caps: 0,
            items: [],
            experience: 0,
            distance: 0,
          }) as RewardsSummary
          const dwellerId = (data.dweller_id as string) ?? ''
          pendingSseRewards.value = {
            rewards,
            dwellerId,
            ...(explorationId ? { explorationId } : {}),
          }

          if (dwellerId && explorationId) {
            const dweller = dwellerFilter.dwellers.find((d) => d.id === dwellerId)
            const dwellerName = dweller ? `${dweller.first_name} ${dweller.last_name}` : 'Dweller'
            addPendingReport({
              explorationId,
              vaultId: currentVaultId,
              dwellerId,
              dwellerName,
              rewards,
            })
          }
          // The tick auto-completed the run: the dweller is back home, so the room
          // that rendered them as exploring has to be told without waiting for a poll.
          void dwellerFilter.refreshDwellerProjections(currentVaultId)
          return
        }

        if (data.type === 'exploration_deleted') {
          // The dweller is gone: close the journey locally without a reward report.
          const closed = explorationId
            ? (activeExplorations.value[explorationId] ??
              explorations.value.find((exploration) => exploration.id === explorationId))
            : undefined
          if (closed) closed.status = 'recalled'
          if (explorationId) delete activeExplorations.value[explorationId]
          return
        }

        if (data.type === 'exploration_returning') {
          const returning = explorationId
            ? (activeExplorations.value[explorationId] ??
              explorations.value.find((e) => e.id === explorationId))
            : undefined
          if (returning) {
            returning.status = 'returning'
            returning.return_started_at =
              (data.return_started_at as string) ?? returning.return_started_at
            returning.return_completes_at =
              (data.return_completes_at as string) ?? returning.return_completes_at
          }
          // A manual recall already toasts from its own action; only the tick-driven
          // finish needs a heads-up here.
          if (!data.recalled) {
            const dweller = dwellerFilter.dwellers.find((d) => d.id === data.dweller_id)
            const dwellerName = dweller ? `${dweller.first_name} ${dweller.last_name}` : 'Dweller'
            toast.info(`${dwellerName} is heading home`)
          }
          return
        }

        const exploration = explorationId
          ? (activeExplorations.value[explorationId] ??
            explorations.value.find((e) => e.id === explorationId))
          : undefined
        if (!exploration) return

        const eventRecord = data.event as ExplorationEvent | undefined
        if (eventRecord?.type && eventRecord.description) {
          const key = `${eventRecord.timestamp}|${eventRecord.type}|${eventRecord.description}`
          if (!seenEventKeys.has(key)) {
            seenEventKeys.add(key)
            exploration.events.push(eventRecord)
            if (eventRecord.type === 'equip') {
              const dwellerId = data.dweller_id
              if (typeof dwellerId === 'string' && dwellerId.length > 0) {
                void dwellerFilter.fetchDwellerDetails(dwellerId, true)
              }
              if (!explorationUpdatesDisabled()) {
                const dweller = dwellerFilter.dwellers.find((d) => d.id === data.dweller_id)
                const dwellerName = dweller
                  ? `${dweller.first_name} ${dweller.last_name}`
                  : 'Dweller'
                const description =
                  eventRecord.description.charAt(0).toLowerCase() + eventRecord.description.slice(1)
                toast.info(`${dwellerName} ${description}`)
              }
            }
          }
        }

        if (typeof data.total_caps_found === 'number')
          exploration.total_caps_found = data.total_caps_found
        if (typeof data.enemies_encountered === 'number')
          exploration.enemies_encountered = data.enemies_encountered
        if (typeof data.stimpaks === 'number') exploration.stimpaks = data.stimpaks
        if (typeof data.radaways === 'number') exploration.radaways = data.radaways
        if (typeof data.health === 'number') exploration.health = data.health
        if (typeof data.radiation === 'number') exploration.radiation = data.radiation
      }
    )
  }

  function stopSseSubscription(): void {
    if (sseWatchStop) {
      sseWatchStop()
      sseWatchStop = null
    }
    if (sseInstance) {
      sseInstance.stopReconnect()
      sseInstance.close()
      sseInstance = null
    }
  }

  function clearPendingSseRewards(): void {
    pendingSseRewards.value = null
  }

  function acknowledgeSseReward(dwellerId: string): void {
    const existingTimer = acknowledgedSseRewards.get(dwellerId)
    if (existingTimer) clearTimeout(existingTimer)
    acknowledgedSseRewards.set(
      dwellerId,
      setTimeout(() => acknowledgedSseRewards.delete(dwellerId), 30_000)
    )
  }

  function consumeAcknowledgedSseReward(dwellerId: string): boolean {
    const timer = acknowledgedSseRewards.get(dwellerId)
    if (!timer) return false
    clearTimeout(timer)
    acknowledgedSseRewards.delete(dwellerId)
    return true
  }

  function expeditionFrom(result: ExplorationRead | ExplorationCompleteResponse) {
    return 'exploration' in result ? result.exploration : result
  }

  async function mutateExpedition<T extends ExplorationRead | ExplorationCompleteResponse>(
    request: () => Promise<T>,
    failure: string,
    targetVault: string | undefined,
    departing?: string[]
  ): Promise<T | null> {
    const session = authStore.sessionGeneration
    const listed = listedVaultId
    const vault = useVaultStore()
    const active = vault.activeVaultId
    const stale = (vaultId = targetVault) =>
      session !== authStore.sessionGeneration ||
      (listed !== listedVaultId && listedVaultId !== vaultId) ||
      (active !== vault.activeVaultId && vault.activeVaultId !== vaultId)
    const loading = ++loadingRequest
    isLoading.value = true
    error.value = null
    try {
      const result = await request()
      const run = expeditionFrom(result)
      if (stale(run.vault_id)) return null
      upsertExploration(run as unknown as Exploration)
      if (departing) management.markPartyAway(departing, 'exploring')
      if ('exploration' in result) {
        if (result.rewards_summary)
          lastRewards.value = result.rewards_summary as unknown as RewardsSummary
        if (run.status === 'returning') toast.success('Dweller recalled — heading home')
        else if (result.rewards_summary) toast.success('Exploration completed successfully!')
      }
      // The receipt is authoritative. Reconcile health and room listings in the background.
      void dwellerFilter.refreshDwellerProjections(run.vault_id)
      return result
    } catch (err) {
      if (stale()) return null
      handleStoreError(err, failure)
      error.value = failure
      throw err
    } finally {
      if (loading === loadingRequest) isLoading.value = false
    }
  }

  function sendDwellerToWasteland(
    vaultId: string,
    dwellerId: string,
    duration: number,
    stimpaks: number = 0,
    radaways: number = 0,
    headingDegrees?: number
  ) {
    const body: ExplorationSendRequest = { dweller_id: dwellerId, duration, stimpaks, radaways }
    if (headingDegrees !== undefined) body.heading_degrees = headingDegrees
    return mutateExpedition(
      () => explorationApi.sendDwellerToWasteland(vaultId, body),
      'Failed to send dweller to wasteland',
      vaultId,
      [dwellerId]
    )
  }

  function dispatchToLocation(
    vaultId: string,
    dwellerIds: string[],
    locationId: string,
    supplies: { stimpaks: number; radaways: number } = { stimpaks: 0, radaways: 0 },
    purpose: 'clear' | 'trade' = 'clear'
  ) {
    return mutateExpedition(
      () => {
        if (!authStore.token) throw new Error('Not authenticated')
        return explorationApi.dispatchToLocation(vaultId, {
          dwellerIds,
          locationId,
          ...supplies,
          purpose,
        })
      },
      'Failed to dispatch dweller',
      vaultId,
      [...dwellerIds]
    )
  }

  async function redirectExploration(
    explorationId: string,
    target: RedirectTarget
  ): Promise<Exploration> {
    try {
      const exploration = (await explorationApi.redirect(
        explorationId,
        target
      )) as unknown as Exploration
      upsertExploration(exploration)
      return exploration
    } catch (err) {
      handleStoreError(err, 'Failed to redirect explorer')
      throw err
    }
  }
  async function answerTollbooth(
    vaultId: string,
    explorationId: string,
    boothId: string,
    choice: TollChoice
  ): Promise<Exploration> {
    try {
      const exploration = (await explorationApi.answerTollbooth(
        vaultId,
        explorationId,
        boothId,
        choice
      )) as unknown as Exploration
      upsertExploration(exploration)
      return exploration
    } catch (err) {
      handleStoreError(err, 'Failed to answer the tollbooth')
      throw err
    }
  }
  /** The way a dispatch to a known place would go: registry waypoints and its travel hours. */
  function previewRoute(vaultId: string, locationId: string): Promise<RoutePreview> {
    return explorationApi.previewRoute(vaultId, locationId)
  }
  async function fetchExplorationsByVault(
    vaultId: string,
    activeOnly = true,
    silent = false
  ): Promise<Exploration[]> {
    listedVaultId = vaultId
    const request = ++sequence
    listRequest = request
    const sameContext = captureRead()
    const isCurrent = () => request === listRequest && sameContext()
    const loading = silent ? null : ++loadingRequest
    if (!silent) {
      isLoading.value = true
      error.value = null
    }
    try {
      const fetched = (await explorationApi.getExplorationsByVault(vaultId, activeOnly)).map(
        fromExplorationShort
      )
      if (!isCurrent()) return fetched

      // Keep newer receipts and details without discarding unrelated rows from this poll.
      appliedList = request
      for (const [id, revision] of runWrites) {
        if (revision <= request) runWrites.delete(id)
      }
      const merged = fetched.filter((run) => !runWrites.has(run.id))
      merged.push(
        ...explorations.value.filter((run) => run.vault_id === vaultId && runWrites.has(run.id))
      )
      explorations.value = merged
      // The short list omits vitals received from expedition events.
      const previous = activeExplorations.value
      activeExplorations.value = {}
      merged
        .filter((e) => e.status === 'active' || e.status === 'returning')
        .forEach((e) => {
          const last = previous[e.id]
          if (last?.health != null) e.health ??= last.health
          if (last?.radiation != null) e.radiation ??= last.radiation
          activeExplorations.value[e.id] = e
        })

      // Deliberate: a silent refresh that succeeds clears a stale error so the
      // next poll can recover the UI. Do not guard this with `!silent`.
      error.value = null
      return merged
    } catch (err) {
      if (!silent && isCurrent()) {
        handleStoreError(err, 'Failed to fetch explorations')
        error.value = 'Failed to fetch explorations'
      }
      throw err
    } finally {
      if (loading === loadingRequest) isLoading.value = false
    }
  }

  async function fetchPartiesForActiveExplorations(vaultId: string): Promise<void> {
    const request = ++partyRequest
    const sameContext = captureRead()
    const isCurrent = () => request === partyRequest && sameContext()
    const activeRuns = Object.values(activeExplorations.value).filter(
      (run) => run.vault_id === vaultId
    )
    const nextPartyMap: Record<string, ExplorationPartyMember[]> = {}
    for (const exploration of activeRuns) {
      if (!isCurrent()) return
      try {
        nextPartyMap[exploration.id] = await explorationApi.getExplorationParty(
          vaultId,
          exploration.id
        )
      } catch (err) {
        handleStoreError(
          err,
          `Failed to fetch party for exploration ${exploration.id} in vault ${vaultId}`,
          false
        )
        nextPartyMap[exploration.id] = []
      }
    }
    if (!isCurrent()) return
    for (const id of Object.keys(nextPartyMap)) {
      if (!activeExplorations.value[id]) delete nextPartyMap[id]
    }
    explorationPartyMap.value = nextPartyMap
  }

  /**
   * Refresh the active exploration list. Initial loads keep the shared loading/error
   * state; polling callers pass `silent` so a background refresh never flaps it.
   */
  async function refreshActiveExplorations(
    vaultId: string,
    options: { includeParties?: boolean; silent?: boolean } = {}
  ): Promise<Exploration[]> {
    const pending = fetchExplorationsByVault(vaultId, true, options.silent ?? false)
    const request = listRequest
    const isCurrent = captureRead()
    const active = await pending
    if (options.includeParties && request === listRequest && isCurrent()) {
      await fetchPartiesForActiveExplorations(vaultId)
    }
    return active
  }

  async function fetchExplorationDetails(explorationId: string): Promise<Exploration> {
    const request = ++sequence
    const isCurrent = captureRead()
    try {
      const exploration = (await explorationApi.getExploration(
        explorationId
      )) as unknown as Exploration

      if (!isCurrent(exploration.vault_id) || request < (runWrites.get(explorationId) ?? 0))
        return exploration
      // An active-only list cannot supersede a direct link to an archived expedition.
      if (
        request < appliedList &&
        (exploration.status === 'active' ||
          exploration.status === 'returning' ||
          explorations.value.some((run) => run.id === explorationId))
      )
        return exploration
      // Update in explorations list, including direct links to completed runs
      // that are absent from the active-only collection.
      upsertExploration(exploration, request)

      return exploration
    } catch (err) {
      handleStoreError(err, 'Failed to fetch exploration details')
      throw err
    }
  }

  async function fetchExplorationProgress(explorationId: string): Promise<ExplorationProgress> {
    try {
      return (await explorationApi.getExplorationProgress(
        explorationId
      )) as unknown as ExplorationProgress
    } catch (err) {
      handleStoreError(err, 'Failed to fetch exploration progress')
      throw err
    }
  }

  function expeditionVault(explorationId: string) {
    return (
      explorations.value.find((run) => run.id === explorationId)?.vault_id ??
      useVaultStore().activeVaultId ??
      undefined
    )
  }

  function recallDweller(explorationId: string) {
    return mutateExpedition(
      () => explorationApi.recallDweller(explorationId),
      'Failed to recall dweller',
      expeditionVault(explorationId)
    )
  }

  function completeExploration(explorationId: string) {
    return mutateExpedition(
      () => explorationApi.completeExploration(explorationId),
      'Failed to complete exploration',
      expeditionVault(explorationId)
    )
  }

  function clearError(): void {
    error.value = null
  }

  async function resolveOverflowItem(
    explorationId: string,
    action: 'take' | 'sell',
    index: number
  ): Promise<OverflowResolution> {
    try {
      return toOverflowResolution(
        await explorationApi.resolveOverflowItem(explorationId, action, index)
      )
    } catch (err) {
      // Legacy reports are explained by the reward modal instead of a second error toast.
      if (!isNotFoundError(err)) {
        handleStoreError(err, action === 'take' ? 'Could not take item' : 'Could not sell item')
      }
      throw err
    }
  }

  async function resolveOverflowBulk(explorationId: string): Promise<OverflowResolution> {
    try {
      return toOverflowResolution(await explorationApi.sellOverflowBulk(explorationId))
    } catch (err) {
      // Legacy reports are explained by the reward modal instead of a second error toast.
      if (!isNotFoundError(err)) {
        handleStoreError(err, 'Could not sell junk and common gear')
      }
      throw err
    }
  }

  async function fetchPendingOverflow(vaultId: string): Promise<PendingOverflow[]> {
    try {
      return (await explorationApi.getPendingOverflow(vaultId)) as unknown as PendingOverflow[]
    } catch (err) {
      handleStoreError(err, 'Could not load pending exploration loot')
      throw err
    }
  }

  return {
    // State
    explorations,
    activeExplorations,
    explorationPartyMap,
    lastRewards,
    pendingSseRewards,
    isLoading,
    error,
    // Getters
    getExplorationByDwellerId,
    getActiveExplorationsForVault,
    // Actions
    sendDwellerToWasteland,
    dispatchToLocation,
    redirectExploration,
    answerTollbooth,
    previewRoute,
    fetchExplorationsByVault,
    fetchPartiesForActiveExplorations,
    refreshActiveExplorations,
    fetchExplorationDetails,
    fetchExplorationProgress,
    recallDweller,
    completeExploration,
    fetchPendingOverflow,
    resolveOverflowItem,
    resolveOverflowBulk,
    startSseSubscription,
    stopSseSubscription,
    clearPendingSseRewards,
    acknowledgeSseReward,
    consumeAcknowledgedSseReward,
    clearError,
  }
})
