import { defineStore } from 'pinia'
import { useLocalStorage } from '@vueuse/core'
import { usePolling } from '@/core/composables/usePolling'
import { ref, computed, watch } from 'vue'
import * as vaultApi from '../api/vault'
import { handleStoreError, getErrorMessage } from '@/core/utils/errorHandler'
import { useSse } from '@/core/composables/useEventStream'
import { getAuthToken } from '@/core/utils/authToken'
import { useToast } from '@/core/composables/useToast'
import { useStorageStore } from '@/modules/storage/stores/storage'
import { refreshNukaColaCount } from '@/modules/vault/composables/useNukaColaCount'
import type { DwellerTickSnapshot } from '@/modules/dwellers/models/dweller'
import type { components } from '@/core/types/api.generated'

// Use generated API types
type VaultReadWithNumbers = components['schemas']['VaultReadWithNumbers']
type GameState = vaultApi.GameState

export type VaultWithNumbers = VaultReadWithNumbers
export type VaultScenarioOption = components['schemas']['VaultScenarioRead']
/** Difficulty mode chosen at vault creation; immutable afterwards. */
export type VaultMode = components['schemas']['VaultModeEnum']
export const MAX_USER_VAULTS = 3

type ResourceName = 'power' | 'food' | 'water'
type ResourceRates = Record<ResourceName, number>

interface ResourceTickUpdate {
  power?: number
  food?: number
  water?: number
  events?: {
    production?: Partial<ResourceRates>
    consumption?: Partial<ResourceRates>
  }
}

interface CraftingTickUpdate {
  completed?: number
}

interface GameTickUpdate {
  vault_id?: string
  seconds_passed?: number
  updates?: {
    resources?: ResourceTickUpdate
    crafting?: CraftingTickUpdate
    dweller_snapshot?: DwellerTickSnapshot[]
    /** Vault 99 or 66 committed a vote this tick. */
    election?: boolean
  }
}

const resourceNames: ResourceName[] = ['power', 'food', 'water']

