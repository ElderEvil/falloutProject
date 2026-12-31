import { describe, it, expect, beforeEach, vi } from 'vite-plus/test'
import { createIconifyMock, createToastMock } from '../../helpers/mocks'
import { createExploration } from '../../helpers/explorationFixtures'
import { mount, flushPromises } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { nextTick } from 'vue'
import WastelandPanel from '@/modules/exploration/components/WastelandPanel.vue'
import { usePolling } from '@/core/composables/usePolling'
import {
  ACTIVE_EXPLORATIONS_REFRESH_MS,
  useExplorationStore,
} from '@/modules/exploration/stores/exploration'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { useAuthStore } from '@/modules/auth/stores/auth'

// Mock Iconify
vi.mock('@iconify/vue/offline', () => createIconifyMock())

// Mock useToast
const mockToast = createToastMock()
vi.mock('@/core/composables/useToast', () => ({
  useToast: () => mockToast,
}))

// Mock usePolling to be a no-op (don't fire callbacks during tests)
vi.mock('@/core/composables/usePolling', () => ({
  usePolling: vi.fn(() => ({
    run: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    isActive: { value: false },
    isRefreshing: { value: false },
  })),
}))

describe('WastelandPanel', () => {
  let router: ReturnType<typeof createRouter>
  let explorationStore: ReturnType<typeof useExplorationStore>
  let dwellerStore: ReturnType<typeof useDwellerStore>['filter']

  /** Mount the panel with the router and the usual child stubs. */
  function mountPanel(stubs: Record<string, unknown> = {}) {
    return mount(WastelandPanel, {
      global: {
        plugins: [router],
        stubs: {
          ActiveExplorationList: { template: '<div />' },
          ExplorationRewardsModal: { template: '<div class="rewards-mock" />' },
          ...stubs,
        },
      },
    })
  }

  async function drop(wrapper: ReturnType<typeof mountPanel>, payload = {}) {
    await wrapper.findComponent({ name: 'WastelandDropzone' }).vm.$emit('drop-dweller', {
      dwellerId: 'dweller-1',
      firstName: 'Test',
      lastName: 'Dweller',
      ...payload,
    })
  }

  beforeEach(async () => {
    setActivePinia(createPinia())

    explorationStore = useExplorationStore()
    const dwellerStoreSlices = useDwellerStore()
    dwellerStore = dwellerStoreSlices.filter
    const vaultStore = useVaultStore()
    const authStore = useAuthStore()

    // Set up auth
    authStore.token = 'mock-token'
    authStore.user = { is_superuser: false } as never

    // Set up vault data for medical supplies
    vaultStore.loadedVaults['test-vault-id'] = {
      id: 'test-vault-id',
      stimpack: 10,
      radaway: 10,
    } as never

    vi.mocked(usePolling).mockClear()

    // Mock store methods
    vi.spyOn(explorationStore, 'refreshActiveExplorations').mockResolvedValue([])
    vi.spyOn(explorationStore, 'sendDwellerToWasteland').mockResolvedValue({} as never)
    vi.spyOn(explorationStore, 'recallDweller').mockResolvedValue({})
    vi.spyOn(explorationStore, 'completeExploration').mockResolvedValue({})
    vi.spyOn(dwellerStore, 'fetchDwellerDetails').mockResolvedValue(null)
    vi.spyOn(dwellerStore, 'fetchDwellersByVault').mockResolvedValue(undefined)
    vi.spyOn(vaultStore, 'ensureVaultLoaded').mockResolvedValue(undefined)
    vi.spyOn(vaultStore, 'refreshVault').mockResolvedValue(undefined)

    // Clear state
    explorationStore.activeExplorations = {}
    dwellerStore.dwellers = []
    dwellerStore.detailedDwellers = {}

    router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/vault/:id', component: { template: '<div />' } }],
    })

    await router.push('/vault/test-vault-id')
    await router.isReady()
  })

  describe('rendering', () => {
    it('renders "The Wasteland" dropzone title', async () => {
      const wrapper = mountPanel()

      await flushPromises()

      expect(wrapper.text()).toContain('The Wasteland')
      expect(wrapper.text()).toContain('Drag dwellers here to send them exploring')
    })

    it('refreshes the active list through the store at the shared cadence', async () => {
      const wrapper = mountPanel()

      await flushPromises()

      expect(explorationStore.refreshActiveExplorations).toHaveBeenCalledWith('test-vault-id')
      expect(usePolling).toHaveBeenLastCalledWith(expect.any(Function), {
        interval: ACTIVE_EXPLORATIONS_REFRESH_MS,
        immediate: false,
      })
      wrapper.unmount()
    })

    it('links to a paused encounter and offers only completion after expiry', async () => {
      const run = createExploration({ paused_at: '2026-01-01T01:00:00Z' })
      explorationStore.activeExplorations = { [run.id]: run }
      const wrapper = mountPanel({ ActiveExplorationList: false })
      await flushPromises()
      const card = wrapper.get('.explorer-card')
      expect(card.text()).not.toContain('Recall')
      expect(card.get('a').attributes('href')).toBe(
        '/vault/test-vault-id/exploration/exploration-1'
      )
      explorationStore.activeExplorations[run.id] = createExploration({
        start_time: new Date(Date.now() - 9 * 3600000).toISOString(),
      })
      await nextTick()
      expect(card.text()).toContain('Complete')
      expect(card.text()).not.toContain('Recall')
      wrapper.unmount()
    })

    it('shows the empty-explorer state when no explorations', async () => {
      // Let the real list render instead of stubbing it.
      const wrapper = mountPanel({ ActiveExplorationList: false })

      await flushPromises()

      expect(wrapper.text()).toContain('No active explorers')
    })
  })

  describe('drop flow', () => {
    it('marks a non-human explorer ineligible for RadAway', async () => {
      dwellerStore.dwellers = [
        {
          id: 'dweller-1',
          first_name: 'Test',
          age_group: 'adult',
          visual_attributes: { race: 'super_mutant' },
        },
      ] as never
      const wrapper = mountPanel()

      await drop(wrapper, { firstName: 'Test' })
      await flushPromises()

      expect(
        wrapper.findComponent({ name: 'ExplorationDurationModal' }).props('allowRadaway')
      ).toBe(false)
    })

    it('knows dwellers beyond the first page of a big vault', async () => {
      dwellerStore.allDwellers = [
        {
          id: 'dweller-1',
          first_name: 'Test',
          age_group: 'adult',
          visual_attributes: { race: 'super_mutant' },
        },
      ] as never
      dwellerStore.allDwellersLoadedVaultId = 'test-vault-id'
      const wrapper = mountPanel()

      await drop(wrapper, { firstName: 'Test' })
      await flushPromises()

      expect(
        wrapper.findComponent({ name: 'ExplorationDurationModal' }).props('allowRadaway')
      ).toBe(false)
    })

    it('opens the duration modal on drop-dweller', async () => {
      const wrapper = mountPanel()
      await flushPromises()

      await drop(wrapper, { currentRoomId: undefined })
      await flushPromises()

      // Duration modal should now be visible
      const durationModal = wrapper.findComponent({ name: 'ExplorationDurationModal' })
      expect(durationModal.props('show')).toBe(true)
      expect(durationModal.props('dwellerName')).toBe('Test')
    })

    it('refreshes the vault supplies after sending a dweller', async () => {
      const wrapper = mountPanel()
      await drop(wrapper)
      await wrapper.findComponent({ name: 'ExplorationDurationModal' }).vm.$emit('confirm', {
        duration: 4,
        stimpaks: 1,
        radaways: 1,
      })
      await flushPromises()

      // The store owns the dweller projections now; the panel only refreshes the vault
      // supplies the dispatch spent.
      expect(useVaultStore().refreshVault).toHaveBeenCalledWith('test-vault-id')
    })

    it('cancels a pending dispatch when the vault changes', async () => {
      const wrapper = mountPanel()
      await drop(wrapper)
      await router.push('/vault/next-vault-id')
      await flushPromises()

      expect(wrapper.findComponent({ name: 'ExplorationDurationModal' }).props('show')).toBe(false)
    })
  })

  describe('error handling', () => {
    it('shows toast error on drop-error', async () => {
      const wrapper = mountPanel()
      await flushPromises()

      await wrapper
        .findComponent({ name: 'WastelandDropzone' })
        .vm.$emit('drop-error', 'Failed to send dweller to wasteland')

      expect(mockToast.error).toHaveBeenCalledWith('Failed to send dweller to wasteland')
    })
  })

  it('names an explorer who is missing from the short roster', async () => {
    explorationStore.activeExplorations = {
      'exploration-9': {
        id: 'exploration-9',
        dweller_id: 'dweller-9',
        status: 'active',
        duration: 4,
        start_time: new Date().toISOString(),
        total_distance: 3,
        loot_collected: [],
        total_caps_found: 0,
        enemies_encountered: 0,
      } as never,
    }
    // The overview's roster never contains explorers (they are away), so only the
    // detailed map can supply the name and portrait.
    dwellerStore.dwellers = []
    dwellerStore.detailedDwellers = {
      'dweller-9': {
        id: 'dweller-9',
        first_name: 'Nora',
        last_name: 'Quinn',
        image_url: '/static/dweller_images/nora.png',
        thumbnail_url: '/static/dweller_thumbnails/nora.png',
        health: 80,
        max_health: 100,
        radiation: 0,
      } as never,
    }

    const wrapper = mountPanel({ ActiveExplorationList: false })
    await flushPromises()

    const card = wrapper.find('.explorer-card')
    expect(card.text()).toContain('Nora Quinn')
    const portrait = card.find('img')
    expect(portrait.attributes('alt')).toBe('Nora Quinn')
    expect(portrait.attributes('src')).toContain('/static/dweller_images/nora.png')
  })

  it('falls back to a plain Dweller label when neither record is loaded', async () => {
    explorationStore.activeExplorations = {
      'exploration-9': {
        id: 'exploration-9',
        dweller_id: 'missing',
        status: 'active',
        duration: 4,
        start_time: new Date().toISOString(),
        total_distance: 0,
        loot_collected: [],
        total_caps_found: 0,
        enemies_encountered: 0,
      } as never,
    }
    dwellerStore.dwellers = []
    dwellerStore.detailedDwellers = {}

    const wrapper = mountPanel({ ActiveExplorationList: false })
    await flushPromises()

    expect(wrapper.find('.explorer-card').text()).toContain('Dweller')
  })

  it('does not reopen a manually acknowledged completion report from its SSE event', async () => {
    const rewards = { caps: 100, items: [], experience: 25, distance: 8 }
    explorationStore.activeExplorations = {
      'exploration-1': { id: 'exploration-1', dweller_id: 'dweller-1' } as never,
    }
    dwellerStore.dwellers = [{ id: 'dweller-1', first_name: 'Test', last_name: 'Dweller' }] as never
    vi.spyOn(explorationStore, 'completeExploration').mockResolvedValue({
      rewards_summary: rewards,
    })
    const wrapper = mountPanel({
      ActiveExplorationList: {
        emits: ['complete'],
        template:
          '<button class="complete-exploration" @click="$emit(\'complete\', \'exploration-1\')" />',
      },
      ExplorationRewardsModal: {
        props: ['show', 'rewards', 'dwellerName'],
        emits: ['close'],
        template: '<button class="rewards-mock" :data-show="show" @click="$emit(\'close\')" />',
      },
    })
    await flushPromises()
    await wrapper.find('.complete-exploration').trigger('click')
    await flushPromises()
    const rewardsModal = wrapper.find('.rewards-mock')
    expect(rewardsModal.attributes('data-show')).toBe('true')
    await rewardsModal.trigger('click')
    await nextTick()
    expect(rewardsModal.attributes('data-show')).toBe('false')
    explorationStore.pendingSseRewards = { rewards, dwellerId: 'dweller-1' }
    await nextTick()

    expect(rewardsModal.attributes('data-show')).toBe('false')
  })
})
