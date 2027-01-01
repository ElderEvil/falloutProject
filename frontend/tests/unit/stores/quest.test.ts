import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { setActivePinia, createPinia } from 'pinia'
import { groupQuestsByType } from '@/modules/progression/models/quest'
import { useQuestStore } from '@/modules/progression/stores/quest'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { useToast } from '@/core/composables/useToast'
import axios from '@/core/plugins/axios'

const invalidateVaultProjections = vi.hoisted(() => vi.fn())

// Keep the real store; stub only the projection refresh so reward claims do not
// fire extra reads into these axios fixtures.
vi.mock('@/modules/vault/stores/vault', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/modules/vault/stores/vault')>()
  return { ...actual, invalidateVaultProjections }
})

vi.mock('@/core/plugins/axios')

type VaultQuest = ReturnType<typeof useQuestStore>['vaultQuests'][number]

/** A vault quest; only the fields a test cares about need naming. */
const vaultQuest = (overrides: Record<string, unknown> = {}) =>
  ({
    id: '1',
    title: 'Quest 1',
    short_description: 'Test',
    long_description: 'Test',
    requirements: 'Test',
    rewards: 'Test',
    created_at: '2025-01-01',
    updated_at: '2025-01-01',
    is_visible: true,
    is_completed: false,
    started_at: '2025-01-02T00:00:00Z',
    duration_minutes: 60,
    ...overrides,
  }) as VaultQuest

