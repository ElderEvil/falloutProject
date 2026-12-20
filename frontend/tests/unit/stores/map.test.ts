import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import { createToastMock } from '../helpers/mocks'
import { nextTick } from 'vue'
import { flushPromises } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { useMapStore, VIEWED_LOCATIONS_STORAGE_KEY } from '@/modules/map/stores/map'
import { useAuthStore } from '@/modules/auth/stores/auth'

// Mock the map service module
vi.mock('@/modules/map/services/mapService', () => ({
  getVaultMap: vi.fn(),
  getLocationDetail: vi.fn(),
  getWorldSnapshot: vi.fn(),
}))

import * as mapService from '@/modules/map/services/mapService'

const mockToast = createToastMock()
const mapApi = vi.mocked(mapService)
type Store = ReturnType<typeof useMapStore>

vi.mock('@/core/composables/useToast', () => ({
  useToast: () => mockToast,
}))

/** A promise whose settlement the test drives. */
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** A vault location row; tests name only the fields they assert on. */
const location = (overrides: Record<string, unknown> = {}) => ({
  id: 'loc-1',
  name: 'Rusty Depot',
  normalized_name: 'rusty depot',
  type: 'discovery',
  coord_x: 25.5,
  coord_y: 30.2,
  description: 'An old storage facility',
  vault_id: 'vault-1',
  exploration_id: 'expl-1',
  created_at: '2025-01-01T00:00:00Z',
  dwellers: [],
  ...overrides,
})

const mockLocation = location()
const mockLocation2 = location({
  id: 'loc-2',
  name: 'Glowing Cave',
  normalized_name: 'glowing cave',
  type: 'visited',
  coord_x: 75.3,
  coord_y: 45.8,
  description: 'Eerie green glow emanates',
  exploration_id: null,
})

const mockVaultMarker = {
  name: 'Vault 42',
  coord_x: 12.3,
  coord_y: 88.7,
  type: 'vault',
  description: 'Vault 42 - 22 dwellers',
}

const mockMapResponse = {
  locations: [mockLocation, mockLocation2],
  vault_markers: [mockVaultMarker],
}

