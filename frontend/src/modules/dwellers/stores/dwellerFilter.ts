import { ref, computed, watch } from 'vue'
import { defineStore } from 'pinia'
import { useLocalStorage } from '@vueuse/core'
import type { Dweller, DwellerShort, DwellerTickSnapshot } from '@/modules/dwellers/models/dweller'
import {
  getEffectiveMaxHealth,
  hasLowHappiness,
  needsCare,
  GENDER_CONFIG_MAP,
  RACE_CONFIG_MAP,
  RARITY_CONFIG_MAP,
} from '@/modules/dwellers/models/dweller'
import {
  DEFAULT_TABLE_COLUMNS,
  DWELLER_TABLE_PRESETS,
  canonicalColumnOrder,
  normalizeTableColumns,
  type DwellerTableColumnId,
} from '@/modules/dwellers/models/dwellerTable'
import {
  getDweller,
  getDwellersByVault,
  type DwellerQueryParams,
} from '@/modules/dwellers/services/dwellerService'
import { handleStoreError } from '@/core/utils/errorHandler'
import { useAsyncAction } from '@/core/composables/useAsyncAction'
import { useFeatureFlagsStore } from '@/core/stores/featureFlags'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { useRoomStore } from '@/modules/rooms/stores/room'

/**
 * Non-null limit for complete-fetch requests (fetchAllDwellers). The backend
 * default limit is 100; this ensures ALL dwellers are returned for dashboard
 * aggregates regardless of vault population.
 */
export const ALL_DWELLERS_FETCH_LIMIT = 1000

export const DWELLER_LIST_CHANGED_MESSAGE = 'Dweller list changed while loading. Try again.'

export const DWELLER_STATUSES = [
  'idle',
  'working',
  'exploring',
  'questing',
  'training',
  'resting',
  'fighting',
  'raiding',
  'dead',
] as const
export type DwellerStatus = (typeof DWELLER_STATUSES)[number]

export const DWELLER_ROSTER_FOCUSES = ['all', 'low_happiness', 'needs_care'] as const
export type DwellerRosterFocus = (typeof DWELLER_ROSTER_FOCUSES)[number]

export function matchesRosterFocus(dweller: DwellerShort, focus: DwellerRosterFocus): boolean {
  if (focus === 'low_happiness') return hasLowHappiness(dweller)
  if (focus === 'needs_care') return needsCare(dweller)
  return true
}

export const DWELLER_AGE_GROUPS = ['child', 'teen', 'adult', 'elder', 'all'] as const
export type DwellerAgeGroup = (typeof DWELLER_AGE_GROUPS)[number]

export interface DwellerWithStatus extends DwellerShort {
  status: DwellerStatus
}

export interface DwellerStatusCounts {
  /** Matched dwellers across every status, including dead. */
  all: number
  /** Matched dwellers per status; every status key is present and zero-initialized. */
  byStatus: Record<DwellerStatus, number>
}

export interface DwellerGenderCounts {
  /** Matched dwellers across every gender. */
  all: number
  /** Matched dwellers per gender; every known gender key is present and zero-initialized. */
  byGender: Record<string, number>
}

export interface DwellerRarityCounts {
  /** Matched dwellers across every rarity. */
  all: number
  /** Matched dwellers per rarity; every known rarity key is present and zero-initialized. */
  byRarity: Record<string, number>
}

export interface DwellerRaceCounts {
  /** Matched dwellers across every race. */
  all: number
  /** Matched dwellers per race; every known race key is present and zero-initialized. */
  byRace: Record<string, number>
}

export const DWELLER_SORT_KEYS = [
  'name',
  'level',
  'happiness',
  'health',
  'strength',
  'perception',
  'endurance',
  'charisma',
  'intelligence',
  'agility',
  'luck',
] as const
export type DwellerSortBy = (typeof DWELLER_SORT_KEYS)[number]

export const SORT_DIRECTIONS = ['asc', 'desc'] as const
export type SortDirection = (typeof SORT_DIRECTIONS)[number]

function isOneOf<T extends string>(values: readonly T[]): (value: unknown) => value is T {
  return (value: unknown): value is T =>
    typeof value === 'string' && (values as readonly string[]).includes(value)
}