function deferred<T = unknown>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('Quest Store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    useToast().toasts.value = []
  })

  describe('Initial State', () => {
    it('starts idle with no quests', () => {
      const store = useQuestStore()
      expect(store.quests).toEqual([])
      expect(store.vaultQuests).toEqual([])
      expect(store.isLoading).toBe(false)
    })
  })

  it('sends the selected party with start in one mutation request', async () => {
    const store = useQuestStore()
    store.vaultQuests = [vaultQuest({ id: 'quest-1', started_at: null })]
    const party = ['dweller-1', 'dweller-2']
    const { filter } = useDwellerStore()
    filter.dwellers = [{ id: 'dweller-1', status: 'working', room_id: 'diner' }] as never
    filter.allDwellers = [...filter.dwellers]
    filter.allDwellersLoadedVaultId = 'vault-1'
    filter.detailedDwellers['dweller-1'] = { id: 'dweller-1', room: { id: 'diner' } } as never
    vi.mocked(axios.post).mockResolvedValue({
      data: vaultQuest({ id: 'quest-1', party_dweller_ids: party }),
    })
    // Hold roster reads open. Dispatch must finish from the POST response alone.
    const refresh = deferred<{ data: unknown[] }>()
    vi.mocked(axios.get).mockReturnValue(refresh.promise)

    await store.startQuest('vault-1', 'quest-1', ['dweller-1', 'dweller-2'])
    expect(axios.post).toHaveBeenCalledExactlyOnceWith('/api/v1/quests/vault-1/quest-1/start', {
      dweller_ids: ['dweller-1', 'dweller-2'],
    })
    for (const list of [filter.dwellers, filter.allDwellers])
      expect(list[0]).toMatchObject({ status: 'questing', room_id: null })
    expect(filter.detailedDwellers['dweller-1']).toMatchObject({ status: 'questing', room: null })
    await store.fetchPartiesForActiveQuests('vault-1')
    expect(store.questPartyMap['quest-1'].map((m) => m.dweller_id)).toEqual(party)
    refresh.resolve({ data: [] })
    expect(store.vaultQuests[0].started_at).toBe('2025-01-02T00:00:00Z')
    expect(vi.mocked(axios.get).mock.calls.some(([url]) => String(url).includes('/quests/'))).toBe(
      false
    )
    // Both dweller projections are re-read: rooms must stop drawing the party.
    const dwellerReads = vi
      .mocked(axios.get)
      .mock.calls.filter(([url]) => String(url).includes('/dwellers/vault/vault-1/'))
    expect(dwellerReads).toHaveLength(2)
  })

  it.each(['vault', 'account'])('ignores a late departure after a %s switch', async (change) => {
    const store = useQuestStore()
    store.adoptVault('a')
    const pending = deferred<{ data: unknown }>()
    vi.mocked(axios.post).mockReturnValueOnce(pending.promise)
    const start = store.startQuest('a', '1', ['scout'])
    if (change === 'vault') store.adoptVault('b')
    else useAuthStore().sessionGeneration++
    store.vaultQuests = [vaultQuest({ started_at: null })]
    pending.resolve({ data: vaultQuest() })
    await start
    expect(store.vaultQuests[0].started_at).toBeNull()
    expect(axios.get).not.toHaveBeenCalled()
  })

  describe('Computed Properties', () => {
    it('should filter active and completed quests', () => {
      const store = useQuestStore()
      store.vaultQuests = [
        vaultQuest(),
        vaultQuest({ id: '2', title: 'Completed Quest', is_completed: true }),
      ]

      expect(store.questCategories.active.map((quest) => quest.id)).toEqual(['1'])
      expect(store.questCategories.completed.map((quest) => quest.id)).toEqual(['2'])
    })

    it('should filter available quests (not started)', () => {
      const store = useQuestStore()
      // availableQuests now filters from vaultQuests (not quests)
      store.vaultQuests = [
        vaultQuest({ title: 'Started Quest' }),
        vaultQuest({ id: '2', title: 'Available Quest', started_at: null, duration_minutes: null }),
      ]

      expect(store.questCategories.available.map((quest) => quest.id)).toEqual(['2'])
    })

    it('classifies a travelling quest into the returning bucket', () => {
      const store = useQuestStore()
      store.vaultQuests = [
        vaultQuest({
          title: 'Travelling Quest',
          is_reward_ready: false,
          return_started_at: '2025-01-02T01:00:00Z',
          return_completes_at: '2025-01-02T01:15:00Z',
        }),
      ]

      expect(store.questCategories.returning.map((quest) => quest.id)).toEqual(['1'])
      expect(store.questCategories.active).toHaveLength(0)
      expect(store.questCategories.readyToClaim).toHaveLength(0)
    })

    it('prefers the arrived and completed buckets over returning', () => {
      const store = useQuestStore()
      const returning = {
        is_reward_ready: false,
        return_started_at: '2025-01-02T01:00:00Z',
        return_completes_at: '2025-01-02T01:15:00Z',
      }
      store.vaultQuests = [
        vaultQuest({ ...returning, id: 'arrived', title: 'Arrived Quest', is_reward_ready: true }),
        vaultQuest({ ...returning, id: 'done', title: 'Done Quest', is_completed: true }),
      ]

      expect(store.questCategories.returning).toHaveLength(0)
      expect(store.questCategories.readyToClaim.map((quest) => quest.id)).toEqual(['arrived'])
      expect(store.questCategories.completed.map((quest) => quest.id)).toEqual(['done'])
    })
  })

  describe('fetchAllQuests', () => {
    it('keeps loading through overlapping reads and ignores a late older catalog', async () => {
      const older = deferred<{ data: unknown[] }>()
      const current = vaultQuest()
      vi.mocked(axios.get)
        .mockReturnValueOnce(older.promise)
        .mockResolvedValueOnce({ data: [current] })
      const store = useQuestStore()
      const first = store.fetchAllQuests()
      await store.fetchAllQuests()
      expect(store.isLoading).toBe(true)
      older.resolve({ data: [] })
      await first
      expect(store.quests).toEqual([current])
      expect(store.isLoading).toBe(false)
    })

    it('should fetch all quests successfully', async () => {
      const mockQuests = [vaultQuest()]
      vi.mocked(axios.get).mockResolvedValueOnce({ data: mockQuests })

      const store = useQuestStore()
      await store.fetchAllQuests()
      expect(axios.get).toHaveBeenCalledWith('/api/v1/quests/', { params: { limit: 1000 } })
      expect(store.quests).toEqual(mockQuests)
      expect(store.isLoading).toBe(false)
    })

    it('should handle fetch error', async () => {
      vi.mocked(axios.get).mockRejectedValueOnce(new Error('Network error'))
      const store = useQuestStore()
      await expect(store.fetchAllQuests()).rejects.toThrow('Network error')
      expect(store.isLoading).toBe(false)
    })
  })

  describe('fetchVaultQuests', () => {
    const questPage = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, index) => ({ id: `${prefix}-${index}` }))

    it('should fetch vault quests successfully', async () => {
      vi.mocked(axios.get).mockResolvedValueOnce({ data: [vaultQuest()] })
      const store = useQuestStore()
      await store.fetchVaultQuests('vault-123')
      expect(store.vaultQuests).toMatchObject([{ id: '1', title: 'Quest 1' }])
    })

    it('should handle fetch error', async () => {
      vi.mocked(axios.get).mockRejectedValueOnce(new Error('Vault not found'))
      const store = useQuestStore()
      await expect(store.fetchVaultQuests('vault-123')).rejects.toThrow('Vault not found')
      expect(store.isLoading).toBe(false)
    })

    it('keeps the cached list intact when the API payload is not a list', async () => {
      const store = useQuestStore()
      store.vaultQuests = [{ id: 'cached' } as VaultQuest]
      vi.mocked(axios.get).mockResolvedValueOnce({ data: { detail: 'Unexpected response' } })

      await expect(store.fetchVaultQuests('vault-123', { silent: true })).rejects.toThrow(
        'Expected a list of vault quests'
      )
      expect(axios.get).toHaveBeenCalledWith(
        '/api/v1/quests/vault-123/',
        expect.objectContaining({ _skipErrorNotification: true })
      )
      expect(store.vaultQuests).toEqual([{ id: 'cached' }])
    })

    it('fetches the vault quest list in one request past row 100', async () => {
      vi.mocked(axios.get).mockResolvedValueOnce({
        data: [...questPage('q', 150), { id: 'q-tail' }],
      })

      const store = useQuestStore()
      await store.fetchVaultQuests('vault-123')
      expect(store.vaultQuests).toHaveLength(151)
      expect(axios.get).toHaveBeenCalledTimes(1)
      expect(axios.get).toHaveBeenCalledWith('/api/v1/quests/vault-123/', {
        params: { limit: 1000 },
      })
    })

    it("keeps the newest vault's quests when an older load resolves later", async () => {
      const newest = [{ id: 'b', title: 'Vault B Quest' }]
      const pending = deferred<{ data: unknown }>()
      vi.mocked(axios.get)
        .mockReturnValueOnce(pending.promise as never)
        .mockResolvedValueOnce({ data: newest })
      const store = useQuestStore()

      const first = store.fetchVaultQuests('vault-a')
      await store.fetchVaultQuests('vault-b')
      pending.resolve({ data: [{ id: 'a', title: 'Vault A Quest' }] })
      await first
      expect(store.vaultQuests).toMatchObject(newest)
    })

    it('discards a quest list that resolves after the session changed', async () => {
      const auth = useAuthStore()
      const pending = deferred<{ data: unknown }>()
      vi.mocked(axios.get).mockReturnValueOnce(pending.promise as never)
      const store = useQuestStore()

      const call = store.fetchVaultQuests('vault-123')
      auth.sessionGeneration += 1
      pending.resolve({ data: [vaultQuest()] })
      await call
      expect(store.vaultQuests).toEqual([])
      expect(store.isLoading).toBe(false)
    })
  })

  describe('adoptVault', () => {
    it('keeps quests another page already loaded for the vault', async () => {
      const store = useQuestStore()
      store.adoptVault('vault-a')
      vi.mocked(axios.get).mockResolvedValueOnce({ data: [vaultQuest()] })
      await store.fetchVaultQuests('vault-b')

      store.adoptVault('vault-b')
      expect(store.vaultQuests).toHaveLength(1)
      store.adoptVault('vault-a')
      expect(store.vaultQuests).toEqual([])
    })
  })

  describe('assignQuest', () => {
    it('should assign quest and refresh vault quests', async () => {
      vi.mocked(axios.post).mockResolvedValueOnce({ data: vaultQuest() })
      vi.mocked(axios.get).mockResolvedValueOnce({ data: [vaultQuest()] })

      const store = useQuestStore()
      await store.assignQuest('vault-123', 'quest-1', true)
      expect(axios.post).toHaveBeenCalledWith('/api/v1/quests/vault-123/quest-1/assign', null, {
        params: { is_visible: true },
      })
      expect(store.vaultQuests).toMatchObject([{ id: '1', title: 'Quest 1' }])
    })

    it('should handle assign error', async () => {
      vi.mocked(axios.post).mockRejectedValueOnce(new Error('Already assigned'))
      const store = useQuestStore()
      await expect(store.assignQuest('vault-123', 'quest-1')).rejects.toThrow('Already assigned')
    })
  })

  it.each([true, false])(
    'reconciles the roster once when a party arrives (claimable %s)',
    async (ready) => {
      const store = useQuestStore()
      store.adoptVault('v')
      store.vaultQuests = [vaultQuest({ return_completes_at: '2026-01-01T12:00:00Z' })]
      const settled = vaultQuest({
        started_at: ready ? '2026-01-01T10:00:00Z' : null,
        is_reward_ready: ready,
      })
      vi.mocked(axios.get).mockImplementation(async (url) => ({
        data: url.includes('/quests/') ? [settled] : [],
      }))
      await store.fetchVaultQuests('v')
      await store.fetchVaultQuests('v')
      expect(
        vi.mocked(axios.get).mock.calls.filter(([url]) => url.includes('/dwellers/vault/v/'))
      ).toHaveLength(2)
    }
  )

  describe('claimQuestRewards', () => {
    const ready = (id: string) => vaultQuest({ id, is_reward_ready: true })
    const receipt = (id: string) => ({
      data: {
        quest_id: id,
        quest_title: id,
        is_completed: true,
        granted_rewards: [{ reward_type: 'caps', amount: 30 }],
      },
    })

    it('settles from the receipt and ignores a late pre-claim board even if reconciliation fails', async () => {
      const store = useQuestStore()
      store.vaultQuests = [ready('quest-1')]
      const old = deferred<{ data: unknown[] }>()
      const refresh = deferred<{ data: unknown[] }>()
      vi.mocked(axios.get).mockReturnValueOnce(old.promise).mockReturnValueOnce(refresh.promise)
      const poll = store.fetchVaultQuests('vault-123')
      vi.mocked(axios.post).mockResolvedValueOnce(receipt('quest-1'))
      const claim = store.claimQuestRewards('vault-123', 'quest-1')
      await vi.waitFor(() => expect(axios.get).toHaveBeenCalledTimes(2))
      expect(store.questCategories.readyToClaim).toHaveLength(0)
      expect(await claim).toEqual(receipt('quest-1').data)
      expect(axios.post).toHaveBeenCalledWith('/api/v1/quests/vault-123/quest-1/claim-rewards')
      expect(invalidateVaultProjections).toHaveBeenCalledWith('vault-123')
      old.resolve({ data: [ready('quest-1')] })
      await poll
      refresh.reject(new Error('offline'))
      await vi.waitFor(() =>
        expect(useToast().toasts.value.some((t) => t.variant === 'warning')).toBe(true)
      )
      expect(store.questCategories.completed[0]).toMatchObject({
        id: 'quest-1',
        granted_rewards: receipt('quest-1').data.granted_rewards,
      })
    })

    it('collects in order, preserves failed claims and reconciles once', async () => {
      const store = useQuestStore()
      store.vaultQuests = ['a', 'b', 'c'].map(ready)
      const first = deferred()
      vi.mocked(axios.post)
        .mockReturnValueOnce(first.promise as never)
        .mockRejectedValueOnce(new Error('locked'))
        .mockResolvedValueOnce(receipt('c'))
      vi.mocked(axios.get).mockResolvedValueOnce({
        data: [ready('b'), vaultQuest({ id: 'unlocked' })],
      })
      const collecting = store.collectAllQuestRewards('v')
      expect(axios.post).toHaveBeenCalledOnce()
      first.resolve(receipt('a'))
      expect(await collecting).toBe(true)
      expect(vi.mocked(axios.post).mock.calls.map(([path]) => path)).toEqual(
        ['a', 'b', 'c'].map((id) => `/api/v1/quests/v/${id}/claim-rewards`)
      )
      expect(invalidateVaultProjections).toHaveBeenCalledOnce()
      expect(axios.get).toHaveBeenCalledOnce()
      await vi.waitFor(() => expect(store.vaultQuests.map((q) => q.id)).toEqual(['b', 'unlocked']))
      expect(store.questCategories.readyToClaim.map((q) => q.id)).toEqual(['b'])
    })

    it('returns false when every collected claim fails', async () => {
      vi.mocked(axios.post).mockRejectedValueOnce(new Error('locked'))
      const store = useQuestStore()
      store.vaultQuests = [ready('a')]
      expect(await store.collectAllQuestRewards('v')).toBe(false)
      expect(invalidateVaultProjections).not.toHaveBeenCalled()
    })

    it.each(['session', 'vault'])('stops collecting after a %s switch', async (change) => {
      const store = useQuestStore()
      store.adoptVault('a')
      store.vaultQuests = [ready('1'), ready('2')]
      const first = deferred()
      vi.mocked(axios.post).mockReturnValueOnce(first.promise as never)
      const collecting = store.collectAllQuestRewards('a')
      if (change === 'vault') store.adoptVault('b')
      else useAuthStore().sessionGeneration++
      store.vaultQuests = [ready('1')]
      first.resolve(receipt('1'))
      await collecting
      expect(axios.post).toHaveBeenCalledOnce()
      expect(invalidateVaultProjections).not.toHaveBeenCalled()
      expect(useToast().toasts.value).toHaveLength(0)
      expect(store.questCategories.readyToClaim).toHaveLength(1)
    })

    it('should handle reward claim error', async () => {
      vi.mocked(axios.post).mockRejectedValueOnce(new Error('Quest not found'))
      const store = useQuestStore()
      await expect(store.claimQuestRewards('vault-123', 'quest-1')).rejects.toThrow(
        'Quest not found'
      )
    })
  })

  describe('rushQuest', () => {
    const rushResponse = (overrides: Record<string, unknown> = {}) => ({
      data: {
        quest: vaultQuest({
          started_at: null,
          duration_minutes: null,
          is_reward_ready: true,
          ...overrides,
        }),
        bottles_spent: 2,
        bottles_remaining: 3,
      },
    })

    /** Storage and dweller refreshes ride along; answer each with its own shape. */
    const stubBackgroundReads = () =>
      vi.mocked(axios.get).mockImplementation((async (url: string) => ({
        data: url.includes('/storage/') ? { items: [] } : [],
      })) as never)

    const toasts = () => useToast().toasts.value

    beforeEach(() => {
      useToast().toasts.value = []
    })

    it('replaces the quest with the server copy and points at the claim', async () => {
      const store = useQuestStore()
      store.vaultQuests = [vaultQuest({ title: 'Quest 1' })]
      vi.mocked(axios.post).mockResolvedValueOnce(rushResponse() as never)
      stubBackgroundReads()

      await expect(store.rushQuest('vault-1', '1')).resolves.toBe('claimable')

      // The seeded quest carries no quote: the server prices the rush.
      expect(axios.post).toHaveBeenCalledWith('/api/v1/quests/vault-1/1/rush', {
        expected_price: null,
      })
      expect(store.vaultQuests).toMatchObject([{ id: '1', is_reward_ready: true }])
      expect(store.questCategories.readyToClaim.map((quest) => quest.id)).toEqual(['1'])
      expect(toasts()).toEqual([
        expect.objectContaining({
          variant: 'success',
          message: expect.stringContaining('Claim the rewards'),
        }),
      ])
      // Bottles and dweller vitals both changed server-side.
      expect(invalidateVaultProjections).toHaveBeenCalledWith('vault-1')
      expect(
        vi.mocked(axios.get).mock.calls.some(([url]) => String(url).includes('/dwellers'))
      ).toBe(true)
    })

    it('says plainly that a failed party still spent the bottles', async () => {
      const store = useQuestStore()
      store.vaultQuests = [vaultQuest({ title: 'Quest 1' })]
      store.questPartyMap = { '1': [{ id: 'party-1', quest_id: '1' } as never] }
      vi.mocked(axios.post).mockResolvedValueOnce(
        rushResponse({ is_reward_ready: false, started_at: null, duration_minutes: null }) as never
      )
      stubBackgroundReads()

      await expect(store.rushQuest('vault-1', '1')).resolves.toBe('repelled')

      expect(store.questCategories.available.map((quest) => quest.id)).toEqual(['1'])
      expect(store.questPartyMap).toEqual({})
      const [toast] = toasts()
      expect(toast.variant).toBe('warning')
      expect(toast.message).toContain('failed')
      expect(toast.message).toContain('2 Nuka-Cola spent')
      expect(toasts().some((entry) => entry.variant === 'success')).toBe(false)
    })

    it('refreshes instead of erroring when the quest moved on (409)', async () => {
      const store = useQuestStore()
      store.vaultQuests = [vaultQuest({ title: 'Quest 1' })]
      vi.mocked(axios.post).mockRejectedValueOnce({
        response: {
          status: 409,
          data: { detail: 'Quest party is already home; claim the rewards instead' },
        },
      })
      vi.mocked(axios.get).mockResolvedValueOnce({
        data: [vaultQuest({ is_reward_ready: true })],
      })

      await expect(store.rushQuest('vault-1', '1')).resolves.toBeNull()

      expect(axios.get).toHaveBeenCalledWith('/api/v1/quests/vault-1/', {
        _skipErrorNotification: true,
        params: { limit: 1000 },
      })
      expect(store.vaultQuests).toMatchObject([{ id: '1', is_reward_ready: true }])
      expect(toasts()).toEqual([expect.objectContaining({ variant: 'info' })])
      expect(toasts().some((entry) => entry.variant === 'error')).toBe(false)
    })

    it('reports a refused rush with the backend detail', async () => {
      const store = useQuestStore()
      vi.mocked(axios.post).mockRejectedValueOnce({
        response: { status: 400, data: { detail: 'Not enough Nuka-Cola: 2' } },
      })

      await expect(store.rushQuest('vault-1', '1')).rejects.toBeDefined()
      expect(toasts()).toEqual([
        expect.objectContaining({ variant: 'error', message: 'Not enough Nuka-Cola: 2' }),
      ])
    })

    it('sends the quote the player confirmed as the rush guard', async () => {
      const store = useQuestStore()
      store.vaultQuests = [vaultQuest({ title: 'Quest 1', rush_price_bottles: 4 })]
      vi.mocked(axios.post).mockResolvedValueOnce(rushResponse({ rush_price_bottles: 4 }) as never)
      stubBackgroundReads()

      await expect(store.rushQuest('vault-1', '1')).resolves.toBe('claimable')

      expect(axios.post).toHaveBeenCalledWith('/api/v1/quests/vault-1/1/rush', {
        expected_price: 4,
      })
    })

    it('names the new price when the server reports a repriced rush (409 price_changed)', async () => {
      const store = useQuestStore()
      store.vaultQuests = [vaultQuest({ title: 'Quest 1', rush_price_bottles: 2 })]
      vi.mocked(axios.post).mockRejectedValueOnce({
        response: {
          status: 409,
          data: { detail: { code: 'price_changed', expected: 2, actual: 5 } },
        },
      })
      vi.mocked(axios.get).mockResolvedValueOnce({
        data: [vaultQuest({ title: 'Quest 1', rush_price_bottles: 5 })],
      })

      await expect(store.rushQuest('vault-1', '1')).resolves.toBeNull()

      expect(axios.post).toHaveBeenCalledWith('/api/v1/quests/vault-1/1/rush', {
        expected_price: 2,
      })
      // The requote refreshes the list so the dialog can show the server's number.
      expect(axios.get).toHaveBeenCalledWith('/api/v1/quests/vault-1/', {
        _skipErrorNotification: true,
        params: { limit: 1000 },
      })
      expect(store.vaultQuests[0]?.rush_price_bottles).toBe(5)
      expect(toasts()).toEqual([
        expect.objectContaining({
          variant: 'info',
          message: 'Rush price changed to 5 bottles — check it and confirm again',
        }),
      ])
      expect(toasts().some((entry) => entry.variant === 'error')).toBe(false)
    })

    it('publishes nothing when the rush settles after the vault changed', async () => {
      const store = useQuestStore()
      store.vaultQuests = [vaultQuest({ title: 'Quest 1' })]
      const pending = deferred()
      vi.mocked(axios.post).mockReturnValueOnce(pending.promise as never)
      const dwellers = vi
        .spyOn(useDwellerStore().filter, 'fetchDwellersByVault')
        .mockResolvedValue()
      stubBackgroundReads()

      const rush = store.rushQuest('vault-1', '1')
      // The player switched vault while the rush was still in flight.
      useVaultStore().activeVaultId = 'vault-2'
      store.vaultQuests = [vaultQuest({ id: '2', title: 'Vault 2 Quest' })]
      pending.resolve(rushResponse() as never)

      await expect(rush).resolves.toBeNull()

      expect(store.vaultQuests).toMatchObject([{ id: '2', title: 'Vault 2 Quest' }])
      expect(toasts()).toEqual([])
      // No reward toast, no bottle refresh, no dweller re-read for the old vault.
      expect(dwellers).not.toHaveBeenCalled()
    })

    it('keeps a settled rush when a list read that predates it resolves later', async () => {
      const store = useQuestStore()
      store.vaultQuests = [
        vaultQuest({
          title: 'Quest 1',
          started_at: '2025-01-02T00:00:00Z',
          is_reward_ready: false,
        }),
      ]
      const staleRead = deferred<{ data: unknown }>()
      vi.mocked(axios.get).mockReturnValueOnce(staleRead.promise as never)
      stubBackgroundReads()
      const list = store.fetchVaultQuests('vault-1')

      vi.mocked(axios.post).mockResolvedValueOnce(rushResponse() as never)
      await expect(store.rushQuest('vault-1', '1')).resolves.toBe('claimable')
      expect(store.questCategories.readyToClaim.map((quest) => quest.id)).toEqual(['1'])

      // The pre-rush snapshot lands after the settlement and must be discarded.
      staleRead.resolve({
        data: [
          vaultQuest({
            title: 'Quest 1',
            started_at: '2025-01-02T00:00:00Z',
            is_reward_ready: false,
          }),
        ],
      })
      await list

      expect(store.vaultQuests).toMatchObject([
        { id: '1', is_reward_ready: true, started_at: null },
      ])
      expect(store.questCategories.readyToClaim.map((quest) => quest.id)).toEqual(['1'])
    })
  })

  describe('Loading State', () => {
    it('should set loading state during fetch', async () => {
      const request = deferred<{ data: unknown }>()
      vi.mocked(axios.get).mockReturnValueOnce(request.promise as never)

      const store = useQuestStore()
      const fetchPromise = store.fetchAllQuests()
      expect(store.isLoading).toBe(true)
      request.resolve({ data: [] })
      await fetchPromise
      expect(store.isLoading).toBe(false)
    })
  })

  describe('fetchPartiesForActiveQuests', () => {
    it('replaces stale rosters and retains empty active parties', async () => {
      const store = useQuestStore()
      store.vaultQuests = [vaultQuest({ id: 'active-quest', title: 'Active Quest' })]
      store.questPartyMap = {
        'completed-quest': [
          {
            id: 'party-1',
            quest_id: 'completed-quest',
            vault_id: 'vault-123',
            dweller_id: 'dweller-1',
            slot_number: 1,
            status: 'completed',
            created_at: '2025-01-01',
            updated_at: '2025-01-01',
          },
        ],
      }
      vi.mocked(axios.get).mockResolvedValueOnce({ data: [] })

      await store.fetchPartiesForActiveQuests('vault-123')
      expect(store.questPartyMap).toEqual({ 'active-quest': [] })
    })

    it("keeps the newest vault's party map when an older load resolves later", async () => {
      const store = useQuestStore()
      store.vaultQuests = [vaultQuest({ id: 'active-quest', title: 'Active Quest' })]
      const pending = deferred<{ data: unknown }>()
      vi.mocked(axios.get)
        .mockReturnValueOnce(pending.promise as never)
        .mockResolvedValueOnce({ data: [{ id: 'party-b', quest_id: 'active-quest' }] })

      const stale = store.fetchPartiesForActiveQuests('vault-a')
      await store.fetchPartiesForActiveQuests('vault-b')
      pending.resolve({ data: [{ id: 'party-a', quest_id: 'active-quest' }] })
      await stale
      expect(store.questPartyMap['active-quest']?.[0]?.id).toBe('party-b')
      expect(axios.get).toHaveBeenCalledTimes(2)
    })
  })
})

