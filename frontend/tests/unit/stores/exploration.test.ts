import { describe, it, expect, beforeEach, afterEach, vi } from 'vite-plus/test'
import type { MockInstance } from 'vite-plus/test'
import { setActivePinia, createPinia } from 'pinia'
import { flushPromises } from '@vue/test-utils'
import { ref, nextTick } from 'vue'
import {
  ACTIVE_EXPLORATIONS_REFRESH_MS,
  useExplorationStore,
} from '@/modules/exploration/stores/exploration'
import { explorationApi } from '@/modules/exploration/api/exploration'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { addPendingReport } from '@/modules/exploration/composables/usePendingReports'
import { useProfileStore } from '@/modules/profile/stores/profile'
import { useToast } from '@/core/composables/useToast'
import type { UserProfile } from '@/modules/profile/models/profile'

vi.mock('@/modules/exploration/api/exploration', () => ({
  explorationApi: {
    dispatchToLocation: vi.fn(),
    redirect: vi.fn(),
    suggestHeading: vi.fn(),
    sendDwellerToWasteland: vi.fn(),
    getExplorationsByVault: vi.fn(),
    getExploration: vi.fn(),
    getExplorationProgress: vi.fn(),
    recallDweller: vi.fn(),
    completeExploration: vi.fn(),
    resolveOverflowItem: vi.fn(),
    getPendingOverflow: vi.fn(),
    getExplorationParty: vi.fn(),
  },
}))
vi.mock('@/modules/exploration/composables/usePendingReports', () => ({
  addPendingReport: vi.fn(),
}))

const mockSseEvent = ref<Record<string, unknown> | null>(null)

const markPartyAway = vi.fn()
const mockDwellerFilter = {
  dwellers: [{ id: 'dweller-1', first_name: 'Amata', last_name: 'Almodovar' }],
  fetchDwellerDetails: vi.fn().mockResolvedValue(null),
  refreshDwellerProjections: vi.fn().mockResolvedValue(undefined),
}

vi.mock('@/core/composables/useEventStream', () => ({
  useSse: vi.fn(() => ({
    start: vi.fn().mockResolvedValue(undefined),
    stopReconnect: vi.fn(),
    close: vi.fn(),
    event: mockSseEvent,
  })),
}))

vi.mock('@/modules/dwellers/stores/dweller', () => ({
  useDwellerStore: vi.fn(() => ({ filter: mockDwellerFilter, management: { markPartyAway } })),
}))

type Store = ReturnType<typeof useExplorationStore>
const api = vi.mocked(explorationApi)

/** A fresh base exploration; tests mutate store state, so it is rebuilt per test. */
const baseExploration = () => ({
  id: 'exploration-1',
  vault_id: 'vault-1',
  dweller_id: 'dweller-1',
  status: 'active',
  duration: 4,
  start_time: '2025-01-01T00:00:00Z',
  end_time: null,
  events: [],
  loot_collected: [],
  total_distance: 0,
  total_caps_found: 0,
  enemies_encountered: 0,
  created_at: '2025-01-01T00:00:00Z',
  updated_at: '2025-01-01T00:00:00Z',
  dweller_strength: 5,
  dweller_perception: 6,
  dweller_endurance: 7,
  dweller_charisma: 4,
  dweller_intelligence: 5,
  dweller_agility: 6,
  dweller_luck: 8,
})

let mockExploration = baseExploration()

const mockExplorationProgress = {
  id: 'exploration-1',
  status: 'ACTIVE',
  progress_percentage: 25.5,
  time_remaining_seconds: 10800,
  elapsed_time_seconds: 3600,
  events: [],
  loot_collected: [],
}

const mockRewardsSummary = {
  caps: 150,
  items: [
    { item_name: 'Desk Fan', quantity: 1, rarity: 'Common', found_at: '2025-01-01T00:00:00Z' },
  ],
  experience: 750,
  distance: 50,
  enemies_defeated: 5,
  events_encountered: 3,
}

/** An exploration row; only fields a test cares about need naming. */
const run = (overrides: Record<string, unknown> = {}) =>
  ({ ...mockExploration, ...overrides }) as typeof mockExploration

/** The body every send posts, plus supplies or a heading only when asked. */
const sendPayload = (overrides: Record<string, unknown> = {}) => ({
  dweller_id: 'dweller-1',
  duration: 4,
  stimpaks: 0,
  radaways: 0,
  ...overrides,
})

const explorationEvent = (type: string, description: string) => ({
  type,
  description,
  timestamp: '2026-01-01T00:05:00Z',
  time_elapsed_hours: 0.1,
})

/** Push one SSE frame onto the mocked stream and let the watcher settle. */
async function emitSse(data: Record<string, unknown>) {
  mockSseEvent.value = { event: 'exploration', data }
  await nextTick()
}

const toastShownFor = (message: string) =>
  useToast().toasts.value.some((toast) => toast.message === message)

/** A mocked API method of any signature — `never[]` params accept every concrete signature. */
type FailingApi = MockInstance<(...args: never[]) => unknown>