describe('Map Store', () => {
  let store: Store

  beforeEach(() => {
    localStorage.setItem('token', 'test-token')
    setActivePinia(createPinia())
    localStorage.removeItem(VIEWED_LOCATIONS_STORAGE_KEY)
    vi.clearAllMocks()
    store = useMapStore()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  /** Fake timers plus a live poll against vault-1, before its first interval fires. */
  const beginPolling = (response: unknown = mockMapResponse) => {
    vi.useFakeTimers()
    mapApi.getVaultMap.mockResolvedValue(response as never)
    store.startPolling('vault-1')
  }

  it('should start empty with no viewed locations or unseen discoveries', () => {
    expect(store.locations).toEqual([])
    expect(store.vaultMarkers).toEqual([])
    expect(store.isLoading).toBe(false)
    expect(store.error).toBeNull()
    expect(store.viewedLocationKeys.size).toBe(0)
    expect(store.hasUnseenDiscoveries).toBe(false)
  })

  describe('fetchMap Action', () => {
    it('should fetch map data, populate state and clear a previous error', async () => {
      store.error = 'Previous error'
      mapApi.getVaultMap.mockResolvedValueOnce(mockMapResponse)
      await store.fetchMap('vault-1')
      expect(mapApi.getVaultMap).toHaveBeenCalledWith('vault-1')
      expect(store.locations).toEqual(mockMapResponse.locations)
      expect(store.vaultMarkers).toEqual(mockMapResponse.vault_markers)
      expect(store.isLoading).toBe(false)
      expect(store.error).toBeNull()
    })

    it('keeps the explored mask identity when a refresh returns the same fog', async () => {
      const response = { ...mockMapResponse, explored: '0110' }
      mapApi.getVaultMap.mockResolvedValueOnce(response)
      await store.fetchMap('vault-1')
      const first = store.explored
      expect(Array.from(first)).toEqual([0, 1, 1, 0])

      mapApi.getVaultMap.mockResolvedValueOnce({ ...response })
      await store.fetchMap('vault-1')
      expect(store.explored).toBe(first)

      mapApi.getVaultMap.mockResolvedValueOnce({ ...response, explored: '1111' })
      await store.fetchMap('vault-1')
      expect(store.explored).not.toBe(first)
      expect(Array.from(store.explored)).toEqual([1, 1, 1, 1])

      const widened = store.explored
      mapApi.getVaultMap.mockResolvedValueOnce({ ...response, explored: '10' })
      await store.fetchMap('vault-1')
      expect(store.explored).not.toBe(widened)
      expect(Array.from(store.explored)).toEqual([1, 0])
    })

    const sets = [
      {
        set: 'magazines',
        name: 'Magazines',
        bonus_label: '+1 SPECIAL per magazine',
        items: [],
        held: 2,
        required: 3,
        active: false,
      },
      {
        set: 'comics',
        name: 'Comics',
        bonus_label: '+10% expedition caps',
        items: [],
        held: 4,
        required: 4,
        active: true,
      },
    ]

    it('keeps the vault collectible set progress from the map payload', async () => {
      mapApi.getVaultMap.mockResolvedValueOnce({ ...mockMapResponse, collectible_sets: sets })
      await store.fetchMap('vault-1')
      expect(store.collectibleSets).toEqual(sets)
    })

    it('clears the previous vault map data when a switch fails part-way', async () => {
      mapApi.getVaultMap.mockResolvedValueOnce({
        ...mockMapResponse,
        collectible_sets: sets,
        explored: '0110',
      })
      await store.fetchMap('vault-1')
      expect(Array.from(store.explored)).toEqual([0, 1, 1, 0])
      mapApi.getVaultMap.mockRejectedValueOnce(new Error('offline'))
      await store.fetchMap('vault-2')
      expect(store.error).toBe('Failed to load map')
      expect(store.locations).toEqual([])
      expect(store.collectibleSets).toEqual([])
      expect(store.explored).toHaveLength(0)
    })

    it('stores the place-group catalog and indexes it by key', async () => {
      const groups = [
        {
          key: 'gas_station',
          label: 'Gas Station',
          icon: 'mdi:gas-station',
          risk: 'low',
          description: 'A roadside fuel stop.',
        },
      ]
      mapApi.getVaultMap.mockResolvedValueOnce({ ...mockMapResponse, place_groups: groups })
      await store.fetchMap('vault-1')
      expect(store.placeGroups).toEqual(groups)
      expect(store.placeGroupByKey.get('gas_station')?.label).toBe('Gas Station')
    })

    it('should set loading state correctly during fetch', async () => {
      let loadingDuringRequest = false
      mapApi.getVaultMap.mockImplementation(async () => {
        loadingDuringRequest = store.isLoading
        return mockMapResponse
      })
      await store.fetchMap('vault-1')
      expect(loadingDuringRequest).toBe(true)
      expect(store.isLoading).toBe(false)
    })

    it('should handle error and set error message', async () => {
      mapApi.getVaultMap.mockRejectedValueOnce(new Error('Network Error'))
      await store.fetchMap('vault-1')
      expect(store.error).toBe('Failed to load map')
      expect(store.isLoading).toBe(false)
      // State should remain empty on failure
      expect(store.locations).toEqual([])
      expect(store.vaultMarkers).toEqual([])
    })

    it('should handle empty map response without throwing', async () => {
      mapApi.getVaultMap.mockResolvedValueOnce({ locations: [], vault_markers: [] })
      await store.fetchMap('vault-1')
      expect(store.locations).toEqual([])
      expect(store.vaultMarkers).toEqual([])
      expect(store.error).toBeNull()
      expect(store.isLoading).toBe(false)
    })
  })

  describe('Polling', () => {
    it('startPolling should trigger periodic fetches', async () => {
      beginPolling()
      // First fetch shouldn't happen immediately (immediate: false)
      expect(mapApi.getVaultMap).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(30000)
      expect(mapApi.getVaultMap).toHaveBeenCalledTimes(1)
      expect(store.locations).toEqual(mockMapResponse.locations)
    })

    it('stopPolling should halt periodic fetches', async () => {
      beginPolling()
      // Stop before first interval fires
      store.stopPolling()
      await vi.advanceTimersByTimeAsync(30000)
      expect(mapApi.getVaultMap).not.toHaveBeenCalled()
    })

    it('poll should update state on each interval', async () => {
      vi.useFakeTimers()
      mapApi.getVaultMap
        .mockResolvedValueOnce({ locations: [mockLocation], vault_markers: [mockVaultMarker] })
        .mockResolvedValueOnce(mockMapResponse)
      store.startPolling('vault-1')
      await vi.advanceTimersByTimeAsync(30000)
      expect(store.locations).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(30000)
      expect(store.locations).toHaveLength(2)
    })

    it('stopPolling after one cycle should prevent further fetches', async () => {
      beginPolling()
      await vi.advanceTimersByTimeAsync(30000)
      expect(mapApi.getVaultMap).toHaveBeenCalledTimes(1)
      store.stopPolling()
      await vi.advanceTimersByTimeAsync(30000)
      expect(mapApi.getVaultMap).toHaveBeenCalledTimes(1) // Still 1
    })

    it('fetchMap should work independently from polling', async () => {
      mapApi.getVaultMap
        .mockResolvedValueOnce({ locations: [mockLocation], vault_markers: [] })
        .mockResolvedValueOnce(mockMapResponse)
      await store.fetchMap('vault-1')
      expect(store.locations).toHaveLength(1)
      expect(store.vaultMarkers).toHaveLength(0)
      await store.fetchMap('vault-1')
      expect(store.locations).toHaveLength(2)
      expect(store.vaultMarkers).toHaveLength(1)
    })
  })

  describe('Viewed location state', () => {
    it('should report unseen discoveries until each is marked viewed', () => {
      store.locations = [mockLocation, mockLocation2]
      expect(store.hasUnseenDiscoveries).toBe(true)
      store.markLocationViewed('vault-1', 'loc-1')
      expect(store.isLocationViewed('vault-1', 'loc-1')).toBe(true)
      expect(store.hasUnseenDiscoveries).toBe(false)
    })

    it('should ignore locked discoveries when deriving unseen state', () => {
      store.locations = [location({ is_unlocked: false })]
      expect(store.hasUnseenDiscoveries).toBe(false)
    })

    it('should keep viewed ids across map refreshes and scope them per vault', async () => {
      store.markLocationViewed('vault-1', 'loc-1')
      mapApi.getVaultMap.mockResolvedValueOnce(mockMapResponse)
      await store.fetchMap('vault-1')
      expect(store.isLocationViewed('vault-1', 'loc-1')).toBe(true)
      expect(store.isLocationViewed('vault-2', 'loc-1')).toBe(false)
    })

    it('should keep a discovery unseen in another vault with the same location id', () => {
      store.markLocationViewed('vault-1', 'loc-1')
      store.locations = [location({ vault_id: 'vault-1' })]
      expect(store.hasUnseenDiscoveries).toBe(false)
      store.locations = [location({ vault_id: 'vault-2' })]
      expect(store.hasUnseenDiscoveries).toBe(true)
    })

    it('should persist viewed state across a page reload (new store instance)', async () => {
      store.markLocationViewed('vault-1', 'loc-1')
      await nextTick()
      setActivePinia(createPinia())
      const reloaded = useMapStore()
      expect(reloaded.isLocationViewed('vault-1', 'loc-1')).toBe(true)
      reloaded.locations = [mockLocation]
      expect(reloaded.hasUnseenDiscoveries).toBe(false)
    })
  })

  describe('Stale-response guard', () => {
    it.each([
      ['stopPolling', (s: Store) => s.stopPolling()],
      ['switching vaults', (s: Store) => s.startPolling('vault-2')],
    ])('should drop the in-flight poll after %s invalidates context', async (_, invalidate) => {
      vi.useFakeTimers()
      const controlled = deferred<unknown>()
      mapApi.getVaultMap.mockReturnValueOnce(controlled.promise as never)
      store.startPolling('vault-1')
      await vi.advanceTimersByTimeAsync(30000)
      invalidate(store)
      controlled.resolve(mockMapResponse)
      await flushPromises()
      expect(store.locations).toEqual([])
      expect(store.vaultMarkers).toEqual([])
    })

    it('should drop fetchMap response after stopPolling invalidates context', async () => {
      const controlled = deferred<unknown>()
      mapApi.getVaultMap.mockReturnValueOnce(controlled.promise as never)
      const fetchPromise = store.fetchMap('vault-1')
      store.stopPolling()
      controlled.resolve(mockMapResponse)
      await fetchPromise
      expect(store.locations).toEqual([])
      expect(store.vaultMarkers).toEqual([])
    })

    it('should drop fetchMap response when a newer fetchMap is called', async () => {
      const old = deferred<unknown>()
      const newData = { locations: [mockLocation2], vault_markers: [] }
      mapApi.getVaultMap.mockReturnValueOnce(old.promise as never).mockResolvedValueOnce(newData)
      const oldFetch = store.fetchMap('vault-1')
      const newFetch = store.fetchMap('vault-2')
      old.resolve(mockMapResponse)

      await oldFetch
      await newFetch
      expect(store.locations).toEqual([mockLocation2])
      expect(store.vaultMarkers).toEqual([])
      expect(store.isLoading).toBe(false)
    })

    it('drops a delayed fetch response after the session changes', async () => {
      const auth = useAuthStore()
      const pending = deferred<unknown>()
      mapApi.getVaultMap.mockReturnValueOnce(pending.promise as never)
      const fetch = store.fetchMap('vault-1')
      auth.sessionGeneration += 1
      pending.resolve(mockMapResponse)
      await fetch
      expect(store.locations).toEqual([])
      expect(store.vaultMarkers).toEqual([])
      expect(store.error).toBeNull()
      expect(store.isLoading).toBe(false)
      expect(mockToast.success).not.toHaveBeenCalled()
      expect(mockToast.error).not.toHaveBeenCalled()
    })

    it('drops a delayed fetch failure after the session changes', async () => {
      const auth = useAuthStore()
      const pending = deferred<unknown>()
      mapApi.getVaultMap.mockReturnValueOnce(pending.promise as never)
      const fetch = store.fetchMap('vault-1')
      auth.sessionGeneration += 1
      pending.reject(new Error('stale session failure'))

      await fetch
      expect(store.error).toBeNull()
      expect(store.locations).toEqual([])
      expect(mockToast.error).not.toHaveBeenCalled()
    })

    it('drops a delayed poll response after the session changes', async () => {
      vi.useFakeTimers()
      const auth = useAuthStore()
      const pending = deferred<unknown>()
      mapApi.getVaultMap.mockReturnValueOnce(pending.promise as never)
      store.startPolling('vault-1')
      await vi.advanceTimersByTimeAsync(30000)
      auth.sessionGeneration += 1
      pending.resolve(mockMapResponse)
      await flushPromises()
      expect(store.locations).toEqual([])
      expect(store.vaultMarkers).toEqual([])
      expect(mockToast.success).not.toHaveBeenCalled()
    })
  })
})

describe('Map Store unlock toasts', () => {
  let store: Store

  beforeEach(() => {
    localStorage.setItem('token', 'test-token')
    setActivePinia(createPinia())
    vi.clearAllMocks()
    store = useMapStore()
  })

  const loc = (id: string, name: string, unlocked: boolean) => ({ id, name, is_unlocked: unlocked })

  async function load(vaultId: string, locs: unknown[]) {
    mapApi.getVaultMap.mockResolvedValueOnce({ locations: locs, vault_markers: [] })
    await store.fetchMap(vaultId)
  }

  async function refresh(vaultId: string, locs: unknown[]) {
    mapApi.getVaultMap.mockResolvedValueOnce({ locations: locs, vault_markers: [] })
    await store.refreshMap(vaultId)
  }

  it('stays silent on baseline initial load', async () => {
    await load('vault-1', [loc('a', 'Alpha', true)])
    expect(mockToast.success).not.toHaveBeenCalled()
  })

  it('names a single newly unlocked location on refresh', async () => {
    const a = loc('a', 'Alpha', true)
    await load('vault-1', [a])
    await refresh('vault-1', [a, loc('b', 'Beta', true)])
    expect(mockToast.success).toHaveBeenCalledTimes(1)
    expect(mockToast.success).toHaveBeenCalledWith('New discovery: Beta')
  })

  it('counts multiple newly unlocked locations in one toast', async () => {
    const a = loc('a', 'Alpha', true)
    await load('vault-1', [a])
    await refresh('vault-1', [a, loc('b', 'Beta', true), loc('c', 'Gamma', true)])
    expect(mockToast.success).toHaveBeenCalledTimes(1)
    expect(mockToast.success).toHaveBeenCalledWith('2 new discoveries on the map')
  })

  it('does not re-toast on unchanged refresh', async () => {
    const locs = [loc('a', 'Alpha', true), loc('b', 'Beta', true)]
    await load('vault-1', locs)
    await refresh('vault-1', locs)
    expect(mockToast.success).not.toHaveBeenCalled()
  })

  it('toasts locked-to-unlocked transitions', async () => {
    await load('vault-1', [loc('c', 'Gamma', false)])
    await refresh('vault-1', [loc('c', 'Gamma', true)])
    expect(mockToast.success).toHaveBeenCalledTimes(1)
    expect(mockToast.success).toHaveBeenCalledWith('New discovery: Gamma')
  })

  it('isolates snapshots per vault', async () => {
    await load('vault-1', [loc('a', 'Alpha', true)])
    await load('vault-2', [loc('x', 'Xi', true), loc('y', 'Psi', true)])
    expect(mockToast.success).not.toHaveBeenCalled()
    await refresh('vault-2', [loc('x', 'Xi', true), loc('y', 'Psi', true), loc('z', 'Zed', true)])
    expect(mockToast.success).toHaveBeenCalledTimes(1)
    expect(mockToast.success).toHaveBeenCalledWith('New discovery: Zed')
    await refresh('vault-1', [loc('a', 'Alpha', true)])
    expect(mockToast.success).toHaveBeenCalledTimes(1)
  })

  describe('fetchWorldSnapshot Action', () => {
    const snapshot = (terrain: string[], width = 80, height = 80) => ({
      world_id: 'wasteland-atlas',
      generator_version: 1,
      recipe_fingerprint: 'fp',
      snapshot_checksum: 'cs',
      width,
      height,
      terrain,
      slots: [],
    })

    it('stores a well-formed snapshot', async () => {
      mapApi.getWorldSnapshot.mockResolvedValueOnce(
        snapshot(new Array(80 * 80).fill('wasteland')) as never
      )
      await store.fetchWorldSnapshot()
      expect(mapApi.getWorldSnapshot).toHaveBeenCalled()
      expect(store.worldSnapshot?.width).toBe(80)
      expect(store.snapshotError).toBeNull()
    })

    it.each([
      ['whose terrain does not match its grid', snapshot(new Array(10).fill('wasteland'))],
      ['with a non-square grid', snapshot(new Array(80 * 60).fill('wasteland'), 80, 60)],
    ])('rejects a snapshot %s', async (_, payload) => {
      mapApi.getWorldSnapshot.mockResolvedValueOnce(payload as never)
      await store.fetchWorldSnapshot()
      expect(store.worldSnapshot).toBeNull()
      expect(store.snapshotError).not.toBeNull()
    })

    it('clears the snapshot on fetch failure instead of keeping stale terrain', async () => {
      mapApi.getWorldSnapshot.mockRejectedValueOnce(new Error('offline'))
      await store.fetchWorldSnapshot()
      expect(store.worldSnapshot).toBeNull()
      expect(store.snapshotError).not.toBeNull()
      expect(mockToast.error).toHaveBeenCalledTimes(1)
      expect(mockToast.error).toHaveBeenCalledWith(
        'World terrain unavailable — showing markers only: offline'
      )
    })
  })
})