export const useVaultStore = defineStore('vault', () => {
  const toast = useToast()
  // State
  const vaults = ref<VaultWithNumbers[]>([])
  const scenarioOptions = ref<VaultScenarioOption[]>([])
  // Numbers a seeded wasteland signal owns; the picker refuses them up front.
  const reservedNumbers = ref<number[]>([])
  const selectedVaultId = useLocalStorage<string | null>('selectedVaultId', null)
  const loadedVaults = ref<Record<string, VaultWithNumbers>>({})
  const resourceRates = ref<Record<string, ResourceRates>>({})
  const activeVaultId = ref<string | null>(null)
  const isLoading = ref(false)
  const gameState = ref<GameState | null>(null)
  let gameTickSse: ReturnType<typeof useSse> | null = null
  let stopTickWatch: (() => void) | null = null
  let sessionGeneration = 0
  // Vault the live SSE belongs to, so re-asserting the same stream is a no-op.
  let streamingVaultId: string | null = null
  // Most recently requested vault id; a stale GET for an older id only caches.
  let mostRecentlyRequestedVaultId: string | null = null
  // Deduplicates concurrent loads for the same vault id.
  const inFlightLoads = new Map<string, Promise<void>>()
  // Monotonic per-vault read epoch. A read that started before a mutation must not
  // land on top of the post-mutation refresh, so the newest *issued* read wins.
  const readEpochs = new Map<string, number>()

  function beginVaultRead(id: string): number {
    const epoch = (readEpochs.get(id) ?? 0) + 1
    readEpochs.set(id, epoch)
    return epoch
  }

  function isCurrentVaultRead(id: string, epoch: number): boolean {
    return readEpochs.get(id) === epoch
  }

  // Polling control
  const {
    pause: pausePolling,
    resume: resumePolling,
    isActive: isPollingActive,
  } = usePolling(
    async () => {
      const vaultId = activeVaultId.value
      if (vaultId) {
        const data = await vaultApi.getVault(vaultId)
        if (activeVaultId.value === vaultId && loadedVaults.value[vaultId]) {
          loadedVaults.value[vaultId] = data
        }
      }
    },
    { interval: 10000, immediate: false }
  )

  pausePolling()

  // Getters
  const selectedVault = computed(
    () => vaults.value.find((vault) => vault.id === selectedVaultId.value) || null
  )
  const activeVault = computed(() =>
    activeVaultId.value ? loadedVaults.value[activeVaultId.value] : null
  )
  const loadedVaultIds = computed(() => Object.keys(loadedVaults.value))
  // activeVaultId is in-memory only; fall back to the persisted selection so
  // navigation survives a reload.
  const currentVaultId = computed(() => activeVaultId.value ?? selectedVaultId.value)

  // Actions
  async function fetchVaults(): Promise<boolean> {
    const requestGeneration = sessionGeneration
    try {
      const data = await vaultApi.getVaults()
      if (requestGeneration !== sessionGeneration) return false
      vaults.value = data
      return true
    } catch (error) {
      handleStoreError(error, 'Failed to fetch vaults')
      return false
    }
  }

  async function fetchScenarioOptions(): Promise<boolean> {
    try {
      const options = await vaultApi.getScenarioOptions()
      scenarioOptions.value = Array.isArray(options) ? options : []
      return true
    } catch (error) {
      handleStoreError(error, 'Failed to fetch scenario options')
      return false
    }
  }

  async function fetchReservedNumbers(): Promise<boolean> {
    try {
      const numbers = await vaultApi.getReservedNumbers()
      reservedNumbers.value = Array.isArray(numbers) ? numbers : []
      return true
    } catch (error) {
      // The create path still refuses a reserved number; the picker just cannot warn early.
      handleStoreError(error, 'Failed to fetch reserved vault numbers', false)
      return false
    }
  }

  async function createVault(
    number: number,
    boosted: boolean,
    vaultMode: VaultMode = 'standard',
    scenario?: string | null
  ) {
    if (!(await fetchVaults())) return null
    if (vaults.value.length >= MAX_USER_VAULTS) {
      toast.warning(`Creating another vault is prohibited. Limit: ${MAX_USER_VAULTS} vaults.`)
      return null
    }

    try {
      const created = await vaultApi.createVault({
        number,
        boosted,
        vault_mode: vaultMode,
        ...(scenario ? { scenario } : {}),
      })
      // Best-effort refresh: a failed GET must not fail a successful creation (a retry would duplicate the vault).
      await fetchVaults()
      return created.id
    } catch (error) {
      handleStoreError(error, 'Failed to create vault')
      return null
    }
  }

  async function deleteVault(id: string, hardDelete = false) {
    try {
      await vaultApi.deleteVault(id, hardDelete)

      vaults.value = vaults.value.filter((vault) => vault.id !== id)
      if (loadedVaults.value[id]) {
        delete loadedVaults.value[id]
      }
      if (activeVaultId.value === id) {
        activeVaultId.value = Object.keys(loadedVaults.value)[0] || null
      }
      if (selectedVaultId.value === id) {
        selectedVaultId.value = activeVaultId.value
      }

      // Show appropriate notification
      if (hardDelete) {
        toast.warning('Vault permanently deleted')
      } else {
        console.info('Vault soft deleted - Data preserved for potential recovery')
      }
    } catch (error) {
      handleStoreError(error, 'Failed to delete vault')
    }
  }

  async function ensureVaultLoaded(id: string): Promise<void> {
    return loadVault(id, false)
  }

  async function revalidateVault(id: string): Promise<void> {
    return loadVault(id, true)
  }

  async function loadVault(id: string, revalidate: boolean): Promise<void> {
    if (!id) return
    mostRecentlyRequestedVaultId = id

    const inFlight = inFlightLoads.get(id)
    if (inFlight) return inFlight

    if (!revalidate && loadedVaults.value[id]) {
      adoptVault(id)
      return
    }

    const requestGeneration = sessionGeneration
    const readEpoch = beginVaultRead(id)
    isLoading.value = true
    const loadPromise = (async () => {
      try {
        const data = await vaultApi.getVault(id)
        if (requestGeneration !== sessionGeneration || !isCurrentVaultRead(id, readEpoch)) return
        loadedVaults.value[id] = data
        if (mostRecentlyRequestedVaultId === id) {
          adoptVault(id)
        }
      } catch (error) {
        const isCurrent =
          requestGeneration === sessionGeneration && mostRecentlyRequestedVaultId === id
        handleStoreError(error, 'Failed to load vault', isCurrent)
        throw error
      } finally {
        if (requestGeneration === sessionGeneration) {
          inFlightLoads.delete(id)
          isLoading.value = inFlightLoads.size > 0
        }
      }
    })()
    inFlightLoads.set(id, loadPromise)
    return loadPromise
  }

  function adoptVault(id: string): void {
    if (activeVaultId.value !== id) {
      gameState.value = null
    }
    activeVaultId.value = id
    selectedVaultId.value = id
    if (!gameState.value?.is_paused) {
      startResourcePolling(id)
    }
  }

  function applyCaps(id: string, caps: number): void {
    const vault = loadedVaults.value[id]
    if (!vault || vault.bottle_caps === caps) return
    loadedVaults.value[id] = { ...vault, bottle_caps: caps }
  }

  /** Mirror a pause/resume into every cached copy of the vault row. */
  function patchVaultRuntimeState(
    id: string,
    patch: Pick<VaultWithNumbers, 'runtime_state' | 'paused_at'>
  ): void {
    const listed = vaults.value.find((candidate) => candidate.id === id)
    if (listed) Object.assign(listed, patch)
    const loaded = loadedVaults.value[id]
    if (loaded) loadedVaults.value[id] = { ...loaded, ...patch }
  }

  async function refreshVault(id: string) {
    const requestGeneration = sessionGeneration
    const readEpoch = beginVaultRead(id)
    try {
      const data = await vaultApi.getVault(id)
      if (requestGeneration !== sessionGeneration || !isCurrentVaultRead(id, readEpoch)) return
      loadedVaults.value[id] = data
      if (
        (activeVaultId.value === id || activeVaultId.value === null) &&
        (!mostRecentlyRequestedVaultId || mostRecentlyRequestedVaultId === id)
      ) {
        adoptVault(id)
      }
    } catch (error) {
      handleStoreError(error, 'Failed to refresh vault')
      throw error
    }
  }

  function setActiveVault(id: string) {
    if (loadedVaults.value[id]) {
      activeVaultId.value = id
      selectedVaultId.value = id
    }
  }

  function closeVaultTab(id: string) {
    if (loadedVaults.value[id]) {
      delete loadedVaults.value[id]
      if (activeVaultId.value === id) {
        activeVaultId.value = Object.keys(loadedVaults.value)[0] || null
        stopGameTickSse()
      }
    }
  }

  function currentSessionGeneration(): number {
    return sessionGeneration
  }

  function clearSession(): void {
    ++sessionGeneration
    stopResourcePolling()
    inFlightLoads.clear()
    mostRecentlyRequestedVaultId = null
    vaults.value = []
    loadedVaults.value = {}
    resourceRates.value = {}
    activeVaultId.value = null
    selectedVaultId.value = null
    gameState.value = null
    isLoading.value = false
  }

  let gameStateRead = 0
  async function fetchGameState(vaultId: string) {
    const request = ++gameStateRead
    const generation = sessionGeneration
    try {
      const data = await vaultApi.getGameState(vaultId)
      if (
        request === gameStateRead &&
        generation === sessionGeneration &&
        activeVaultId.value === vaultId
      ) {
        gameState.value = data
        if (data.is_paused) {
          stopResourcePolling()
        } else {
          startResourcePolling(vaultId)
        }
      }
      return data
    } catch (error) {
      handleStoreError(error, 'Failed to fetch game state')
      throw error
    }
  }

  function refreshOffice(vaultId: string) {
    void import('@/modules/social/stores/petitionBoard').then(({ usePetitionBoardStore }) =>
      usePetitionBoardStore().refreshIfCurrent(vaultId)
    )
  }

  async function pauseVault(vaultId: string) {
    try {
      const data = await vaultApi.pauseVault(vaultId)
      // The selection list renders runtime_state per vault; a pause issued from the
      // vault card must not leave that card claiming production.
      patchVaultRuntimeState(vaultId, {
        runtime_state: 'paused',
        paused_at: data.paused_at ?? null,
      })
      if (activeVaultId.value === vaultId) {
        ++gameStateRead
        gameState.value = {
          ...gameState.value,
          is_paused: true,
          paused_at: data.paused_at,
        }
        stopResourcePolling()
        refreshOffice(vaultId)
      }
      return data
    } catch (error) {
      handleStoreError(error, 'Failed to pause vault')
      throw error
    }
  }

  /** `refreshClocks` loads what the resume deferred, before the screen starts running again. */
  async function resumeVault(vaultId: string, refreshClocks?: () => Promise<void>) {
    try {
      const data = await vaultApi.resumeVault(vaultId)
      await refreshClocks?.()
      patchVaultRuntimeState(vaultId, { runtime_state: 'online', paused_at: null })
      if (activeVaultId.value === vaultId) {
        ++gameStateRead
        gameState.value = {
          ...gameState.value,
          is_paused: false,
          resumed_at: data.resumed_at,
        }
        startResourcePolling(vaultId)
        refreshOffice(vaultId)
      }
      return data
    } catch (error) {
      handleStoreError(error, 'Failed to resume vault')
      throw error
    }
  }

  async function pingPresence(vaultId: string): Promise<void> {
    try {
      await vaultApi.pingPresence(vaultId)
    } catch (error) {
      handleStoreError(error, 'Failed to send presence heartbeat', false)
    }
  }

  function startGameTickSse(vaultId: string, tokenOverride?: string): void {
    stopGameTickSse()
    const token = tokenOverride ?? getAuthToken()
    if (!token) return
    const apiBase = import.meta.env.VITE_API_BASE_URL ?? ''
    const stream = useSse(`${apiBase}/api/v1/stream/game/${vaultId}/ticks`, {
      headers: { Authorization: `Bearer ${token}` },
    })
    gameTickSse = stream
    streamingVaultId = vaultId
    void stream.start()

    stopTickWatch = watch(
      () => stream.event.value,
      (evt) => {
        if (!evt || evt.event !== 'tick') return
        useStorageStore().refreshIfActive(vaultId)
        const tickData = (evt.data as { results?: GameTickUpdate } | null | undefined)?.results
        if (!tickData) return
        if (tickData.vault_id && tickData.vault_id !== vaultId) return
        // A vote refreshes the board whatever the player's notification preferences.
        if (tickData.updates?.election) refreshOffice(vaultId)
        const resourceUpdate = tickData.updates?.resources
        const vault = loadedVaults.value[vaultId]
        if (resourceUpdate && vault) {
          const resourceValues = Object.fromEntries(
            resourceNames
              .filter((resource) => typeof resourceUpdate[resource] === 'number')
              .map((resource) => [resource, resourceUpdate[resource]])
          ) as Partial<Pick<VaultWithNumbers, ResourceName>>
          loadedVaults.value[vaultId] = { ...vault, ...resourceValues }

          const secondsPassed = tickData.seconds_passed
          if (typeof secondsPassed === 'number' && secondsPassed > 0) {
            const production = resourceUpdate.events?.production ?? {}
            const consumption = resourceUpdate.events?.consumption ?? {}
            resourceRates.value[vaultId] = Object.fromEntries(
              resourceNames.map((resource) => [
                resource,
                (((production[resource] ?? 0) - (consumption[resource] ?? 0)) / secondsPassed) * 60,
              ])
            ) as ResourceRates
          }
        }

        // A finished workshop order surfaces beyond the bell (progression red line).
        const completedOrders = tickData.updates?.crafting?.completed ?? 0
        if (completedOrders > 0) {
          toast.success(
            completedOrders === 1
              ? 'A workshop order is ready to collect'
              : `${completedOrders} workshop orders are ready to collect`
          )
        }

        const dwellerSnapshot = tickData.updates?.dweller_snapshot
        if (Array.isArray(dwellerSnapshot)) {
          const generation = sessionGeneration
          void import('@/modules/dwellers/stores/dwellerFilter')
            .then(({ useDwellerFilterStore }) => {
              if (sessionGeneration !== generation) return
              if (streamingVaultId !== vaultId) return
              if (activeVaultId.value && activeVaultId.value !== vaultId) return
              useDwellerFilterStore().applyDwellerTick(vaultId, dwellerSnapshot)
            })
            .catch((error: unknown) => {
              handleStoreError(error, 'Failed to load the dweller tick applier', false)
            })
        }
      }
    )
  }

  function ensureVaultStream(vaultId: string): void {
    if (streamingVaultId !== vaultId) {
      startGameTickSse(vaultId)
    }
  }

  function stopGameTickSse(): void {
    stopTickWatch?.()
    stopTickWatch = null
    if (gameTickSse) {
      gameTickSse.stopReconnect()
      gameTickSse.close()
      gameTickSse = null
    }
    streamingVaultId = null
  }

  function startResourcePolling(vaultId?: string) {
    if (!isPollingActive.value) {
      resumePolling()
    }
    if (vaultId) {
      ensureVaultStream(vaultId)
    }
  }

  function stopResourcePolling() {
    stopGameTickSse()
    pausePolling()
  }

  return {
    // State
    vaults,
    scenarioOptions,
    reservedNumbers,
    selectedVaultId,
    loadedVaults,
    resourceRates,
    activeVaultId,
    isLoading,
    gameState,
    // Getters
    selectedVault,
    activeVault,
    currentVaultId,
    loadedVaultIds,
    // Actions
    fetchVaults,
    fetchScenarioOptions,
    fetchReservedNumbers,
    createVault,
    deleteVault,
    ensureVaultLoaded,
    revalidateVault,
    refreshVault,
    applyCaps,
    currentSessionGeneration,
    setActiveVault,
    closeVaultTab,
    clearSession,
    fetchGameState,
    pauseVault,
    resumeVault,
    pingPresence,
    startResourcePolling,
    stopResourcePolling,
    startGameTickSse,
    stopGameTickSse,
  }
})