/** Failing action, its API mock, the store call, the thrown text and the recorded error. */
const mutations: [string, FailingApi, (s: Store) => Promise<unknown>, string, string][] = [
  [
    'sendDwellerToWasteland',
    api.sendDwellerToWasteland,
    (s) => s.sendDwellerToWasteland('vault-1', 'dweller-1', 4),
    'Failed to send dweller',
    'Failed to send dweller to wasteland',
  ],
  [
    'dispatchToLocation',
    api.dispatchToLocation,
    (s) => s.dispatchToLocation('vault-1', ['dweller-1'], 'loc-1'),
    'Dispatch failed',
    'Failed to dispatch dweller',
  ],
  [
    'recallDweller',
    api.recallDweller,
    (s) => s.recallDweller('exploration-1'),
    'Recall failed',
    'Failed to recall dweller',
  ],
  [
    'completeExploration',
    api.completeExploration,
    (s) => s.completeExploration('exploration-1'),
    'Complete failed',
    'Failed to complete exploration',
  ],
]
const actionFailures: typeof mutations = [
  ...mutations,
  [
    'fetchExplorationsByVault',
    api.getExplorationsByVault,
    (s) => s.fetchExplorationsByVault('vault-1'),
    'Fetch failed',
    'Failed to fetch explorations',
  ],
]

