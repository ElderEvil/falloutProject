import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { createPinia, disposePinia, getActivePinia, setActivePinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import * as questApi from '@/modules/progression/api/quest'
import QuestsView from '@/modules/progression/views/QuestsView.vue'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useQuestStore } from '@/modules/progression/stores/quest'
import { useRoomStore } from '@/modules/rooms/stores/room'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'

// Regression for the vault-switch race: a load paused on the catalog fetch must not
// resume after a newer vault finished and overwrite its list. Kept separate from
// QuestsView.test.ts because that suite pins vue-router to a fixed vault id.

enableAutoUnmount(afterEach)
afterEach(() => {
  const pinia = getActivePinia()
  if (pinia) disposePinia(pinia)
})

const stubs = {
  SidePanel: true,
  PageContentRail: true,
  PageHeader: true,
  PageHeaderMetric: true,
  QuestCard: true,
  PartySelectionModal: true,
  QuestRewardsModal: true,
  Icon: true,
  Tabs: true,
  TabsList: true,
  TabsTrigger: true,
  Badge: true,
}

const questFixture = (id: string) => ({
  id,
  title: `Quest ${id}`,
  short_description: 'Fixture quest',
  long_description: 'Load-orchestration fixture',
  requirements: 'No prerequisites',
  rewards: '10 caps',
  quest_type: 'side',
  is_visible: true,
  is_completed: false,
})