/**
 * Which projections a mutation can make stale. Each flag names a cache a
 * caller knows it touched; passing no flags (the default) refreshes all of
 * them, because a narrower guess is what let derived totals go stale.
 */
export interface VaultProjections {
  /** Vault payload: `bottle_caps`, `stimpack`, `radaway`, `resource_warnings`. */
  caps?: boolean
  /** Vault payload resources (power/food/water) — same read as `caps`. */
  resources?: boolean
  /** Storage payload: item lists, `used_space`, `utilization_pct`, maintenance. */
  items?: boolean
  /** Stored supplies (`stimpack`/`radaway`) and the Nuka-Cola bottle count. */
  supplies?: boolean
}

interface ProjectionRefresh {
  source: string
  run: () => Promise<unknown>
}

/**
 * Re-read every cache a caps/items/supplies mutation can make stale: the vault
 * payload, the storage cache (items, used space, maintenance) and the shared
 * Nuka-Cola bottle count. Mutating actions call this after a successful write;
 * polling and read paths must not.
 *
 * Never rejects: every source settles independently and a failure is logged
 * only, so a mutation that succeeded is never reported as failed.
 */
export async function invalidateVaultProjections(
  vaultId: string,
  opts: VaultProjections = {}
): Promise<void> {
  if (!vaultId) return

  // A selective call runs only the sources its flags name; the default
  // (no flags) runs all three.
  const selective = Object.keys(opts).length > 0
  const wants = (...keys: (keyof VaultProjections)[]): boolean =>
    !selective || keys.some((key) => opts[key] === true)

  const refreshes: ProjectionRefresh[] = []
  if (wants('caps', 'resources')) {
    refreshes.push({ source: 'vault', run: () => useVaultStore().refreshVault(vaultId) })
  }
  if (wants('items', 'supplies')) {
    // `refresh` retargets the storage store and blanks its cache when the id
    // differs, so completing a mutation for a vault the user has navigated away
    // from would empty the live storage view. Refresh only the vault the store
    // already owns; a later visit reloads on mount.
    refreshes.push({
      source: 'storage',
      run: () => {
        const storage = useStorageStore()
        if (storage.vaultId && storage.vaultId !== vaultId) return Promise.resolve()
        return storage.refresh(vaultId)
      },
    })
    refreshes.push({ source: 'nuka-cola', run: () => refreshNukaColaCount(vaultId) })
  }

  // The async wrapper turns a synchronous throw inside a source into a
  // rejection, so one bad source cannot abort the batch.
  const settled = await Promise.allSettled(refreshes.map(async ({ run }) => run()))
  settled.forEach((result, index) => {
    if (result.status === 'rejected') {
      console.warn(
        `Vault ${vaultId}: ${refreshes[index].source} projections stayed stale: ${getErrorMessage(result.reason)}`
      )
    }
  })
}