export const isDwellerRosterFocus = isOneOf(DWELLER_ROSTER_FOCUSES)
export const isDwellerStatus = isOneOf(DWELLER_STATUSES)
export const isDwellerAgeGroup = isOneOf(DWELLER_AGE_GROUPS)
export const isDwellerGender = isOneOf(Object.keys(GENDER_CONFIG_MAP))
export const isDwellerRarity = isOneOf(Object.keys(RARITY_CONFIG_MAP))
export const isDwellerSortBy = isOneOf(DWELLER_SORT_KEYS)
export const isSortDirection = isOneOf(SORT_DIRECTIONS)

/**
 * Roster ordering, shared by the store and the unassigned panel. The second copy that
 * lived in UnassignedDwellers had already drifted on how a missing stat sorts.
 */
function healthRatio(dweller: DwellerShort): number {
  const maxHealth =
    dweller.effective_max_health ?? getEffectiveMaxHealth(dweller.radiation, dweller.max_health)
  return dweller.health / Math.max(1, maxHealth)
}

export function compareDwellers(
  a: DwellerShort,
  b: DwellerShort,
  sortBy: DwellerSortBy,
  direction: SortDirection,
  focus?: DwellerRosterFocus
): number {
  const isCareHealthSort = sortBy === 'health' && focus === 'needs_care'
  const comparison =
    sortBy === 'name'
      ? `${a.first_name} ${a.last_name}`
          .toLowerCase()
          .localeCompare(`${b.first_name} ${b.last_name}`.toLowerCase())
      : isCareHealthSort
        ? healthRatio(a) - healthRatio(b)
        : (a[sortBy] ?? 0) - (b[sortBy] ?? 0)

  if (isCareHealthSort && comparison === 0) return a.id.localeCompare(b.id)
  return direction === 'asc' ? comparison : -comparison
}

/** `all` means unfiltered, so the roster and the facet counts share one definition. */
export function matchesAgeGroup(dweller: DwellerShort, ageGroup: DwellerAgeGroup): boolean {
  return ageGroup === 'all' || dweller.age_group === ageGroup
}
export type DwellerViewMode = 'list' | 'grid' | 'table'
/** Every facet a chip preview can narrow by; the counted facet is excluded by callers. */
type FacetFilters = {
  status: DwellerStatus | 'all'
  ageGroup: DwellerAgeGroup
  gender: string
  rarity: string
  race: string
  faction: string
}
type DwellerFetchOptions = {
  focus?: DwellerRosterFocus
  status?: DwellerStatus | 'all'
  ageGroup?: DwellerAgeGroup
  gender?: string
  rarity?: string
  race?: string
  faction?: string
  search?: string
  sortBy?: string
  order?: 'asc' | 'desc'
  skip?: number
  limit?: number
  signal?: AbortSignal
}

interface DetailRead {
  promise: Promise<Dweller | null>
  resolve: (result: Dweller | null | Promise<Dweller | null>) => void
}

