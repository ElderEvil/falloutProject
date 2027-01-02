import { describe, it, expect, beforeEach, vi } from 'vite-plus/test'
import { flushPromises } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { useRoomStore } from '@/modules/rooms/stores/room'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { FEEDBACK_TIMING_MS } from '@/core/config/feedback'
import { audioManager } from '@/core/audio/audioManager'
import axios from '@/core/plugins/axios'
import { AxiosError } from 'axios'
import type { Room } from '@/modules/rooms/models/room'

const mockToast = vi.hoisted(() => ({ error: vi.fn() }))

vi.mock('@/core/plugins/axios')
vi.mock('@/core/composables/useToast', () => ({ useToast: () => mockToast }))
vi.mock('@/core/audio/audioManager', () => ({ audioManager: { play: vi.fn() } }))

const dwellerRefresh = vi.hoisted(() => ({
  fetchWithCurrentFilters: vi.fn().mockResolvedValue(undefined),
  fetchAllDwellers: vi.fn().mockResolvedValue(undefined),
  patchDwellerProjections(patch: (d: unknown) => unknown) {
    this.dwellers = this.dwellers.map(patch)
    this.allDwellers = this.allDwellers.map(patch)
  },
  dwellers: [] as unknown[],
  allDwellers: [] as unknown[],
  detailedDwellers: {} as Record<string, unknown>,
}))
vi.mock('@/modules/dwellers/stores/dweller', () => ({
  useDwellerStore: () => ({ filter: dwellerRefresh }),
}))

type Store = ReturnType<typeof useRoomStore>
const http = vi.mocked(axios)

function makeRoom(overrides: Partial<Room> = {}): Room {
  return {
    id: 'room-1',
    name: 'Power Generator',
    category: 'production',
    ability: 'strength',
    population_required: 0,
    base_cost: 100,
    incremental_cost: 0,
    t2_upgrade_cost: 200,
    t3_upgrade_cost: 400,
    capacity: 6,
    output: 10,
    size_min: 3,
    size_max: 9,
    size: 3,
    tier: 1,
    coordinate_x: 0,
    coordinate_y: 0,
    image_url: null,
    arena_last_fight_at: null,
    arena_fight_started_at: null,
    arena_fighter_a_id: null,
    arena_fighter_b_id: null,
    created_at: '2024-01-01T00:00:00Z',
    updated_at: '2024-01-01T00:00:00Z',
    ...overrides,
  }
}

const detailError = (detail: string) => {
  const error = new AxiosError('Request failed')
  error.response = { data: { detail } } as never
  return error
}

/** A promise whose settlement the test drives. */
function deferred<T = unknown>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** Answer the post with `response`, then the vault refresh and the rooms refetch. */
const arrangeMutation = (response: unknown, rooms: unknown[] = [response]) => {
  http.post.mockResolvedValueOnce({ data: response })
  http.get
    .mockResolvedValueOnce({ data: { id: 'vault-1', bottle_caps: 900 } })
    .mockResolvedValueOnce({ data: rooms })
}