describe('groupQuestsByType', () => {
  const quest = (id: string, quest_type: string) => ({ id, quest_type }) as unknown as VaultQuest

  it('orders rotating groups first and groups main and side together', () => {
    const groups = groupQuestsByType([
      quest('side-1', 'side'),
      quest('daily-1', 'daily'),
      quest('event-1', 'event'),
      quest('weekly-1', 'repeatable'),
      quest('main-1', 'main'),
    ])

    expect(groups.map((group) => group.type)).toEqual(['daily', 'repeatable', 'event', 'other'])
    expect(groups.map((group) => group.label)).toEqual([
      'Daily quests',
      'Weekly quests',
      'Event quests',
      'Other quests',
    ])
    expect(groups[3].quests.map((entry) => entry.id)).toEqual(['side-1', 'main-1'])
  })

  it('puts playable dungeons first, out of the ordinary side quests', () => {
    const dungeon = { ...quest('dungeon-1', 'side'), can_pack_supplies: true }
    const groups = groupQuestsByType([quest('daily-1', 'daily'), quest('side-1', 'side'), dungeon])

    expect(groups.map((group) => group.label)).toEqual(['Dungeons', 'Daily quests', 'Other quests'])
    expect(groups[0].quests.map((entry) => entry.id)).toEqual(['dungeon-1'])
  })

  it('labels repeatable as Weekly and omits empty groups', () => {
    const groups = groupQuestsByType([quest('weekly-1', 'repeatable')])
    expect(groups).toHaveLength(1)
    expect(groups[0].label).toBe('Weekly quests')
    expect(groups[0].quests.map((entry) => entry.id)).toEqual(['weekly-1'])
  })

  it('buckets unknown types into the other group', () => {
    const groups = groupQuestsByType([quest('odd-1', 'unknown-kind')])
    expect(groups).toHaveLength(1)
    expect(groups[0].type).toBe('other')
    expect(groups[0].quests.map((entry) => entry.id)).toEqual(['odd-1'])
  })
})