export const useDwellerFilterStore = defineStore('dwellerFilter', () => {
  const authStore = useAuthStore()
  // State
  const dwellers = ref<DwellerShort[]>([])
  const allDwellers = ref<DwellerShort[]>([])
  const detailedDwellers = ref<Record<string, Dweller | null>>({})
  let dwellersRequestSeq = 0
  const detailReads = new Map<string, DetailRead>()

  function clearDetailReads() {
    for (const read of detailReads.values()) read.resolve(null)
    detailReads.clear()
  }

  // Vault-scoped request tracking for fetchAllDwellers: results are applied
  // only when they still match the active vault and the latest request.
  let allDwellersVaultId: string | null = null
  let allDwellersRequestSeq = 0
  let allDwellersAppliedSeq = 0
  const allDwellersLoadedVaultId = ref<string | null>(null)
  let allDwellersInFlight: { vaultId: string; session: number; promise: Promise<boolean> } | null =
    null

  let latestTick: { vaultId: string; delta: Map<string, DwellerTickSnapshot> } | null = null
  let tickEpoch = 0

  // A background roster read can straddle an optimistic move and its confirmation.
  // Keep just the assignment fields in that case, accepting unrelated server updates.
  let moveVersion = 0
  const moves = new Map<string, number>()
  function trackRoomMove(id: string, pending: boolean) {
    moves.set(id, pending ? Infinity : ++moveVersion)
  }

  function preserveMoves(rows: DwellerShort[], version: number) {
    if (!moves.size) return
    for (const row of rows) {
      if ((moves.get(row.id) ?? 0) <= version) continue
      const local =
        allDwellers.value.find((d) => d.id === row.id) ??
        dwellers.value.find((d) => d.id === row.id)
      if (local) {
        row.room_id = local.room_id
        row.status = local.status
        row.apprentice_stat = local.apprentice_stat
      }
    }
  }

  function mergeTickFields(
    list: DwellerShort[],
    delta: Map<string, DwellerTickSnapshot>,
    reconcile = false
  ): DwellerShort[] {
    // Preserve row and list identity for unchanged snapshots so the room grid
    // and roster don't both invalidate on every server tick.
    let changed = false
    const rows: DwellerShort[] = []
    for (const row of list) {
      const next = delta.get(row.id)
      if (!next && reconcile) {
        changed = true
        continue
      }
      if (next && Object.entries(next).some(([key, value]) => Reflect.get(row, key) !== value)) {
        rows.push({ ...row, ...next } as DwellerShort)
        changed = true
      } else rows.push(row)
    }
    return changed ? rows : list
  }

  function patchDwellerDetails(delta: Map<string, DwellerTickSnapshot>): void {
    const roomStore = useRoomStore()
    for (const [id, d] of delta) {
      const detail = detailedDwellers.value[id]
      if (!detail) continue
      const { room_id, id: _id, ...fields } = d
      detailedDwellers.value[id] = {
        ...detail,
        ...fields,
        room_id,
        room:
          room_id === null
            ? null
            : (roomStore.rooms.find((room) => room.id === room_id) ?? detail.room),
      } as Dweller
    }
  }

  /** Keep cached detail objects in step with a roster refresh.
   *
   * Dispatch and recall refresh the roster but not the cached detail, so an open
   * dweller page kept the old status and its Equipment tab stayed unlocked until
   * the next tick. The roster row is authoritative for status and room; other
   * detail fields (equipment, bio) are untouched.
   */
  function patchDetailedFromRoster(rows: DwellerShort[]): void {
    const roomStore = useRoomStore()
    for (const row of rows) {
      const detail = detailedDwellers.value[row.id]
      if (!detail) continue
      const roomId = row.room_id ?? null
      const cachedRoomId = (detail as Dweller & { room_id?: string | null }).room_id ?? null
      const resolvedRoom =
        roomId === null ? null : roomStore.rooms.find((room) => room.id === roomId)
      if (
        detail.status === row.status &&
        cachedRoomId === roomId &&
        (resolvedRoom?.id ?? detail.room?.id ?? null) === roomId
      )
        continue
      detailedDwellers.value[row.id] = {
        ...detail,
        status: row.status,
        room_id: roomId,
        room: resolvedRoom ?? (detail.room?.id === roomId ? detail.room : null),
      }
    }
  }

  function reapplyLatestTick(
    vaultId: string,
    target: 'dwellers' | 'allDwellers',
    knownIds: Set<string>
  ): void {
    const latest = latestTick
    if (!latest || latest.vaultId !== vaultId) return
    const delta = latest.delta
    const mergeKnown = (list: DwellerShort[]) =>
      mergeTickFields(
        list.filter((d) => !knownIds.has(d.id) || delta.has(d.id)),
        delta
      )
    if (target === 'dwellers') dwellers.value = mergeKnown(dwellers.value)
    else allDwellers.value = mergeKnown(allDwellers.value)
    patchDwellerDetails(delta)
    for (const id of knownIds) {
      if (!delta.has(id)) delete detailedDwellers.value[id]
    }
  }

  const cacheIdentity = computed(() => authStore.user?.id ?? authStore.sessionGeneration)

  watch(
    [cacheIdentity, () => authStore.token, () => authStore.sessionGeneration],
    () => {
      detailedDwellers.value = {}
      moves.clear()
      clearDetailReads()
      ++allDwellersRequestSeq
      allDwellersInFlight = null
      allDwellersVaultId = null
      allDwellers.value = []
      allDwellersLoadedVaultId.value = null
    },
    { flush: 'sync' }
  )

  watch(
    [() => authStore.sessionGeneration, () => authStore.user?.id],
    () => {
      dwellers.value = []
      ++dwellersRequestSeq
    },
    { flush: 'sync' }
  )

  function toQueryParams(options: DwellerFetchOptions = {}): DwellerQueryParams {
    return {
      focus: options.focus !== 'all' ? options.focus : undefined,
      status: options.status !== 'all' ? options.status : undefined,
      ageGroup: options.ageGroup !== 'all' ? options.ageGroup : undefined,
      gender: options.gender !== 'all' ? options.gender : undefined,
      rarity: options.rarity !== 'all' ? options.rarity : undefined,
      race: options.race !== 'all' ? options.race : undefined,
      faction: options.faction !== 'all' ? options.faction : undefined,
      search: options.search,
      sortBy: options.sortBy,
      order: options.order,
      skip: options.skip,
      limit: options.limit,
      signal: options.signal,
    }
  }

  const { run: runFetchDwellers, isLoading } = useAsyncAction(
    async (vaultId: string, options?: DwellerFetchOptions) => {
      // An off-vault read must not bump the request counter or supersede the active vault's page.
      const activeVaultAtStart = useVaultStore().activeVaultId
      if (activeVaultAtStart && activeVaultAtStart !== vaultId) return
      const beforeMoves = moveVersion
      const requestSeq = ++dwellersRequestSeq
      const session = authStore.sessionGeneration
      const tickEpochAtStart = tickEpoch
      const knownIds = new Set(dwellers.value.map((d) => d.id))
      const data = await getDwellersByVault(vaultId, toQueryParams(options))
      const activeVaultId = useVaultStore().activeVaultId
      if (
        requestSeq === dwellersRequestSeq &&
        session === authStore.sessionGeneration &&
        (!activeVaultId || activeVaultId === vaultId)
      ) {
        preserveMoves(data, beforeMoves)
        dwellers.value = data
        patchDetailedFromRoster(data)
        if (tickEpoch !== tickEpochAtStart) reapplyLatestTick(vaultId, 'dwellers', knownIds)
      }
    },
    { context: 'Failed to fetch dwellers', showToast: false }
  )

  const featureFlags = useFeatureFlagsStore()

  // Filter and sort state (persisted in localStorage)
  const filterFocus = useLocalStorage<DwellerRosterFocus>('dwellerFilterFocus', 'all', {
    serializer: {
      read: (raw) => (isDwellerRosterFocus(raw) ? raw : 'all'),
      write: (value) => value,
    },
  })
  const filterStatus = useLocalStorage<DwellerStatus | 'all'>('dwellerFilterStatus', 'all')
  const filterAgeGroup = useLocalStorage<DwellerAgeGroup>('dwellerFilterAgeGroup', 'all')
  const filterGender = useLocalStorage<string>('dwellerFilterGender', 'all')
  const filterRarity = useLocalStorage<string>('dwellerFilterRarity', 'all')
  // Identity lives in visual_attributes; 'all' means unfiltered.
  const filterRace = useLocalStorage<string>('dwellerFilterRace', 'all')
  const filterFaction = useLocalStorage<string>('dwellerFilterFaction', 'all')
  const sortBy = useLocalStorage<DwellerSortBy>('dwellerSortBy', 'name')
  const sortDirection = useLocalStorage<SortDirection>('dwellerSortDirection', 'asc')
  const viewMode = useLocalStorage<DwellerViewMode>('dwellerViewMode', 'list')
  const tableColumns = useLocalStorage<DwellerTableColumnId[]>(
    'dwellerTableColumns',
    DEFAULT_TABLE_COLUMNS,
    {
      serializer: {
        read: (raw) => normalizeTableColumns(JSON.parse(raw) as unknown),
        write: (value) => JSON.stringify(value),
      },
    }
  )

  // Dead is served by its own endpoint, whose payload carries no age, race or faction, so
  // the dead panel cannot apply those facets. They are dropped on entry — and on hydration
  // — instead of lingering as hidden filters the summary and URL would still claim.
  watch(
    filterStatus,
    (status) => {
      if (status !== 'dead') return
      filterFocus.value = 'all'
      filterAgeGroup.value = 'all'
      filterGender.value = 'all'
      filterRarity.value = 'all'
      filterRace.value = 'all'
      filterFaction.value = 'all'
    },
    { immediate: true, flush: 'sync' }
  )

  /**
   * Get dweller status - now directly from backend
   */
  function getDwellerStatus(dwellerId: string): DwellerStatus | null {
    const dweller = dwellers.value.find((d) => d.id === dwellerId)
    if (!dweller) return null

    // Backend now provides status directly
    return dweller.status || 'idle'
  }

  /**
   * Get all dwellers with their status (already provided by backend)
   */
  const dwellersWithStatus = computed((): DwellerWithStatus[] => {
    return dwellers.value.map((dweller) => ({
      ...dweller,
      status: dweller.status || 'idle',
    }))
  })

  /**
   * Get dwellers filtered by status - filters are now applied on backend
   */
  function getDwellersByStatus(status: DwellerStatus): DwellerWithStatus[] {
    return dwellers.value
      .filter((dweller) => dweller.status === status)
      .map((dweller) => ({
        ...dweller,
        status: dweller.status || 'idle',
      }))
  }

  /**
   * Get filtered and sorted dwellers based on current filter/sort settings
   */
  const filteredAndSortedDwellers = computed((): DwellerWithStatus[] => {
    let result = dwellersWithStatus.value.filter((dweller) =>
      matchesRosterFocus(dweller, filterFocus.value)
    )

    // Apply status filter
    if (filterStatus.value !== 'all') {
      result = result.filter((dweller) => dweller.status === filterStatus.value)
    }

    // Apply identity filters
    if (filterRace.value !== 'all') {
      result = result.filter((dweller) => dweller.visual_attributes?.race === filterRace.value)
    }
    if (featureFlags.factionMechanics && filterFaction.value !== 'all') {
      result = result.filter(
        (dweller) => dweller.visual_attributes?.faction === filterFaction.value
      )
    }

    // Apply sorting
    result = [...result].sort((a, b) =>
      compareDwellers(a, b, sortBy.value, sortDirection.value, filterFocus.value)
    )

    return result
  })

  /**
   * Shared facet-count loop behind the chip previews. Filters the unfiltered
   * allDwellers collection by every facet save the one being counted (callers
   * pass 'all' for it) and buckets each match via `bucket` — including the
   * 'unknown' fallback keys both originals injected.
   */
  function countBy<B extends string>(
    filters: FacetFilters,
    keys: readonly B[],
    bucket: (dweller: DwellerShort) => B
  ): { all: number; by: Record<B, number> } {
    const by = Object.fromEntries(keys.map((key) => [key, 0])) as Record<B, number>
    const factionActive = featureFlags.factionMechanics && filters.faction !== 'all'
    let all = 0

    for (const dweller of allDwellers.value) {
      if (!matchesRosterFocus(dweller, filterFocus.value)) continue
      if (filters.status !== 'all' && dweller.status !== filters.status) continue
      if (!matchesAgeGroup(dweller, filters.ageGroup)) continue
      if (filters.gender !== 'all' && dweller.gender !== filters.gender) continue
      if (filters.rarity !== 'all' && dweller.rarity !== filters.rarity) continue
      if (filters.race !== 'all' && dweller.visual_attributes?.race !== filters.race) continue
      if (factionActive && dweller.visual_attributes?.faction !== filters.faction) continue

      const key = bucket(dweller)
      by[key] = (by[key] ?? 0) + 1
      all += 1
    }

    return { all, by }
  }

  /** Count every status under the given non-status filters. */
  function countByStatus(filters: Omit<FacetFilters, 'status'>): DwellerStatusCounts {
    const { all, by: byStatus } = countBy(
      { ...filters, status: 'all' },
      DWELLER_STATUSES,
      (dweller) => (isDwellerStatus(dweller.status) ? dweller.status : 'idle')
    )
    return { all, byStatus }
  }

  /** Count every gender under the given non-gender filters. */
  function countByGender(filters: Omit<FacetFilters, 'gender'>): DwellerGenderCounts {
    const { all, by: byGender } = countBy(
      { ...filters, gender: 'all' },
      Object.keys(GENDER_CONFIG_MAP),
      (dweller) => dweller.gender ?? 'unknown'
    )
    return { all, byGender }
  }

  /** Count every rarity under the given non-rarity filters. */
  function countByRarity(filters: Omit<FacetFilters, 'rarity'>): DwellerRarityCounts {
    const { all, by: byRarity } = countBy(
      { ...filters, rarity: 'all' },
      Object.keys(RARITY_CONFIG_MAP),
      (dweller) => dweller.rarity ?? 'unknown'
    )
    return { all, byRarity }
  }

  /** Count every race under the given non-race filters. */
  function countByRace(filters: Omit<FacetFilters, 'race'>): DwellerRaceCounts {
    const { all, by: byRace } = countBy(
      { ...filters, race: 'all' },
      Object.keys(RACE_CONFIG_MAP),
      (dweller) => dweller.visual_attributes?.race ?? 'unknown'
    )
    return { all, byRace }
  }

  async function fetchDwellersByVault(
    vaultId: string,
    options?: DwellerFetchOptions
  ): Promise<void> {
    await runFetchDwellers(vaultId, options)
  }

  async function fetchWithCurrentFilters(
    vaultId: string,
    options: DwellerFetchOptions = {}
  ): Promise<void> {
    await fetchDwellersByVault(vaultId, {
      ...options,
      focus: filterFocus.value,
      status: filterStatus.value,
      ageGroup: filterAgeGroup.value,
      gender: filterGender.value,
      rarity: filterRarity.value,
      race: filterRace.value,
      // The API rejects a faction filter while the switch is off, so never send it.
      faction: featureFlags.factionMechanics ? filterFaction.value : 'all',
      sortBy: sortBy.value,
      order: sortDirection.value,
    })
  }

  /**
   * Fetch ALL dwellers for a vault without any filters (for dashboard aggregates).
   * Populates the allDwellers ref without touching the filtered dwellers list.
   */
  async function fetchAllDwellers(
    vaultId: string,
    throwOnError = false,
    forceRefresh = false
  ): Promise<void> {
    // Read-only callers share work. Mutation refreshes must start after the write.
    let request = allDwellersInFlight
    const session = authStore.sessionGeneration
    if (forceRefresh || request?.vaultId !== vaultId || request.session !== session) {
      request = {
        vaultId,
        session,
        promise: loadAllDwellers(vaultId).catch((error: unknown) => {
          handleStoreError(error, `Failed to fetch all dwellers for vault ${vaultId}`)
          throw error
        }),
      }
      allDwellersInFlight = request
    }
    try {
      const applied = await request.promise
      // A mutation started a newer load meanwhile: its roster answers this read too.
      const newer = allDwellersInFlight
      if (
        !applied &&
        newer &&
        newer !== request &&
        newer.vaultId === vaultId &&
        newer.session === session
      )
        return await fetchAllDwellers(vaultId, throwOnError)
      if (!applied && throwOnError) throw new Error(DWELLER_LIST_CHANGED_MESSAGE)
    } catch (error) {
      if (throwOnError) throw error
    } finally {
      if (allDwellersInFlight === request) allDwellersInFlight = null
    }
  }

  async function loadAllDwellers(vaultId: string): Promise<boolean> {
    // An off-vault read must be rejected before it clears the active vault's roster.
    const requestedForActiveVault = useVaultStore().activeVaultId
    if (requestedForActiveVault && requestedForActiveVault !== vaultId) return false
    const session = authStore.sessionGeneration
    const tickEpochAtStart = tickEpoch
    const knownIds = new Set(allDwellers.value.map((d) => d.id))
    const retainsRoster =
      allDwellersLoadedVaultId.value === vaultId &&
      (!requestedForActiveVault || requestedForActiveVault === vaultId)
    if (!retainsRoster) {
      allDwellers.value = []
      allDwellersLoadedVaultId.value = null
    }
    allDwellersVaultId = vaultId
    const beforeMoves = moveVersion
    const requestSeq = ++allDwellersRequestSeq

    let page = await getDwellersByVault(vaultId, {
      skip: 0,
      limit: ALL_DWELLERS_FETCH_LIMIT,
    })
    const collected: DwellerShort[] = [...page]
    while (page.length === ALL_DWELLERS_FETCH_LIMIT) {
      page = await getDwellersByVault(vaultId, {
        skip: collected.length,
        limit: ALL_DWELLERS_FETCH_LIMIT,
      })
      collected.push(...page)
    }
    if (allDwellersVaultId !== vaultId || session !== authStore.sessionGeneration) return false
    const activeVaultId = useVaultStore().activeVaultId
    if (activeVaultId && activeVaultId !== vaultId) return false
    // Superseded: satisfied only when the latest load has already landed, and for this vault.
    if (requestSeq !== allDwellersRequestSeq)
      return (
        allDwellersAppliedSeq === allDwellersRequestSeq &&
        allDwellersLoadedVaultId.value === vaultId
      )
    preserveMoves(collected, beforeMoves)
    allDwellers.value = collected
    allDwellersAppliedSeq = requestSeq
    patchDetailedFromRoster(collected)
    allDwellersLoadedVaultId.value = vaultId
    if (tickEpoch !== tickEpochAtStart) reapplyLatestTick(vaultId, 'allDwellers', knownIds)
    return true
  }

  /**
   * Refresh both dweller projections after a mutation; the roster is what rooms
   * render, the page is what the dweller grid renders, and neither may keep a
   * pre-mutation status or room assignment.
   *
   * Never rejects: a projection that fails to refresh is logged and the other
   * still lands, so a stale room can never fail the write that preceded this.
   */
  async function refreshDwellerProjections(vaultId: string): Promise<void> {
    if (!vaultId) return
    const results = await Promise.allSettled([
      // The page fetch shares no in-flight request, so it always starts after the write.
      fetchWithCurrentFilters(vaultId),
      // The roster shares reads; a mutation must never join one that predates the write.
      fetchAllDwellers(vaultId, false, true),
    ])
    for (const result of results) {
      if (result.status === 'rejected') {
        console.warn(`Dweller projections stay stale for vault ${vaultId}:`, result.reason)
      }
    }
  }

  // Page and roster hold different datasets (server-filtered vs full), so patch both.
  function patchDwellerProjections(patch: (dweller: DwellerShort) => DwellerShort): void {
    dwellers.value = dwellers.value.map(patch)
    allDwellers.value = allDwellers.value.map(patch)
  }

  watch(
    () => useVaultStore().activeVaultId,
    (_, previous) => {
      if (previous) clearDetailReads()
    },
    { flush: 'sync' }
  )

  function patchEquipment(id: string, patch: Pick<Dweller, 'weapon'> | Pick<Dweller, 'outfit'>) {
    detailReads.get(id)?.resolve(null)
    detailReads.delete(id)
    const detail = detailedDwellers.value[id]
    if (detail) Object.assign(detail, patch)
  }

  async function fetchDwellerDetails(id: string, forceRefresh = false): Promise<Dweller | null> {
    // Guard against invalid IDs (e.g. undefined before route resolves)
    if (!id || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      return null
    }
    if (detailedDwellers.value[id] && !forceRefresh) return detailedDwellers.value[id] ?? null
    const pending = detailReads.get(id)
    if (!forceRefresh && pending) return pending.promise

    // Forward existing callers (including chat) to the forced read immediately.
    // Clearing the map on a context switch settles the entire chain with null.
    let resolve!: DetailRead['resolve']
    const promise = new Promise<Dweller | null>((done) => {
      resolve = done
    })
    detailReads.set(id, { promise, resolve })
    pending?.resolve(promise)
    const current = () => detailReads.get(id)?.promise === promise
    void getDweller(id)
      .catch((error) => {
        if (current()) handleStoreError(error, `Failed to fetch details for dweller ${id}`)
        return null
      })
      .then((dweller) => {
        if (!current()) return
        detailReads.delete(id)
        if (dweller) detailedDwellers.value[id] = dweller
        resolve(dweller)
      })
    return promise
  }

  function resetFilters(): void {
    filterStatus.value = 'all'
    filterFocus.value = 'all'
    filterAgeGroup.value = 'all'
    filterGender.value = 'all'
    filterRarity.value = 'all'
    filterRace.value = 'all'
    filterFaction.value = 'all'
  }

  function setFilterFocus(focus: DwellerRosterFocus): void {
    filterFocus.value = focus
  }

  function setFilterStatus(status: DwellerStatus | 'all'): void {
    filterStatus.value = status
  }

  function setFilterAgeGroup(ageGroup: DwellerAgeGroup): void {
    filterAgeGroup.value = ageGroup
  }

  function setFilterGender(gender: string): void {
    filterGender.value = gender
  }

  function setFilterRarity(rarity: string): void {
    filterRarity.value = rarity
  }

  function setFilterRace(race: string): void {
    filterRace.value = race
  }

  function setFilterFaction(faction: string): void {
    filterFaction.value = faction
  }

  function setSortBy(sort: DwellerSortBy): void {
    sortBy.value = sort
  }

  function setSortDirection(direction: SortDirection): void {
    sortDirection.value = direction
  }

  function setViewMode(mode: DwellerViewMode): void {
    viewMode.value = mode
  }

  function toggleTableColumn(columnId: DwellerTableColumnId): void {
    const next = tableColumns.value.includes(columnId)
      ? tableColumns.value.filter((id) => id !== columnId)
      : [...tableColumns.value, columnId]
    if (next.length === 0) return
    tableColumns.value = canonicalColumnOrder(next)
  }

  function applyTablePreset(presetId: string): void {
    const preset = DWELLER_TABLE_PRESETS.find((item) => item.id === presetId)
    if (preset) tableColumns.value = canonicalColumnOrder(preset.columns)
  }

  function resetTableColumns(): void {
    tableColumns.value = [...DEFAULT_TABLE_COLUMNS]
  }

  function applyDwellerTick(vaultId: string, snapshot: DwellerTickSnapshot[]): void {
    const vaultStore = useVaultStore()
    if (vaultStore.activeVaultId && vaultStore.activeVaultId !== vaultId) return

    const delta = new Map(snapshot.map((d) => [d.id, d]))
    const rosterLoaded = allDwellersLoadedVaultId.value === vaultId
    const previousIds = new Set(allDwellers.value.map((d) => d.id))
    latestTick = { vaultId, delta }
    tickEpoch += 1

    const filterActive =
      filterFocus.value !== 'all' ||
      filterStatus.value !== 'all' ||
      filterAgeGroup.value !== 'all' ||
      filterGender.value !== 'all' ||
      filterRarity.value !== 'all' ||
      filterRace.value !== 'all' ||
      (featureFlags.factionMechanics && filterFaction.value !== 'all')
    const membershipFields = [
      'status',
      'health',
      'radiation',
      'happiness',
      'room_id',
      'effective_max_health',
    ] as const
    const pageMembershipChanged =
      filterActive &&
      dwellers.value.some((d) => {
        const next = delta.get(d.id)
        if (!next) return false
        return membershipFields.some((field) => d[field] !== next[field])
      })

    dwellers.value = mergeTickFields(dwellers.value, delta, rosterLoaded)
    if (rosterLoaded) {
      allDwellers.value = mergeTickFields(allDwellers.value, delta, true)
      for (const id of previousIds) {
        if (!delta.has(id)) delete detailedDwellers.value[id]
      }
    }
    patchDwellerDetails(delta)

    const hasNewDweller = snapshot.some((d) => !previousIds.has(d.id))
    if (pageMembershipChanged || (rosterLoaded && hasNewDweller)) {
      void fetchWithCurrentFilters(vaultId)
    }
    if (rosterLoaded && hasNewDweller) {
      // Share a pending roster refresh instead of forcing one per tick; the next tick retries if
      // that response predates the new dweller. Mutation refreshes stay forced.
      void fetchAllDwellers(vaultId)
    }
  }

  return {
    dwellers,
    allDwellers,
    allDwellersLoadedVaultId,
    dwellersWithStatus,
    detailedDwellers,
    isLoading,
    filterFocus,
    filterStatus,
    filterAgeGroup,
    filterGender,
    filterRarity,
    filterRace,
    filterFaction,
    sortBy,
    sortDirection,
    viewMode,
    tableColumns,
    getDwellerStatus,
    getDwellersByStatus,
    filteredAndSortedDwellers,
    countByStatus,
    countByGender,
    countByRarity,
    countByRace,
    fetchDwellersByVault,
    fetchWithCurrentFilters,
    fetchAllDwellers,
    refreshDwellerProjections,
    trackRoomMove,
    patchDwellerProjections,
    patchEquipment,
    fetchDwellerDetails,
    resetFilters,
    setFilterFocus,
    setFilterStatus,
    setFilterAgeGroup,
    setFilterGender,
    setFilterRarity,
    setFilterRace,
    setFilterFaction,
    setSortBy,
    setSortDirection,
    setViewMode,
    toggleTableColumn,
    applyTablePreset,
    resetTableColumns,
    applyDwellerTick,
  }
})