describe('Exploration Store', () => {
  let store: Store

  beforeEach(() => {
    setActivePinia(createPinia())
    useAuthStore().token = 'test-token'
    vi.clearAllMocks()
    mockExploration = baseExploration()
    useToast().toasts.value = []
    store = useExplorationStore()
  })

  /** Put a run in both the list and the active map, as a fetch would. */
  const seedActive = (overrides: Record<string, unknown> = {}) => {
    const seeded = run(overrides)
    store.explorations = [seeded]
    store.activeExplorations = { [seeded.id]: seeded }
    return seeded
  }

  /** Every successful action clears loading and asks dwellers to re-project. */
  const expectMutationSettled = () => {
    expect(store.isLoading).toBe(false)
    expect(store.error).toBeNull()
    expect(mockDwellerFilter.refreshDwellerProjections).toHaveBeenCalledWith('vault-1')
  }

  /** A recalled or completed run surfaces rewards, keeps its row and leaves the active map. */
  const expectRunSettled = (status: string, rewards: unknown) => {
    expect(store.lastRewards).toEqual(rewards)
    expect(store.explorations[0].status).toBe(status)
    expect(store.activeExplorations['exploration-1']).toBeUndefined()
    expectMutationSettled()
  }

  describe('switching vaults while a list is loading', () => {
    /** Ask for vault-1, then vault-2; vault-1 answers last. */
    const switchVaults = async (settleFirst: 'resolve' | 'reject') => {
      let resolve!: (rows: never[]) => void
      let reject!: (error: Error) => void
      api.getExplorationsByVault.mockImplementationOnce(
        () => new Promise((res, rej) => ([resolve, reject] = [res, rej]))
      )
      api.getExplorationsByVault.mockResolvedValueOnce([
        run({ id: 'current', vault_id: 'vault-2' }),
      ] as never)
      const late = store.refreshActiveExplorations('vault-1', { includeParties: true })
      await store.fetchExplorationsByVault('vault-2')
      if (settleFirst === 'resolve') resolve([run({ id: 'late' })] as never[])
      else reject(new Error('Fetch failed'))
      await late.catch(() => undefined)
    }

    it.each(['resolve', 'reject'] as const)('ignores a late %s from the old vault', async (how) => {
      await switchVaults(how)

      expect(store.explorations.map((e) => e.id)).toEqual(['current'])
      expect(Object.keys(store.activeExplorations)).toEqual(['current'])
      expect(store.error).toBeNull()
      expect(store.isLoading).toBe(false)
      // Parties of the new vault's runs must not be asked for under the old vault.
      expect(api.getExplorationParty).not.toHaveBeenCalled()
    })

    it('ignores a list that arrives after the account changed', async () => {
      let resolve!: (rows: never[]) => void
      api.getExplorationsByVault.mockImplementationOnce(() => new Promise((res) => (resolve = res)))
      const late = store.refreshActiveExplorations('vault-1', { includeParties: true })
      useAuthStore().sessionGeneration++
      resolve([run()] as never[])
      await late

      expect(store.explorations).toEqual([])
      expect(api.getExplorationParty).not.toHaveBeenCalled()
    })

    it.each([
      [
        'vault',
        () => {
          api.getExplorationsByVault.mockResolvedValueOnce([])
          return store.fetchExplorationsByVault('vault-2')
        },
      ],
      ['account', () => useAuthStore().sessionGeneration++],
    ])('ignores parties that arrive after the %s changed', async (_label, change) => {
      let resolve!: (party: never[]) => void
      api.getExplorationsByVault.mockResolvedValueOnce([run()] as never)
      api.getExplorationParty.mockImplementationOnce(() => new Promise((res) => (resolve = res)))
      const late = store.refreshActiveExplorations('vault-1', { includeParties: true })
      await vi.waitFor(() => expect(api.getExplorationParty).toHaveBeenCalled())
      await change()
      resolve([])
      await late

      expect(store.explorationPartyMap).toEqual({})
    })
  })

  it('should initialize with empty state', () => {
    expect(store.explorations).toEqual([])
    expect(store.activeExplorations).toEqual({})
    expect(store.lastRewards).toBeNull()
    expect(store.isLoading).toBe(false)
    expect(store.error).toBeNull()
  })

  describe('Getters', () => {
    it('getExplorationByDwellerId should return active exploration for dweller', () => {
      store.explorations = [mockExploration, run({ id: 'exploration-2', dweller_id: 'dweller-2' })]
      expect(store.getExplorationByDwellerId('dweller-1')).toEqual(mockExploration)
    })

    it('getExplorationByDwellerId should return undefined for a missing or completed run', () => {
      store.explorations = [run({ status: 'completed' })]
      expect(store.getExplorationByDwellerId('dweller-1')).toBeUndefined()
      expect(store.getExplorationByDwellerId('dweller-999')).toBeUndefined()
    })

    it('getActiveExplorationsForVault should filter by vault and active-ish status', () => {
      store.explorations = [
        mockExploration,
        run({ id: 'exploration-2', dweller_id: 'dweller-2' }),
        run({ id: 'exploration-3', dweller_id: 'dweller-3', vault_id: 'vault-2' }),
        run({ id: 'exploration-4', dweller_id: 'dweller-4', status: 'completed' }),
      ]

      expect(store.getActiveExplorationsForVault('vault-1').map((entry) => entry.id)).toEqual([
        'exploration-1',
        'exploration-2',
      ])
    })

    it('treats the return leg as active and prefers an active run over a stale returning one', () => {
      store.explorations = [run({ status: 'returning' })]

      expect(store.getExplorationByDwellerId('dweller-1')?.status).toBe('returning')
      expect(store.getActiveExplorationsForVault('vault-1').map((entry) => entry.id)).toEqual([
        'exploration-1',
      ])
      store.explorations = [
        run({ id: 'exploration-old', status: 'returning' }),
        run({ id: 'exploration-new', status: 'active' }),
        run({ id: 'exploration-done', dweller_id: 'dweller-3', status: 'completed' }),
      ]
      expect(store.getExplorationByDwellerId('dweller-1')?.id).toBe('exploration-new')
      expect(store.getActiveExplorationsForVault('vault-1').map((entry) => entry.id)).toEqual([
        'exploration-old',
        'exploration-new',
      ])
    })
  })

  it.each(mutations)('%s settles before the roster reload', async (name, apiCall, act) => {
    const roster = Promise.withResolvers<void>()
    mockDwellerFilter.refreshDwellerProjections.mockReturnValueOnce(roster.promise)
    if (name === 'recallDweller')
      apiCall.mockResolvedValueOnce({
        exploration: run({ status: 'returning' }),
        rewards_summary: null,
      })
    else if (name === 'completeExploration')
      apiCall.mockResolvedValueOnce({
        exploration: run({ status: 'completed' }),
        rewards_summary: mockRewardsSummary,
      })
    else apiCall.mockResolvedValueOnce(run())
    const settled = vi.fn()
    const pending = act(store).then(settled)
    await flushPromises()
    roster.resolve()
    expect(settled).toHaveBeenCalledOnce()
    if (name === 'recallDweller') {
      expect(store.activeExplorations['exploration-1'].status).toBe('returning')
      expect(toastShownFor('Dweller recalled — heading home')).toBe(true)
      expect(store.lastRewards).toBeNull()
    }
    await pending
    expectMutationSettled()
  })

  it('keeps the latest list when an older poll resolves last', async () => {
    const p = Promise.withResolvers<(typeof mockExploration)[]>()
    api.getExplorationsByVault.mockReturnValueOnce(p.promise).mockResolvedValueOnce([])
    const first = store.fetchExplorationsByVault('vault-1')
    await store.fetchExplorationsByVault('vault-1')
    p.resolve([run()])
    await first
    expect(store.explorations).toEqual([])
  })
  it('loads a completed direct link even if the active list finishes first', async () => {
    const detail = Promise.withResolvers<typeof mockExploration>()
    api.getExploration.mockReturnValueOnce(detail.promise)
    const pending = store.fetchExplorationDetails('exploration-1')
    api.getExplorationsByVault.mockResolvedValueOnce([])
    await store.fetchExplorationsByVault('vault-1')
    detail.resolve(run({ status: 'completed' }))
    await pending
    expect(store.explorations[0]?.status).toBe('completed')
  })

  it('keeps the newest detail for the same run', async () => {
    const p = Promise.withResolvers<typeof mockExploration>()
    api.getExploration
      .mockReturnValueOnce(p.promise)
      .mockResolvedValueOnce(run({ status: 'completed' }))
    const first = store.fetchExplorationDetails('exploration-1')
    await store.fetchExplorationDetails('exploration-1')
    p.resolve(run())
    await first
    expect(store.explorations[0].status).toBe('completed')
  })
  it('keeps the newest party for the same vault', async () => {
    seedActive()
    const member = {
      exploration_id: 'exploration-1',
      vault_id: 'vault-1',
      dweller_id: 'dweller-1',
      slot_number: 1,
      status: 'active',
    }
    const p = Promise.withResolvers<(typeof member & { id: string })[]>()
    api.getExplorationParty
      .mockReturnValueOnce(p.promise)
      .mockResolvedValueOnce([{ ...member, id: 'new' }])
    const first = store.fetchPartiesForActiveExplorations('vault-1')
    await store.fetchPartiesForActiveExplorations('vault-1')
    p.resolve([{ ...member, id: 'old' }])
    await first
    expect(store.explorationPartyMap['exploration-1'][0].id).toBe('new')
  })
  it('propagates a rejected departure during the first list load for its vault', async () => {
    const p = Promise.withResolvers<typeof mockExploration>()
    api.sendDwellerToWasteland.mockReturnValueOnce(p.promise)
    const sending = store.sendDwellerToWasteland('vault-1', 'dweller-1', 4)
    api.getExplorationsByVault.mockResolvedValueOnce([])
    await store.fetchExplorationsByVault('vault-1')
    p.reject(new Error('actual rejection'))
    await expect(sending).rejects.toThrow('actual rejection')
  })
  it('keeps a confirmed dispatch and unrelated runs from a late initial list', async () => {
    const poll = Promise.withResolvers<(typeof mockExploration)[]>()
    api.getExplorationsByVault.mockReturnValueOnce(poll.promise)
    const pending = store.fetchExplorationsByVault('vault-1')
    api.sendDwellerToWasteland.mockResolvedValueOnce(mockExploration)
    await store.sendDwellerToWasteland('vault-1', 'dweller-1', 4)
    const other = run({ id: 'other', dweller_id: 'dweller-2' })
    poll.resolve([other])
    await pending
    expect(store.explorations).toEqual(expect.arrayContaining([mockExploration, other]))
    expect(Object.keys(store.activeExplorations).sort()).toEqual(['exploration-1', 'other'])
    expect(markPartyAway).toHaveBeenCalledWith(['dweller-1'], 'exploring')
  })

  it('does not resurrect a completed run from a pending detail read', async () => {
    seedActive()
    const detail = Promise.withResolvers<typeof mockExploration>()
    api.getExploration.mockReturnValueOnce(detail.promise)
    const pending = store.fetchExplorationDetails('exploration-1')
    api.completeExploration.mockResolvedValueOnce({
      exploration: run({ status: 'completed' }),
      rewards_summary: mockRewardsSummary,
    })
    await store.completeExploration('exploration-1')
    detail.resolve(mockExploration)
    await pending
    expectRunSettled('completed', mockRewardsSummary)
  })

  it.each(['account', 'vault'])('ignores loot after a change of %s', async (change) => {
    api.completeExploration.mockResolvedValueOnce({
      exploration: run({ status: 'completed' }),
      rewards_summary: mockRewardsSummary,
    })
    const pending = store.completeExploration('exploration-1')
    if (change === 'account') useAuthStore().sessionGeneration++
    else {
      api.getExplorationsByVault.mockResolvedValueOnce([])
      await store.fetchExplorationsByVault('vault-2')
    }
    expect(await pending).toBeNull()
    expect(store.lastRewards).toBeNull()
    expect(store.explorations).toEqual([])
    expect(mockDwellerFilter.refreshDwellerProjections).not.toHaveBeenCalled()
  })

  describe('sendDwellerToWasteland Action', () => {
    it('should send dweller successfully', async () => {
      api.sendDwellerToWasteland.mockResolvedValueOnce(mockExploration)

      expect(await store.sendDwellerToWasteland('vault-1', 'dweller-1', 4)).toEqual(mockExploration)
      expect(api.sendDwellerToWasteland).toHaveBeenCalledWith('vault-1', sendPayload())
      expect(store.explorations).toContainEqual(mockExploration)
      expect(store.activeExplorations['exploration-1']).toEqual(mockExploration)
      // The dweller left their room: both projections refresh before the caller moves on.
      expectMutationSettled()
    })

    it('should set loading state correctly', async () => {
      let loadingDuringRequest = false
      api.sendDwellerToWasteland.mockImplementation(async () => {
        loadingDuringRequest = store.isLoading
        return mockExploration
      })
      await store.sendDwellerToWasteland('vault-1', 'dweller-1', 4)
      expect(loadingDuringRequest).toBe(true)
      expect(store.isLoading).toBe(false)
    })

    it('sends heading_degrees with supplies and omits it for a free-roam send', async () => {
      api.sendDwellerToWasteland.mockResolvedValue(mockExploration)
      await store.sendDwellerToWasteland('vault-1', 'dweller-1', 4, 2, 1, 90)
      expect(api.sendDwellerToWasteland).toHaveBeenCalledWith(
        'vault-1',
        sendPayload({ stimpaks: 2, radaways: 1, heading_degrees: 90 })
      )
      await store.sendDwellerToWasteland('vault-1', 'dweller-1', 4)
      expect(api.sendDwellerToWasteland).toHaveBeenLastCalledWith('vault-1', sendPayload())
    })
  })

  describe('dispatchToLocation Action', () => {
    it('should dispatch a dweller to a location successfully', async () => {
      api.dispatchToLocation.mockResolvedValueOnce(mockExploration)

      const result = await store.dispatchToLocation('vault-1', ['dweller-1'], 'loc-1')

      expect(api.dispatchToLocation).toHaveBeenCalledWith('vault-1', {
        dwellerIds: ['dweller-1'],
        locationId: 'loc-1',
        stimpaks: 0,
        radaways: 0,
        purpose: 'clear',
      })
      expect(result).toEqual(mockExploration)
      expect(store.explorations).toContainEqual(mockExploration)
      expect(store.activeExplorations['exploration-1']).toEqual(mockExploration)
      expectMutationSettled()
    })

    it('should upsert an existing exploration instead of duplicating it', async () => {
      seedActive()
      api.dispatchToLocation.mockResolvedValueOnce(run({ total_caps_found: 100 }))
      await store.dispatchToLocation('vault-1', ['dweller-1', 'dweller-2'], 'loc-1')
      expect(store.explorations).toHaveLength(1)
      expect(store.explorations[0].total_caps_found).toBe(100)
      expect(markPartyAway).toHaveBeenCalledWith(['dweller-1', 'dweller-2'], 'exploring')
    })
  })

  describe('redirectExploration Action', () => {
    it('replaces the roam with the dispatch the server returns', async () => {
      seedActive()
      api.redirect.mockResolvedValueOnce(run({ target_location_id: 'loc-1' }))
      await store.redirectExploration('exploration-1', { location_id: 'loc-1' })
      expect(api.redirect).toHaveBeenCalledWith('exploration-1', { location_id: 'loc-1' })
      expect(store.explorations).toHaveLength(1)
      expect(store.explorations[0].target_location_id).toBe('loc-1')
    })
  })

  describe('fetchExplorationsByVault Action', () => {
    it('should fetch active explorations successfully', async () => {
      const explorations = [mockExploration, run({ id: 'exploration-2' })]
      api.getExplorationsByVault.mockResolvedValueOnce(explorations)
      expect(await store.fetchExplorationsByVault('vault-1', true)).toEqual(explorations)
      expect(api.getExplorationsByVault).toHaveBeenCalledWith('vault-1', true)
      expect(store.explorations).toEqual(explorations)
      expect(Object.keys(store.activeExplorations)).toHaveLength(2)
    })

    it('keeps the pack figures and activity the list payload now carries', async () => {
      api.getExplorationsByVault.mockResolvedValueOnce([
        run({
          events: [explorationEvent('loot', 'Found a desk fan')],
          loot_collected: mockRewardsSummary.items,
          carry_capacity: 21,
          pack_slots_used: 2,
        }),
      ])
      const [exploration] = await store.fetchExplorationsByVault('vault-1', true)

      expect(exploration).toMatchObject({ carry_capacity: 21, pack_slots_used: 2 })
      expect(exploration.loot_collected).toHaveLength(1)
      expect(exploration.events[0]?.description).toBe('Found a desk fan')
    })

    it('should fetch all explorations and map only the active ones when activeOnly is false', async () => {
      const explorations = [mockExploration, run({ id: 'exploration-2', status: 'completed' })]
      api.getExplorationsByVault.mockResolvedValueOnce(explorations)
      await store.fetchExplorationsByVault('vault-1', false)
      expect(api.getExplorationsByVault).toHaveBeenCalledWith('vault-1', false)
      expect(store.explorations).toEqual(explorations)
      expect(Object.keys(store.activeExplorations)).toHaveLength(1)
    })

    it('should handle empty response', async () => {
      api.getExplorationsByVault.mockResolvedValueOnce([])
      await store.fetchExplorationsByVault('vault-1')
      expect(store.explorations).toEqual([])
      expect(store.activeExplorations).toEqual({})
    })

    it('does not toggle loading for a silent background refresh', () => {
      api.getExplorationsByVault.mockImplementationOnce(() => new Promise(() => undefined))
      void store.fetchExplorationsByVault('vault-1', true, true)
      expect(store.isLoading).toBe(false)
    })

    it('keeps the previous error when a silent refresh fails and clears it on success', async () => {
      store.error = 'previous error'
      api.getExplorationsByVault.mockRejectedValueOnce(new Error('Fetch failed'))
      await expect(store.fetchExplorationsByVault('vault-1', true, true)).rejects.toThrow(
        'Fetch failed'
      )
      expect(store.error).toBe('previous error')
      api.getExplorationsByVault.mockResolvedValueOnce([])
      await store.fetchExplorationsByVault('vault-1', true, true)
      expect(store.error).toBeNull()
    })
  })

  describe('action failures', () => {
    it.each(actionFailures)(
      '%s rejects, records the store error and clears loading',
      async (_, failingApi, invoke, thrown, recorded) => {
        failingApi.mockRejectedValueOnce(new Error(thrown))
        await expect(invoke(store)).rejects.toThrow(thrown)
        expect(store.error).toBe(recorded)
        expect(store.isLoading).toBe(false)
      }
    )

    it('propagates a progress failure without touching the shared error', async () => {
      api.getExplorationProgress.mockRejectedValueOnce(new Error('Progress fetch failed'))
      await expect(store.fetchExplorationProgress('exploration-1')).rejects.toThrow(
        'Progress fetch failed'
      )
      expect(store.error).toBeNull()
    })
  })

  describe('fetchExplorationDetails Action', () => {
    it('should fetch and update exploration details', async () => {
      seedActive()
      const updatedExploration = run({ total_distance: 50 })
      api.getExploration.mockResolvedValueOnce(updatedExploration)
      expect(await store.fetchExplorationDetails('exploration-1')).toEqual(updatedExploration)
      expect(api.getExploration).toHaveBeenCalledWith('exploration-1')
      expect(store.explorations[0]).toEqual(updatedExploration)
      expect(store.activeExplorations['exploration-1']).toEqual(updatedExploration)
    })

    it('drops a run from the active map once it completes but keeps it for the detail view', async () => {
      const completedExploration = run({ status: 'completed' })
      seedActive()
      api.getExploration.mockResolvedValueOnce(completedExploration)

      await store.fetchExplorationDetails('exploration-1')
      expect(store.activeExplorations['exploration-1']).toBeUndefined()
      expect(store.explorations[0].status).toBe('completed')
      // A directly loaded completed run is still retained when it was not cached.
      store.explorations = []
      api.getExploration.mockResolvedValueOnce(completedExploration)
      await store.fetchExplorationDetails('exploration-1')
      expect(store.explorations).toEqual([completedExploration])
      expect(store.activeExplorations['exploration-1']).toBeUndefined()
    })

    it('surfaces the failure to the caller', async () => {
      api.getExploration.mockRejectedValueOnce(new Error('Fetch failed'))
      await expect(store.fetchExplorationDetails('exploration-1')).rejects.toThrow('Fetch failed')
    })
  })

  describe('fetchExplorationProgress Action', () => {
    it('should fetch progress successfully', async () => {
      api.getExplorationProgress.mockResolvedValueOnce(mockExplorationProgress)
      expect(await store.fetchExplorationProgress('exploration-1')).toEqual(mockExplorationProgress)
      expect(api.getExplorationProgress).toHaveBeenCalledWith('exploration-1')
    })
  })

  describe('recallDweller Action', () => {
    it('should recall dweller successfully', async () => {
      seedActive()
      const response = {
        exploration: run({ status: 'recalled' }),
        rewards_summary: { ...mockRewardsSummary, recalled_early: true, progress_percentage: 50 },
      }
      api.recallDweller.mockResolvedValueOnce(response)

      expect(await store.recallDweller('exploration-1')).toEqual(response)
      expect(api.recallDweller).toHaveBeenCalledWith('exploration-1')
      // The vault comes from the settled run, not from an ambient store read.
      expectRunSettled('recalled', response.rewards_summary)
    })
  })

  describe('completeExploration Action', () => {
    it('should complete exploration successfully', async () => {
      seedActive()
      const response = {
        exploration: run({ status: 'completed' }),
        rewards_summary: mockRewardsSummary,
      }
      api.completeExploration.mockResolvedValueOnce(response)

      expect(await store.completeExploration('exploration-1')).toEqual(response)
      expect(api.completeExploration).toHaveBeenCalledWith('exploration-1')
      expectRunSettled('completed', response.rewards_summary)
    })
  })

  it('should clear error', () => {
    store.error = 'Some error'
    store.clearError()
    expect(store.error).toBeNull()
  })

  describe('State Management', () => {
    it('keeps the explorations array and the active map in sync on fetch and detail update', async () => {
      api.getExplorationsByVault.mockResolvedValueOnce([
        mockExploration,
        run({ id: 'exploration-2', dweller_id: 'dweller-2' }),
        run({ id: 'exploration-3', dweller_id: 'dweller-3', status: 'completed' }),
      ])

      await store.fetchExplorationsByVault('vault-1')
      expect(store.explorations).toHaveLength(3)
      expect(Object.keys(store.activeExplorations)).toEqual(['exploration-1', 'exploration-2'])
      api.getExploration.mockResolvedValueOnce(
        run({
          total_caps_found: 100,
          events: [{ type: 'loot_found', description: 'Found loot!' }],
        })
      )
      await store.fetchExplorationDetails('exploration-1')
      expect(store.explorations[0].total_caps_found).toBe(100)
      expect(store.activeExplorations['exploration-1'].total_caps_found).toBe(100)
      expect(store.explorations[0].events).toHaveLength(1)
    })
  })

  describe('SSE updates', () => {
    beforeEach(() => {
      store.explorations = [run()]
      store.activeExplorations = { 'exploration-1': run() }
      store.startSseSubscription('vault-1', 'test-token')
    })

    afterEach(() => {
      store.stopSseSubscription()
      mockSseEvent.value = null
    })

    describe('SSE Rewards Enqueuing', () => {
      it('should enqueue rewards via addPendingReport on completion SSE', async () => {
        await emitSse({
          type: 'exploration_complete',
          exploration_id: 'exploration-1',
          dweller_id: 'dweller-1',
          rewards: mockRewardsSummary,
        })
        expect(addPendingReport).toHaveBeenCalledWith({
          explorationId: 'exploration-1',
          vaultId: 'vault-1',
          dwellerId: 'dweller-1',
          dwellerName: 'Amata Almodovar',
          rewards: mockRewardsSummary,
        })

        // The tick finished the run server-side: no action ran, so the event must refresh.
        expect(mockDwellerFilter.refreshDwellerProjections).toHaveBeenCalledWith('vault-1')
      })

      it('should use fallback dweller name when dweller not found', async () => {
        await emitSse({
          type: 'exploration_complete',
          exploration_id: 'exploration-2',
          dweller_id: 'unknown-dweller',
          rewards: mockRewardsSummary,
        })
        expect(addPendingReport).toHaveBeenCalledWith({
          explorationId: 'exploration-2',
          vaultId: 'vault-1',
          dwellerId: 'unknown-dweller',
          dwellerName: 'Dweller',
          rewards: mockRewardsSummary,
        })
      })

      it('should still set pendingSseRewards for live display', async () => {
        await emitSse({
          type: 'exploration_complete',
          dweller_id: 'dweller-1',
          rewards: mockRewardsSummary,
        })
        expect(store.pendingSseRewards).toEqual({
          rewards: mockRewardsSummary,
          dwellerId: 'dweller-1',
        })
        await emitSse({ type: 'exploration_complete' })
        expect(store.pendingSseRewards).toMatchObject({ dwellerId: '', rewards: { caps: 0 } })
      })
    })

    it('closes the journey without queuing a reward report', async () => {
      // The handler rewrites the shared row, so both collections alias one object.
      seedActive()
      store.activeExplorations = { 'exploration-1': store.explorations[0] }

      await emitSse({
        type: 'exploration_deleted',
        exploration_id: 'exploration-1',
        dweller_id: 'dweller-1',
        status: 'recalled',
      })
      expect(store.explorations[0].status).toBe('recalled')
      expect(store.activeExplorations['exploration-1']).toBeUndefined()
      expect(store.pendingSseRewards).toBeNull()
      expect(addPendingReport).not.toHaveBeenCalled()
    })

    describe('SSE Live Event Log', () => {
      it('appends live event frames and updates counters and health', async () => {
        await emitSse({
          type: 'combat',
          exploration_id: 'exploration-1',
          event: explorationEvent('combat', 'Raider attacked'),
          total_caps_found: 120,
          enemies_encountered: 3,
          stimpaks: 2,
          radaways: 1,
          health: 85,
          radiation: 12,
        })
        const updated = store.activeExplorations['exploration-1']
        expect(updated.events).toHaveLength(1)
        expect(updated.events[0].description).toBe('Raider attacked')
        expect(updated).toMatchObject({
          total_caps_found: 120,
          enemies_encountered: 3,
          stimpaks: 2,
          radaways: 1,
          health: 85,
          radiation: 12,
        })
      })

      it('deduplicates repeated event frames while still updating counters', async () => {
        const frame = {
          type: 'loot',
          exploration_id: 'exploration-1',
          event: explorationEvent('loot', 'Found a stash'),
        }

        await emitSse(frame)
        await emitSse({ ...frame, total_caps_found: 55 })
        expect(store.activeExplorations['exploration-1'].events).toHaveLength(1)
        expect(store.activeExplorations['exploration-1'].total_caps_found).toBe(55)
      })

      it('ignores foreign frames, frames without a type, and frames for unknown explorations', async () => {
        mockSseEvent.value = { event: 'tick', data: { type: 'exploration_complete' } }
        await nextTick()
        mockSseEvent.value = null
        await nextTick()
        mockSseEvent.value = { event: 'exploration', data: null }
        await nextTick()

        await emitSse({
          type: 'combat',
          exploration_id: 'unknown-exploration',
          event: explorationEvent('combat', 'Ghost'),
        })
        expect(store.pendingSseRewards).toBeNull()
        expect(store.explorations[0].events).toHaveLength(0)
      })
    })

    describe('SSE Equip Event', () => {
      const profileWithNotifications = (disabledCategories: string[]): UserProfile =>
        ({
          preferences: { notifications: { version: 1, disabled_categories: disabledCategories } },
        }) as UserProfile

      const equipFrame = {
        type: 'combat',
        exploration_id: 'exploration-1',
        dweller_id: 'dweller-1',
        event: explorationEvent('equip', 'Equipped a Hunting Rifle'),
      }

      it.each([
        ['shows', 'exploration_updates is enabled', [], true],
        ['does not toast', 'exploration_updates is disabled', ['exploration_updates'], false],
      ] as [string, string, string[], boolean][])(
        '%s an equip toast when %s',
        async (_, __, disabledCategories, expected) => {
          useProfileStore().profile = profileWithNotifications(disabledCategories)
          await emitSse(equipFrame)
          expect(toastShownFor('Amata Almodovar equipped a Hunting Rifle')).toBe(expected)
        }
      )

      it('refreshes dweller details on an equip event', async () => {
        await emitSse(equipFrame)
        expect(mockDwellerFilter.fetchDwellerDetails).toHaveBeenCalledWith('dweller-1', true)
      })

      it('does not refresh dweller details for a non-equip event', async () => {
        await emitSse({
          type: 'combat',
          exploration_id: 'exploration-1',
          dweller_id: 'dweller-1',
          event: explorationEvent('combat', 'Raider attacked'),
        })
        expect(mockDwellerFilter.fetchDwellerDetails).not.toHaveBeenCalled()
      })
    })
  })

  describe('refreshActiveExplorations Action', () => {
    it('keeps streamed vitals across list refreshes only for the same run', async () => {
      store.activeExplorations['exploration-1'] = { ...mockExploration, health: 0, radiation: 54 }
      api.getExplorationsByVault.mockResolvedValueOnce([mockExploration, run({ id: 'new' })])
      await store.refreshActiveExplorations('vault-1', { silent: true })
      expect(store.activeExplorations['exploration-1']).toMatchObject({ health: 0, radiation: 54 })
      expect(store.activeExplorations.new?.radiation).toBeUndefined()
    })

    it('exposes the shared refresh cadence', () => {
      expect(ACTIVE_EXPLORATIONS_REFRESH_MS).toBe(15_000)
    })

    it('fetches the active list once and updates the active map', async () => {
      const explorations = [
        mockExploration,
        run({ id: 'exploration-2', dweller_id: 'dweller-2', status: 'returning' }),
        run({ id: 'exploration-3', dweller_id: 'dweller-3', status: 'completed' }),
      ]
      api.getExplorationsByVault.mockResolvedValueOnce(explorations)

      expect(await store.refreshActiveExplorations('vault-1')).toEqual(explorations)
      expect(api.getExplorationsByVault).toHaveBeenCalledTimes(1)
      expect(api.getExplorationsByVault).toHaveBeenCalledWith('vault-1', true)
      expect(Object.keys(store.activeExplorations)).toEqual(['exploration-1', 'exploration-2'])
      expect(api.getExplorationParty).not.toHaveBeenCalled()
    })

    it('fetches parties only when includeParties is requested', async () => {
      api.getExplorationsByVault.mockResolvedValueOnce([mockExploration])
      api.getExplorationParty.mockResolvedValueOnce([])
      await store.refreshActiveExplorations('vault-1', { includeParties: true })
      expect(api.getExplorationParty).toHaveBeenCalledWith('vault-1', 'exploration-1')
      expect(store.explorationPartyMap).toEqual({ 'exploration-1': [] })
    })

    it('refreshes parties from the newly fetched active map', async () => {
      store.activeExplorations = { 'stale-exploration': run({ id: 'stale-exploration' }) }
      api.getExplorationsByVault.mockResolvedValueOnce([
        run(),
        run({ id: 'exploration-2', dweller_id: 'dweller-2' }),
      ])
      api.getExplorationParty.mockResolvedValue([])

      await store.refreshActiveExplorations('vault-1', { includeParties: true })
      expect(api.getExplorationParty).toHaveBeenCalledTimes(2)
      expect(api.getExplorationParty).toHaveBeenCalledWith('vault-1', 'exploration-1')
      expect(api.getExplorationParty).toHaveBeenCalledWith('vault-1', 'exploration-2')
      expect(api.getExplorationParty).not.toHaveBeenCalledWith('vault-1', 'stale-exploration')
    })

    it('surfaces loading and error state for an initial load', async () => {
      api.getExplorationsByVault.mockImplementationOnce(() => new Promise(() => undefined))
      void store.refreshActiveExplorations('vault-1')
      expect(store.isLoading).toBe(true)
    })

    it('records the failure for an initial load and clears loading', async () => {
      api.getExplorationsByVault.mockRejectedValueOnce(new Error('Fetch failed'))
      await expect(store.refreshActiveExplorations('vault-1')).rejects.toThrow('Fetch failed')
      expect(store.error).toBe('Failed to fetch explorations')
      expect(store.isLoading).toBe(false)
    })

    it('stays silent for polling and skips parties on failure', async () => {
      store.error = 'previous error'
      api.getExplorationsByVault.mockRejectedValueOnce(new Error('Fetch failed'))
      await expect(store.refreshActiveExplorations('vault-1', { silent: true })).rejects.toThrow(
        'Fetch failed'
      )
      expect(store.error).toBe('previous error')
      expect(store.isLoading).toBe(false)
      expect(api.getExplorationParty).not.toHaveBeenCalled()
    })
  })

  describe('fetchPartiesForActiveExplorations Action', () => {
    it('collects one roster per active run and retains empty dispatch parties', async () => {
      store.activeExplorations = {
        'exploration-1': run(),
        'exploration-2': run({ id: 'exploration-2' }),
      }
      api.getExplorationParty
        .mockResolvedValueOnce([
          {
            id: 'member-1',
            exploration_id: 'exploration-1',
            vault_id: 'vault-1',
            dweller_id: 'dweller-1',
            slot_number: 1,
            status: 'assigned',
            created_at: null,
            updated_at: null,
          },
        ])
        .mockResolvedValueOnce([])

      await store.fetchPartiesForActiveExplorations('vault-1')

      expect(api.getExplorationParty).toHaveBeenCalledWith('vault-1', 'exploration-1')
      expect(api.getExplorationParty).toHaveBeenCalledWith('vault-1', 'exploration-2')
      expect(store.explorationPartyMap['exploration-1']).toHaveLength(1)
      expect(store.explorationPartyMap['exploration-2']).toEqual([])
    })

    it('falls back to an empty roster when a party fetch fails', async () => {
      store.activeExplorations = { 'exploration-1': run() }
      api.getExplorationParty.mockRejectedValueOnce(new Error('network'))
      await store.fetchPartiesForActiveExplorations('vault-1')
      expect(store.explorationPartyMap).toEqual({ 'exploration-1': [] })
    })
  })
})