describe('QuestsView vault-switch orchestration', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    vi.spyOn(useVaultStore(), 'ensureVaultLoaded').mockResolvedValue()
  })

  it('does not let a stale vault load overwrite the newer vault after the catalog fetch', async () => {
    const authStore = useAuthStore()
    authStore.token = 'test-token'
    const questStore = useQuestStore()
    const roomStore = useRoomStore()
    const { filter: dwellerStore } = useDwellerStore()

    vi.spyOn(roomStore, 'fetchRooms').mockResolvedValue('loaded')
    vi.spyOn(dwellerStore, 'fetchDwellersByVault').mockResolvedValue()
    vi.spyOn(questStore, 'fetchPartiesForActiveQuests').mockResolvedValue()

    // Vault A's catalog fetch is held back so vault B can finish loading first.
    let releaseACatalog!: () => void
    const catalogGate = new Promise<void>((resolve) => {
      releaseACatalog = resolve
    })
    let catalogCalls = 0
    const fetchAllQuests = vi.spyOn(questStore, 'fetchAllQuests').mockImplementation(async () => {
      catalogCalls += 1
      if (catalogCalls === 1) await catalogGate // Vault A waits; vault B does not.
    })
    const fetchVaultQuests = vi
      .spyOn(questApi, 'listVaultQuests')
      .mockImplementation(async (vaultId) => {
        if (vaultId === 'vault-a') await catalogGate
        return [questFixture(vaultId === 'vault-a' ? 'quest-a' : 'quest-b') as never]
      })

    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: { template: '<div />' } },
        { path: '/vault/:id/quests', component: QuestsView },
      ],
    })
    await router.push('/vault/vault-a/quests')
    await router.isReady()
    mount(QuestsView, { global: { plugins: [router], stubs } })
    await flushPromises()
    expect(fetchVaultQuests).toHaveBeenCalledWith('vault-a', { silent: false })

    await router.push('/vault/vault-b/quests')
    await flushPromises()
    expect(questStore.vaultQuests.map((quest) => quest.id)).toEqual(['quest-b'])

    releaseACatalog()
    await flushPromises()

    // Both of A's parallel reads finished late. B must still own the board.
    expect(questStore.vaultQuests.map((quest) => quest.id)).toEqual(['quest-b'])
    expect(fetchAllQuests).toHaveBeenCalledTimes(2)
    expect(fetchVaultQuests).toHaveBeenCalledTimes(2)
    expect(fetchVaultQuests).toHaveBeenCalledWith('vault-b', { silent: false })
  })

  /** Two routed vaults whose quest request is answered per test. */
  async function openBoard(fetchVaultQuests: (vaultId: string) => Promise<void>) {
    useAuthStore().token = 'test-token'
    const questStore = useQuestStore()
    vi.spyOn(useRoomStore(), 'fetchRooms').mockResolvedValue('loaded')
    vi.spyOn(useDwellerStore().filter, 'fetchDwellersByVault').mockResolvedValue()
    vi.spyOn(questStore, 'fetchPartiesForActiveQuests').mockResolvedValue()
    vi.spyOn(questStore, 'fetchAllQuests').mockResolvedValue()
    const request = vi.spyOn(questStore, 'fetchVaultQuests').mockImplementation(fetchVaultQuests)
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/vault/:id/quests', component: QuestsView }],
    })
    await router.push('/vault/vault-a/quests')
    const wrapper = mount(QuestsView, {
      global: {
        plugins: [router],
        stubs: { ...stubs, PageContentRail: false, Tabs: { template: '<div><slot /></div>' } },
      },
    })
    return { wrapper, router, request }
  }

  it('reports a failed load with a retry instead of an empty board', async () => {
    let online = false
    const { wrapper, request } = await openBoard(async () => {
      if (!online) throw new Error('offline')
      useQuestStore().vaultQuests = [
        { ...questFixture('running'), started_at: '2026-01-01T00:00:00Z' } as never,
      ]
    })
    await flushPromises()

    expect(wrapper.text()).toContain('Quests could not be loaded')
    expect(wrapper.text()).not.toContain('No active quests')

    online = true
    await wrapper.get('[role="alert"] button').trigger('click')
    await flushPromises()

    expect(request).toHaveBeenCalledTimes(2)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    // The failed attempt must not have moved the player off the Active tab.
    expect(wrapper.findAll('quest-card-stub')).toHaveLength(1)
    expect(wrapper.text()).not.toContain('No unlocked quests')
  })

  it('shows a loader while the first load runs', async () => {
    let finish!: () => void
    const { wrapper } = await openBoard(() => new Promise<void>((resolve) => (finish = resolve)))
    await flushPromises()

    expect(wrapper.get('[role="status"]').text()).toContain('Loading quests')
    expect(wrapper.text()).not.toContain('No active quests')

    finish()
    await flushPromises()
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
  })

  it('ignores a failure that arrives after switching to another vault', async () => {
    let failA!: (error: Error) => void
    const { wrapper, router } = await openBoard((id) =>
      id === 'vault-a' ? new Promise<void>((_, reject) => (failA = reject)) : Promise.resolve()
    )
    await flushPromises()
    await router.push('/vault/vault-b/quests')
    await flushPromises()
    failA(new Error('offline'))
    await flushPromises()

    expect(wrapper.text()).not.toContain('Quests could not be loaded')
  })

  it('drops the previous vault quests and its office lock when the next vault fails to load', async () => {
    const { wrapper, router } = await openBoard(async (id) => {
      if (id === 'vault-b') throw new Error('offline')
      useQuestStore().vaultQuests = [
        { ...questFixture('quest-a'), is_locked: true, lock_reason: "Requires Overseer's Office" },
      ] as never
    })
    await flushPromises()
    await router.push('/vault/vault-b/quests')
    await flushPromises()

    expect(useQuestStore().vaultQuests).toEqual([])
    expect(wrapper.get('[role="alert"]').text()).toContain('Quests could not be loaded')
  })

  const running = (id: string) =>
    ({
      ...questFixture(id),
      started_at: '2026-01-01T00:00:00Z',
      duration_minutes: 60,
    }) as never

  it('keeps the Active tab when both vaults have quests in flight', async () => {
    const { wrapper, router } = await openBoard(async (id) => {
      await Promise.resolve()
      useQuestStore().vaultQuests = [running(id)]
    })
    await flushPromises()
    expect(wrapper.find('.filter-row').exists()).toBe(false)

    await router.push('/vault/vault-b/quests')
    await flushPromises()
    expect(useQuestStore().vaultQuests.map((quest) => quest.id)).toEqual(['vault-b'])
    expect(wrapper.find('.filter-row').exists()).toBe(false)
    expect(wrapper.findAll('quest-card-stub')).toHaveLength(1)
  })

  it('keeps the retry when a refresh of the previous vault settles late', async () => {
    vi.useFakeTimers()
    try {
      let finishPoll!: () => void
      let requestsForA = 0
      const { wrapper, router } = await openBoard((id) => {
        if (id === 'vault-b') return Promise.reject(new Error('offline'))
        requestsForA += 1
        if (requestsForA > 1) return new Promise<void>((resolve) => (finishPoll = resolve))
        useQuestStore().vaultQuests = [running('quest-a')]
        return Promise.resolve()
      })
      await flushPromises()
      await vi.advanceTimersByTimeAsync(31_000)
      expect(requestsForA).toBe(2)

      await router.push('/vault/vault-b/quests')
      await flushPromises()
      expect(wrapper.find('[role="alert"]').exists()).toBe(true)
      finishPoll()
      await flushPromises()
      expect(wrapper.find('[role="alert"]').exists()).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('clears the error once a background refresh succeeds', async () => {
    vi.useFakeTimers()
    try {
      let online = false
      const { wrapper } = await openBoard(async () => {
        if (!online) throw new Error('offline')
      })
      useQuestStore().vaultQuests = [
        { ...questFixture('running'), started_at: '2026-01-01T00:00:00Z', duration_minutes: 60 },
      ] as never
      await flushPromises()
      expect(wrapper.find('[role="alert"]').exists()).toBe(true)

      online = true
      await vi.advanceTimersByTimeAsync(31_000)
      await flushPromises()
      expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})