describe('Room Store', () => {
  let store: Store

  beforeEach(() => {
    setActivePinia(createPinia())
    useAuthStore().token = 'test-token'
    vi.clearAllMocks()
    dwellerRefresh.allDwellers = []
    dwellerRefresh.dwellers = []
    dwellerRefresh.detailedDwellers = {}
    vi.spyOn(console, 'error').mockImplementation(() => {})
    store = useRoomStore()
  })

  const roomIds = () => store.rooms.map((room) => room.id)

  /** Cache the vault header the mutations refresh against. */
  const cacheVault = (bottleCaps = 1000) => {
    useVaultStore().loadedVaults['vault-1'] = { id: 'vault-1', bottle_caps: bottleCaps } as never
  }

  it('initializes with empty state', () => {
    expect(store.rooms).toEqual([])
    expect(store.availableRooms).toEqual([])
    expect(store.selectedRoom).toBeNull()
    expect(store.isPlacingRoom).toBe(false)
  })

  describe('fetchRooms', () => {
    it('rejects an off-vault rooms read before it requests or publishes anything', async () => {
      useVaultStore().activeVaultId = 'vault-2'
      expect(await store.fetchRooms('vault-1')).toBe('superseded')
      expect(http.get).not.toHaveBeenCalled()
      expect(store.rooms).toEqual([])
    })

    it('does not publish a rooms response that lands after a vault switch', async () => {
      useVaultStore().activeVaultId = 'vault-1'
      store.rooms = [makeRoom({ id: 'kept' })]
      const first = deferred()
      http.get.mockReturnValueOnce(first.promise as never)
      const pending = store.fetchRooms('vault-1')
      useVaultStore().activeVaultId = 'vault-2'
      first.resolve({ data: [makeRoom({ id: 'stale' })] })
      expect(await pending).toBe('superseded')
      expect(roomIds()).toEqual(['kept'])
      const afterLogout = deferred()
      http.get.mockReturnValueOnce(afterLogout.promise as never)
      const second = store.fetchRooms('vault-2')
      useAuthStore().sessionGeneration++
      afterLogout.resolve({ data: [makeRoom({ id: 'post-logout' })] })
      expect(await second).toBe('superseded')
      expect(roomIds()).toEqual(['kept'])
      const third = deferred()
      http.get.mockReturnValueOnce(third.promise as never)
      const failed = store.fetchRooms('vault-2')
      useAuthStore().sessionGeneration++
      third.reject(new Error('Network gone'))
      await failed

      expect(mockToast.error).not.toHaveBeenCalled()
      expect(roomIds()).toEqual(['kept'])
    })

    it('requests the entire configured grid without a duplicate error notification', async () => {
      const grid = { floor_units: 10, shaft_x: 7, y_max: 3 }
      http.get.mockResolvedValueOnce({ data: grid })
      await store.fetchGridConfig()
      expect(http.get).toHaveBeenCalledWith('/api/v1/rooms/grid-config/')
      expect(store.gridConfig).toEqual(grid)

      const mockRooms = [
        { id: 'room-1', name: 'Power Generator', type: 'power', vault_id: 'vault-1' },
        { id: 'room-2', name: 'Diner', type: 'food', vault_id: 'vault-1' },
      ]
      http.get.mockResolvedValueOnce({ data: mockRooms })

      expect(await store.fetchRooms('vault-1')).toBe('loaded')
      expect(http.get).toHaveBeenCalledWith('/api/v1/rooms/vault/vault-1/', {
        params: { limit: 40 },
        _skipErrorNotification: true,
      })
      expect(store.rooms).toEqual(mockRooms)
    })

    it('loads beyond the API default page so build prices count the entire vault', async () => {
      const rooms = Array.from({ length: 101 }, (_, index) => ({
        id: `room-${index}`,
        name: 'Diner',
      }))
      http.get.mockImplementationOnce(async (_url, config) => ({
        data: rooms.slice(0, config?.params?.limit ?? 100),
      }))

      await store.fetchRooms('vault-1')
      expect(store.rooms).toHaveLength(101)
      expect(store.roomsLoadedVaultId).toBe('vault-1')
    })

    it.each([false, true])(
      'invalidates a failed refresh cache (throwOnError=%s)',
      async (throwOnError) => {
        http.get.mockResolvedValueOnce({ data: [makeRoom()] })

        await store.fetchRooms('vault-1')
        expect(store.roomsLoadedVaultId).toBe('vault-1')
        http.get.mockRejectedValueOnce(new Error('Network error'))
        const refresh = store.fetchRooms('vault-1', throwOnError)
        if (throwOnError) await expect(refresh).rejects.toThrow('Network error')
        else expect(await refresh).toBe('failed')
        expect(store.rooms).toEqual([])
        expect(store.roomsLoadedVaultId).toBeNull()
        http.get.mockResolvedValueOnce({ data: [makeRoom()] })
        expect(await store.fetchRooms('vault-1')).toBe('loaded')
        expect(store.roomsLoadedVaultId).toBe('vault-1')
      }
    )

    it('should handle errors gracefully', async () => {
      http.get.mockRejectedValueOnce(new Error('Network error'))
      expect(await store.fetchRooms('vault-1')).toBe('failed')
      expect(store.rooms).toEqual([])
      expect(mockToast.error).toHaveBeenCalledTimes(1)
      expect(mockToast.error).toHaveBeenCalledWith('Failed to fetch rooms: Network error')
    })

    it('should ignore a stale room response after a newer modal request', async () => {
      const first = deferred()
      const freshRooms = [{ id: 'fresh', name: 'New Gym' }]
      const staleRooms = [{ id: 'stale', name: 'Old Gym' }]
      http.get
        .mockReturnValueOnce(first.promise as never)
        .mockResolvedValueOnce({ data: freshRooms })
      const firstRequest = store.fetchRooms('vault-1')
      const secondRequest = store.fetchRooms('vault-1')

      expect(await secondRequest).toBe('loaded')
      expect(store.rooms).toEqual(freshRooms)
      first.resolve({ data: staleRooms })
      expect(await firstRequest).toBe('superseded')
      expect(store.rooms).toEqual(freshRooms)
    })

    it('reports a superseded request as superseded even when it errored', async () => {
      const first = deferred()
      const freshRooms = [{ id: 'fresh', name: 'New Gym' }]
      http.get
        .mockReturnValueOnce(first.promise as never)
        .mockResolvedValueOnce({ data: freshRooms })
      const firstRequest = store.fetchRooms('vault-1')

      await store.fetchRooms('vault-1')
      first.reject(new Error('Network error'))
      expect(await firstRequest).toBe('superseded')
      expect(store.rooms).toEqual(freshRooms)
      expect(store.roomsLoadedVaultId).toBe('vault-1')
    })
  })

  describe('fetchBuildableRooms', () => {
    it('should fetch buildable rooms for the vault', async () => {
      // Vault Door must never be buildable, so it is absent from this list.
      const mockBuildableRooms = [
        { id: 'power-gen', name: 'Power Generator', type: 'power', cost: 100 },
        { id: 'diner', name: 'Diner', type: 'food', cost: 150 },
      ]
      http.get.mockResolvedValueOnce({ data: mockBuildableRooms })

      await store.fetchBuildableRooms('vault-1')
      expect(http.get).toHaveBeenCalledWith('/api/v1/rooms/buildable/vault-1/')
      expect(store.availableRooms).toEqual(mockBuildableRooms)
    })

    it('swallows a failure', async () => {
      http.get.mockRejectedValueOnce(new Error('Failed'))
      await expect(store.fetchBuildableRooms('vault-1')).resolves.toBeUndefined()
    })

    it('should ignore stale responses and errors', async () => {
      const freshRooms = [{ id: 'fresh', name: 'New Gym' }]
      const staleRead = deferred()
      const staleError = deferred()
      http.get
        .mockReturnValueOnce(staleRead.promise as never)
        .mockResolvedValueOnce({ data: freshRooms })
        .mockReturnValueOnce(staleError.promise as never)
        .mockResolvedValueOnce({ data: freshRooms })
      const pendingResponse = store.fetchBuildableRooms('vault-1')
      await store.fetchBuildableRooms('vault-2')
      staleRead.resolve({ data: [{ id: 'stale', name: 'Old Gym' }] })
      await pendingResponse
      expect(store.availableRooms).toEqual(freshRooms)
      const pendingError = store.fetchBuildableRooms('vault-1')
      await store.fetchBuildableRooms('vault-2')
      staleError.reject(new Error('Failed'))
      await pendingError
      expect(store.availableRooms).toEqual(freshRooms)
    })

    it('discards a successful buildable read for a vault that is no longer active', async () => {
      const vaultStore = useVaultStore()
      vaultStore.activeVaultId = 'vault-1'
      const stale = deferred()
      http.get.mockReturnValueOnce(stale.promise as never)
      const pending = store.fetchBuildableRooms('vault-1')
      vaultStore.activeVaultId = 'vault-2'
      stale.resolve({ data: [{ id: 'stale', name: 'Old Gym' }] })

      await pending
      expect(store.availableRooms).toEqual([])
      expect(store.buildableRoomsFailed).toBe(false)
    })

    it('does not flag a buildable failure from a vault that is no longer active', async () => {
      const vaultStore = useVaultStore()
      vaultStore.activeVaultId = 'vault-1'
      const stale = deferred()
      http.get.mockReturnValueOnce(stale.promise as never)
      const pending = store.fetchBuildableRooms('vault-1')
      vaultStore.activeVaultId = 'vault-2'
      stale.reject(new Error('Network error'))

      await pending
      expect(store.availableRooms).toEqual([])
      expect(store.buildableRoomsFailed).toBe(false)
      expect(mockToast.error).not.toHaveBeenCalled()
    })
  })

  describe('buildRoom', () => {
    it('should build a new room and refresh vault', async () => {
      const newRoom = makeRoom({
        id: 'room-3',
        name: 'Water Treatment',
        ability: 'perception',
        coordinate_x: 2,
      })
      arrangeMutation(newRoom)

      expect(await store.buildRoom('Water Treatment', 2, 0, 'vault-1')).toBe('built')
      expect(http.post).toHaveBeenCalledWith('/api/v1/rooms/build/', {
        vault_id: 'vault-1',
        room_name: 'Water Treatment',
        coordinate_x: 2,
        coordinate_y: 0,
      })
      expect(store.rooms).toEqual([newRoom])
      expect(dwellerRefresh.fetchWithCurrentFilters).toHaveBeenCalledWith('vault-1')
      expect(audioManager.play).toHaveBeenCalledWith('vaultBuild', 'sfx')
    })

    it.each([
      {
        label: 'a left-side survivor',
        rooms: [makeRoom({ id: 'absorbed', name: 'Water Treatment', coordinate_x: 3 })],
        absorbedId: 'absorbed',
        buildAt: 0,
        survivor: makeRoom({ id: 'survivor', name: 'Water Treatment', size: 6 }),
      },
      {
        label: 'a same-id survivor',
        rooms: [
          makeRoom({ id: 'left', name: 'Water Treatment' }),
          makeRoom({ id: 'right', name: 'Water Treatment', coordinate_x: 6 }),
        ],
        absorbedId: 'right',
        buildAt: 3,
        survivor: makeRoom({ id: 'left', name: 'Water Treatment', size: 9 }),
      },
    ])(
      'repoints occupants absorbed by $label',
      async ({ rooms, absorbedId, buildAt, survivor }) => {
        store.roomsLoadedVaultId = 'vault-1'
        const occupant = { id: 'd1', room_id: absorbedId, status: 'working' }
        store.rooms = rooms
        dwellerRefresh.allDwellers = [occupant]
        dwellerRefresh.dwellers = [occupant]
        arrangeMutation(survivor)

        expect(await store.buildRoom('Water Treatment', buildAt, 0, 'vault-1')).toBe('extended')
        expect(roomIds()).toEqual([survivor.id])
        expect(dwellerRefresh.allDwellers[0]?.room_id).toBe(survivor.id)
        expect(dwellerRefresh.dwellers[0]?.room_id).toBe(survivor.id)
        expect(audioManager.play).toHaveBeenCalledWith('roomMerge', 'sfx')
      }
    )

    it('skips the local publish when the build response lands on another vault', async () => {
      store.roomsLoadedVaultId = 'vault-1'
      const occupant = { id: 'd1', room_id: 'absorbed', status: 'working' }
      store.rooms = [makeRoom({ id: 'absorbed', name: 'Water Treatment', coordinate_x: 3 })]
      dwellerRefresh.allDwellers = [occupant]
      dwellerRefresh.dwellers = [occupant]
      useVaultStore().activeVaultId = 'vault-1'
      const survivor = makeRoom({ id: 'survivor', name: 'Water Treatment', size: 6 })
      const build = deferred()
      http.post.mockReturnValueOnce(build.promise as never)
      const building = store.buildRoom('Water Treatment', 0, 0, 'vault-1')

      await vi.waitFor(() => expect(http.post).toHaveBeenCalled())
      useVaultStore().activeVaultId = 'vault-2'
      build.resolve({ data: survivor })
      await building
      expect(http.get).not.toHaveBeenCalled()
      expect(roomIds()).toEqual(['absorbed'])
      expect(dwellerRefresh.allDwellers[0]?.room_id).toBe('absorbed')
    })

    it('should replace an existing room when the response id is already present', async () => {
      const existingRoom = makeRoom()
      const extendedRoom = makeRoom({ size: 6, capacity: 12, output: 20 })
      arrangeMutation(extendedRoom)
      store.rooms = [existingRoom]

      expect(await store.buildRoom('Power Generator', 3, 0, 'vault-1')).toBe('extended')
      expect(store.rooms).toEqual([extendedRoom])
    })

    it('drops rooms absorbed by a merge when the refetched list omits them', async () => {
      const survivor = makeRoom({ size: 9 })
      const absorbedA = makeRoom({ id: 'room-2', coordinate_x: 3 })
      const absorbedB = makeRoom({ id: 'room-3', coordinate_x: 6 })
      arrangeMutation(survivor)
      store.rooms = [survivor, absorbedA, absorbedB]

      expect(await store.buildRoom('Power Generator', 3, 1, 'vault-1')).toBe('extended')
      expect(store.rooms).toEqual([survivor])
    })

    it('should throw error with detail message', async () => {
      http.post.mockRejectedValueOnce(detailError('Insufficient caps'))
      await expect(store.buildRoom('Power Generator', 0, 0, 'vault-1')).rejects.toThrow(
        'Insufficient caps'
      )
      expect(audioManager.play).not.toHaveBeenCalled()
    })
  })

  describe('destroyRoom', () => {
    it('should destroy a room', async () => {
      http.delete.mockResolvedValueOnce({ data: undefined })
      http.get.mockResolvedValueOnce({ data: { id: 'vault-1', bottle_caps: 900 } })
      store.rooms = [
        makeRoom({ id: 'room-1', name: 'Power Gen' }),
        makeRoom({ id: 'room-2', name: 'Diner' }),
      ]
      cacheVault()

      await store.destroyRoom('room-1', 'vault-1')
      expect(http.delete).toHaveBeenCalledWith('/api/v1/rooms/destroy/room-1')
      expect(store.rooms).toEqual([expect.objectContaining({ id: 'room-2' })])
      expect(audioManager.play).toHaveBeenCalledWith('roomDestroy', 'sfx')
    })

    it('should handle errors', async () => {
      http.delete.mockRejectedValueOnce(new Error('Failed'))
      store.rooms = [{ id: 'room-1' } as any]
      await expect(store.destroyRoom('room-1', 'vault-1')).rejects.toThrow('Failed')
      expect(store.rooms).toHaveLength(1) // Room not removed on error
      expect(audioManager.play).not.toHaveBeenCalled()
    })
  })

  describe('upgradeRoom', () => {
    function mockUpgradeFlow(upgradedRoom: unknown, roomsList: unknown[]) {
      http.post.mockResolvedValueOnce({ data: upgradedRoom })
      http.get.mockImplementation((url: string) =>
        url.includes('/api/v1/rooms/vault/')
          ? Promise.resolve({ data: roomsList })
          : Promise.resolve({ data: { id: 'vault-1', bottle_caps: 500 } })
      )
    }

    it('upgrades the targeted room and leaves its neighbor unchanged', async () => {
      // An upgrade response without footprint data must not signal a merge.
      const original = makeRoom({ tier: 1, capacity: 10, output: 20, size: undefined })
      const neighbor = makeRoom({ id: 'room-2', name: 'Diner', tier: 1 })
      const upgraded = { ...original, tier: 2, capacity: 12, output: 24 }
      mockUpgradeFlow(upgraded, [upgraded, neighbor])
      store.rooms = [original, neighbor]
      cacheVault()

      await store.upgradeRoom('room-1', 'vault-1')
      expect(http.post).toHaveBeenCalledWith('/api/v1/rooms/upgrade/room-1', {})
      expect(store.rooms).toEqual([upgraded, neighbor])
      expect(store.mergedRoomId).toBeNull()
      expect(audioManager.play).toHaveBeenCalledWith('upgrade', 'sfx')
    })

    it.each(['Insufficient caps for upgrade', 'Room is already at maximum tier 3'])(
      'surfaces the API detail "%s"',
      async (detail) => {
        http.post.mockRejectedValueOnce(detailError(detail))
        await expect(store.upgradeRoom('room-1', 'vault-1')).rejects.toThrow(detail)
      }
    )

    it('should handle generic errors', async () => {
      http.post.mockRejectedValueOnce(new Error('Network error'))
      await expect(store.upgradeRoom('room-1', 'vault-1')).rejects.toThrow('Network error')
    })

    it('should resync rooms and flash the survivor when the upgrade merges', async () => {
      const absorbed = { id: 'room-1', name: 'Power Gen', tier: 1, size: 3 }
      const survivor = { id: 'room-9', name: 'Power Gen', tier: 2, size: 6 }
      mockUpgradeFlow(survivor, [survivor])
      store.rooms = [{ id: 'room-9', size: 3 } as any, absorbed as any]
      cacheVault()

      await store.upgradeRoom('room-1', 'vault-1')
      expect(store.rooms).toEqual([survivor])
      expect(store.mergedRoomId).toBe('room-9')
      expect(dwellerRefresh.fetchWithCurrentFilters).toHaveBeenCalledWith('vault-1')
      expect(audioManager.play).toHaveBeenCalledWith('roomMerge', 'sfx')
    })

    it('reconciles cached dweller details with the survivor room after a merge', async () => {
      const absorbed = { id: 'room-1', name: 'Power Gen', tier: 1, size: 3 }
      const survivor = makeRoom({ id: 'room-9', name: 'Power Gen', tier: 2, size: 6 })
      mockUpgradeFlow(survivor, [survivor])
      store.rooms = [absorbed as never]
      cacheVault()
      dwellerRefresh.allDwellers = [{ id: 'd1', room_id: 'room-9' }]
      dwellerRefresh.detailedDwellers = { d1: { id: 'd1', room: { id: 'room-1' } } }

      await store.upgradeRoom('room-1', 'vault-1')
      const detailed = dwellerRefresh.detailedDwellers.d1 as { room?: { id: string } | null }
      expect(detailed.room?.id).toBe('room-9')
    })
  })

  it('selects a room for placement and deselects it', () => {
    const room = { id: 'power-gen', name: 'Power Generator' } as any
    store.selectRoom(room)
    expect(store.selectedRoom).toEqual(room)
    expect(store.isPlacingRoom).toBe(true)
    store.deselectRoom()
    expect(store.selectedRoom).toBeNull()
    expect(store.isPlacingRoom).toBe(false)
  })

  describe('room remodeling', () => {
    it('applies the selected style and publishes the returned room', async () => {
      store.rooms = [makeRoom()]
      const styled = makeRoom({ room_style: 'party' })
      http.post.mockResolvedValueOnce({ data: styled })
      await expect(store.applyRoomStyle('room-1', 'party')).resolves.toEqual(styled)
      expect(http.post).toHaveBeenCalledWith('/api/v1/rooms/style/room-1', { style: 'party' })
      expect(store.rooms).toEqual([styled])
    })

    it('replaces a split footprint locally and preserves unrelated rooms', async () => {
      const source = makeRoom({ size: 6 })
      const pieces = [makeRoom(), makeRoom({ id: 'piece-2', coordinate_x: 3 })]
      store.rooms = [source, makeRoom({ id: 'other' })]
      http.post.mockResolvedValueOnce({ data: pieces })

      await store.remodelRoom(source.id)
      expect(http.post).toHaveBeenCalledWith(`/api/v1/rooms/split/${source.id}`, {})
      expect(store.rooms.map((room) => room.id)).toEqual(['other', 'room-1', 'piece-2'])
      expect(audioManager.play).toHaveBeenCalledWith('vaultBuild', 'sfx')
    })

    it('removes both merge inputs, accepts the survivor id, and keeps state on failure', async () => {
      store.rooms = [makeRoom(), makeRoom({ id: 'right' })]
      http.post.mockRejectedValueOnce(new Error('Incident active'))

      await expect(store.remodelRoom('room-1', 'right')).rejects.toThrow('Incident active')
      expect(store.rooms).toHaveLength(2)
      expect(audioManager.play).not.toHaveBeenCalled()
      http.post.mockResolvedValueOnce({ data: makeRoom({ size: 6 }) })
      await store.remodelRoom('right', 'room-1')
      expect(http.post).toHaveBeenLastCalledWith('/api/v1/rooms/merge/right', {
        other_room_id: 'room-1',
      })
      expect(store.rooms).toHaveLength(1)
      expect(store.rooms[0]?.size).toBe(6)
      expect(audioManager.play).toHaveBeenCalledWith('roomMerge', 'sfx')
    })
  })

  describe('room rush', () => {
    const payout = { power: 12, food: 0, water: 0, stimpack: 0, radaway: 0 }
    const quote = {
      can_rush: true,
      blocked_reason: null,
      fail_chance: 23,
      success_chance: 77,
      stacks: 2,
      max_stacks: 6,
      avg_ability: 8,
      avg_luck: 7,
      worker_count: 2,
      payout,
      caps_chance: 35,
      eligible_incidents: ['fire'],
      next_stack_penalty: 10,
    }
    const result = {
      outcome: 'success' as const,
      payout,
      caps: 120,
      xp_per_worker: 25,
      happiness_delta: 10,
      incident_id: null,
      incident_type: null,
      stacks_after: 3,
      next_fail_chance: 33,
      message: 'The rush succeeded.',
    }

    it('fetches a rush quote through the shared HTTP boundary', async () => {
      http.get.mockResolvedValueOnce({ data: quote })
      await expect(store.fetchRushQuote('room-1')).resolves.toEqual(quote)
      expect(http.get).toHaveBeenCalledWith('/api/v1/rooms/room-1/rush')
    })

    it('returns the rush before the vault refresh and flashes only after the feedback delay', async () => {
      const refresh = deferred()
      http.get.mockReturnValueOnce(refresh.promise as never)
      http.post.mockResolvedValueOnce({ data: result })
      vi.useFakeTimers()
      try {
        await expect(store.rushRoom('room-1', 'vault-1')).resolves.toEqual(result)
        // Wait for the lazy stores to start the refresh while its response is still held.
        await vi.dynamicImportSettled()
        expect(http.get).toHaveBeenCalledWith('/api/v1/vaults/vault-1')
        expect(http.post).toHaveBeenCalledWith('/api/v1/rooms/room-1/rush', {})
        expect(store.rushedRoomId).toBeNull()
        await vi.advanceTimersByTimeAsync(FEEDBACK_TIMING_MS.rushDelay)
        expect(store.rushedRoomId).toBe('room-1')
        expect(store.rushOutcome).toBe('success')
      } finally {
        refresh.resolve({ data: { id: 'vault-1' } })
        vi.useRealTimers()
      }
      await flushPromises()
      expect(useVaultStore().loadedVaults['vault-1']?.id).toBe('vault-1')
    })

    it('surfaces a rush conflict detail', async () => {
      http.post.mockRejectedValueOnce(detailError('Resolve the active incident before rushing.'))
      await expect(store.rushRoom('room-1', 'vault-1')).rejects.toThrow(
        'Resolve the active incident before rushing.'
      )
      expect(store.rushedRoomId).toBeNull()
      expect(store.rushOutcome).toBeNull()
    })
  })
})
