import { describe, it, expect, beforeEach, vi } from 'vite-plus/test'
import { createIconifyMock, createToastMock } from '../helpers/mocks'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import ExplorationDetailView from '@/modules/exploration/views/ExplorationDetailView.vue'
import HealthRadiationBar from '@/core/components/common/HealthRadiationBar.vue'
import { useExplorationStore } from '@/modules/exploration/stores/exploration'
import {
  addPendingReport,
  usePendingReports,
  removePendingReport,
  isReportAcknowledged,
} from '@/modules/exploration/composables/usePendingReports'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { useExpeditionSiteStore } from '@/modules/exploration/stores/expeditionSite'
import ExpeditionSiteModal from '@/modules/exploration/components/ExpeditionSiteModal.vue'
import WastelandScene from '@/modules/exploration/components/WastelandScene.vue'
import type { AvailableSiteView, SiteRoomView } from '@/modules/exploration/api/expeditionSite'

// Mock Iconify
vi.mock('@iconify/vue/offline', () => createIconifyMock())

// Mock ExplorationRewardsModal
vi.mock('@/modules/exploration/components/ExplorationRewardsModal.vue', () => ({
  default: {
    name: 'ExplorationRewardsModal',
    template: '<div class="rewards-modal-mock" v-if="show"></div>',
    props: ['show', 'rewards', 'dwellerName'],
    emits: ['close'],
  },
}))

// Mock useToast
const mockToast = createToastMock()
vi.mock('@/core/composables/useToast', () => ({
  useToast: () => mockToast,
}))

// Mock usePolling - call immediate fn once, no interval
vi.mock('@/core/composables/usePolling', () => ({
  usePolling: () => ({
    run: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    isActive: { value: false },
    isRefreshing: { value: false },
  }),
}))

const soundMock = vi.hoisted(() => ({
  playMusic: vi.fn(),
  playSound: vi.fn(),
  stopMusic: vi.fn(),
  playAmbience: vi.fn(),
  stopAmbience: vi.fn(),
}))

vi.mock('@/core/composables/useSound', () => ({
  useSound: () => soundMock,
}))

/** A fresh journey per call: tests mutate `events`, so a shared literal would leak between them. */
const makeExploration = (overrides: Record<string, unknown> = {}) => ({
  id: 'expl-1',
  vault_id: 'test-vault',
  dweller_id: 'dweller-1',
  status: 'active',
  duration: 4,
  start_time: new Date(Date.now() - 2 * 3600 * 1000).toISOString(),
  end_time: null,
  events: [
    {
      type: 'combat',
      description: 'A raider attacked.',
      timestamp: '2026-01-01T00:00:00Z',
      time_elapsed_hours: 1.25,
    },
    {
      type: 'loot',
      description: 'Found a medkit.',
      timestamp: '2026-01-01T00:00:00Z',
      time_elapsed_hours: 2.0,
    },
  ],
  loot_collected: [],
  total_distance: 15,
  total_caps_found: 42,
  enemies_encountered: 3,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  dweller_strength: 5,
  dweller_perception: 4,
  dweller_endurance: 3,
  dweller_charisma: 2,
  dweller_intelligence: 6,
  dweller_agility: 4,
  dweller_luck: 3,
  stimpaks: 2,
  radaways: 1,
  ...overrides,
})

const mockDweller = {
  id: 'dweller-1',
  first_name: 'Amata',
  last_name: 'Almodovar',
  level: 5,
  health: 42,
  max_health: 50,
  radiation: 0,
  happiness: 75,
  image_url: 'example.com/amata.png',
  thumbnail_url: null,
  room_id: null,
  status: 'exploring',
  age_group: 'adult',
  gender: 'female',
  birth_date: null,
  strength: 5,
  perception: 4,
  endurance: 3,
  charisma: 2,
  intelligence: 6,
  agility: 4,
  luck: 3,
  partner_id: null,
  parent_1_id: null,
  parent_2_id: null,
}

const availableSite = {
  id: 'site-1',
  name: 'Test Site',
  flavor: 'A test site.',
  min_dweller_level: 1,
  room_total: 3,
}

const siteFoundEvent = () => ({
  type: 'site',
  event: 'site_found',
  site_id: 'red_rocket',
  description: 'Site found',
  timestamp: '2026-10-26T10:00:00',
  time_elapsed_hours: 1,
})

describe('ExplorationDetailView', () => {
  let router: ReturnType<typeof createRouter>
  let explorationStore: ReturnType<typeof useExplorationStore>
  let dwellerStore: ReturnType<typeof useDwellerStore>['filter']
  let authStore: ReturnType<typeof useAuthStore>
  let vaultStore: ReturnType<typeof useVaultStore>
  let siteStore: ReturnType<typeof useExpeditionSiteStore>
  let wrapper: VueWrapper
  let exploration: ReturnType<typeof makeExploration>

  const mountView = async () => {
    wrapper = mount(ExplorationDetailView, { global: { plugins: [router] } })
    await flushPromises()
    return wrapper
  }

  // Required, not optional: `siteButton().disabled` passes when the CTA never rendered.
  const siteButton = () => {
    const button = wrapper
      .findAll('button')
      .find((candidate) => candidate.text().includes('Expedition site'))
    if (!button) throw new Error('Expedition site CTA was not rendered')
    return button
  }
  const siteModal = () => wrapper.getComponent(ExpeditionSiteModal)

  beforeEach(async () => {
    setActivePinia(createPinia())
    explorationStore = useExplorationStore()
    dwellerStore = useDwellerStore().filter
    authStore = useAuthStore()
    vaultStore = useVaultStore()
    siteStore = useExpeditionSiteStore()
    exploration = makeExploration()

    vi.spyOn(explorationStore, 'fetchExplorationsByVault').mockImplementation(async () => [
      makeExploration(),
    ])
    vi.spyOn(explorationStore, 'fetchExplorationDetails').mockImplementation(
      async () => exploration
    )
    vi.spyOn(dwellerStore, 'fetchDwellerDetails').mockResolvedValue(mockDweller)
    vi.spyOn(dwellerStore, 'fetchDwellersByVault').mockResolvedValue([])
    vi.spyOn(vaultStore, 'refreshVault').mockResolvedValue({} as never)
    // The view opens a live SSE stream on mount; keep that off the network.
    vi.spyOn(explorationStore, 'startSseSubscription').mockImplementation(() => {})
    vi.spyOn(explorationStore, 'stopSseSubscription').mockImplementation(() => {})
    // Both actions are stubbed so the store's scope-reset never clears this
    // snapshot; a non-empty default keeps the CTA enabled unless a test empties it.
    siteStore.availableSites = [availableSite]
    vi.spyOn(siteStore, 'fetchCurrentRoom').mockResolvedValue(null)
    vi.spyOn(siteStore, 'fetchAvailableSites').mockResolvedValue([availableSite])

    authStore.token = 'mock-token'
    explorationStore.activeExplorations['expl-1'] = exploration as never
    dwellerStore.dwellers = [mockDweller]
    dwellerStore.detailedDwellers['dweller-1'] = mockDweller as never

    router = createRouter({
      history: createMemoryHistory(),
      routes: [
        {
          path: '/vault/:id/exploration/:explorationId',
          component: ExplorationDetailView,
          name: 'exploration-detail',
        },
        {
          path: '/vault/:id/exploration',
          name: 'exploration',
          component: { template: '<div>Exploration List</div>' },
        },
      ],
    })

    await router.push('/vault/test-vault/exploration/expl-1')
    await router.isReady()
  })

  it.each([false, true])(
    'closes a returned explorer report with unresolved overflow = %s',
    async (unresolved) => {
      const explorationId = unresolved ? 'deferred-return' : 'settled-return'
      const report = {
        explorationId,
        vaultId: 'test-vault',
        dwellerId: 'dweller-1',
        dwellerName: 'Amata',
        rewards: {
          caps: 0,
          items: [],
          experience: 273,
          distance: 12,
          enemies_defeated: 1,
          events_encountered: 2,
        },
      }
      await mountView()
      addPendingReport(report)
      explorationStore.pendingSseRewards = report
      await flushPromises()
      const modal = wrapper.getComponent({ name: 'ExplorationRewardsModal' })
      expect(modal.props('show')).toBe(true)
      modal.vm.$emit('close', unresolved)
      await flushPromises()
      addPendingReport(report) // Replayed delivery must not resurrect a closed report.
      expect(
        usePendingReports().pendingReports.value.some((r) => r.explorationId === explorationId)
      ).toBe(unresolved)
      expect(isReportAcknowledged(explorationId)).toBe(!unresolved)
      removePendingReport(explorationId)
    }
  )

  describe('Tollbooth', () => {
    const pendingToll = {
      id: 'booth-a',
      x: 1,
      y: 2,
      tier: 2,
      toll: 10,
      deadline: '2099-01-01T00:00:00Z',
    }

    it('offers the answer while the explorer is stopped, and pays with the booth named', async () => {
      exploration = { ...makeExploration(), pending_toll: pendingToll } as never
      explorationStore.activeExplorations['expl-1'] = exploration as never
      const answer = vi
        .spyOn(explorationStore, 'answerTollbooth')
        .mockResolvedValue({ ...exploration, pending_toll: null } as never)
      await mountView()

      const pay = wrapper.findAll('button').find((b) => b.text().includes('Pay 10 caps'))!
      await pay.trigger('click')
      await flushPromises()

      expect(answer).toHaveBeenCalledWith('test-vault', 'expl-1', 'booth-a', 'pay')
      // Paying spends caps: the vault's balance is re-read.
      expect(vaultStore.refreshVault).toHaveBeenCalledWith('test-vault')
      wrapper.unmount()
    })

    it('re-reads the run and the caps when an answer fails, so a stale stop does not linger', async () => {
      exploration = { ...makeExploration(), pending_toll: pendingToll } as never
      explorationStore.activeExplorations['expl-1'] = exploration as never
      vi.spyOn(explorationStore, 'answerTollbooth').mockRejectedValue(new Error('409'))
      await mountView()
      const details = vi.mocked(explorationStore.fetchExplorationDetails)
      details.mockClear()
      vi.mocked(vaultStore.refreshVault).mockClear()

      const fight = wrapper.findAll('button').find((b) => b.text().includes('Fight'))!
      await fight.trigger('click')
      await flushPromises()

      expect(details).toHaveBeenCalledWith('expl-1')
      expect(vaultStore.refreshVault).toHaveBeenCalledWith('test-vault')
      wrapper.unmount()
    })

    it('shows no tollbooth for an explorer on the move', async () => {
      await mountView()

      expect(wrapper.text()).not.toContain('Raider tollbooth')
      wrapper.unmount()
    })
  })

  describe('Rendering', () => {
    it('reserves artwork for the encounter instead of repeating a journey scene', async () => {
      await mountView()

      expect(wrapper.findComponent(WastelandScene).exists()).toBe(false)
      wrapper.unmount()
    })

    it('plays exploration music and wasteland ambience on mount and clears them on unmount', async () => {
      soundMock.playMusic.mockClear()
      soundMock.playAmbience.mockClear()
      soundMock.stopAmbience.mockClear()
      await mountView()

      expect(soundMock.playMusic).toHaveBeenCalledWith('exploration')
      expect(soundMock.playAmbience).toHaveBeenCalledWith('wasteland')

      wrapper.unmount()
      expect(soundMock.playMusic).toHaveBeenCalledWith('vaultAmbient')
      expect(soundMock.stopAmbience).toHaveBeenCalled()
    })

    it('renders the navbar with the explorer counter', async () => {
      await mountView()

      expect(wrapper.find('.explorer-navigation').exists()).toBe(true)
      expect(wrapper.text()).toContain('1 / 1')
      expect(wrapper.text()).toContain('Back to Exploration')
    })

    it('renders the shared vault sidebar', async () => {
      await mountView()

      expect(wrapper.findComponent({ name: 'SidePanel' }).exists()).toBe(true)
    })

    it('renders the dweller name in the summary card', async () => {
      await mountView()

      expect(wrapper.text()).toContain('Amata Almodovar')
    })

    it('renders the same dweller portrait used by exploration cards', async () => {
      await mountView()

      const portrait = wrapper.find('.dweller-portrait')
      expect(portrait.attributes('src')).toBe('http://example.com/amata.png')
      expect(portrait.attributes('alt')).toBe('Amata Almodovar portrait')
    })

    it('renders the dweller level', async () => {
      await mountView()

      expect(wrapper.text()).toContain('LVL 5')
    })

    it('uses the thumbnail when a detailed dweller has a blank image URL', async () => {
      dwellerStore.detailedDwellers['dweller-1'] = {
        ...mockDweller,
        image_url: '',
        thumbnail_url: 'example.com/amata-thumb.png',
      } as never
      dwellerStore.dwellers = [dwellerStore.detailedDwellers['dweller-1']]

      await mountView()

      expect(wrapper.find('.dweller-portrait').attributes('src')).toBe(
        'http://example.com/amata-thumb.png'
      )
    })

    it('uses the shared bar for health and the terminal meter for exploration progress', async () => {
      await mountView()

      expect(wrapper.findAllComponents(HealthRadiationBar).length).toBeGreaterThanOrEqual(1)

      const meter = wrapper.find('[role="progressbar"][aria-label="Exploration progress"]')
      expect(meter.exists()).toBe(true)
      expect(meter.attributes('aria-valuenow')).toBeDefined()
      expect(wrapper.find('[data-slot="progress-segments"]').exists()).toBe(true)
    })

    it('renders the summary grid with every journey metric', async () => {
      explorationStore.activeExplorations['expl-1'] = makeExploration({
        events: [
          { type: 'combat', victory: true, health_loss: 5 },
          { type: 'combat', victory: false, health_loss: 7 },
          { type: 'combat', health_loss: 1 },
          { type: 'rest', health_restored: 9 },
        ].map((event, i) => ({
          ...event,
          description: 'Event ' + i,
          timestamp: String(i),
          time_elapsed_hours: i,
        })),
        loot_collected: [{ item_name: 'Fan', quantity: 3, rarity: 'common' }],
      })
      await mountView()
      const metrics = Object.fromEntries(
        wrapper
          .findAll('dl dt')
          .map((term) => [term.text(), term.element.nextElementSibling?.textContent?.trim()])
      )
      expect(metrics).toMatchObject({
        'Damage taken': '13',
        'HP healed': '9',
        Defeated: '1+',
        Items: '3',
        Caps: '42',
      })

      const text = wrapper.text()
      expect(text).toContain('Miles')
      expect(text).toContain('Items')
      expect(text).toContain('Caps')
      expect(text).toContain('Stimpaks')
      expect(text).toContain('RadAway')
      expect(text).toContain('Enemies')
    })

    it('renders the pack contents with capacity and item detail', async () => {
      explorationStore.activeExplorations['expl-1'] = makeExploration({
        loot_collected: [
          {
            item_name: 'Desk Fan',
            quantity: 2,
            rarity: 'common',
            item_type: 'junk',
            found_at: '2026-01-01T00:10:00Z',
          },
          {
            item_name: 'Stimpak',
            quantity: 1,
            rarity: 'common',
            item_type: 'stimpak',
            found_at: '2026-01-01T00:20:00Z',
          },
          {
            item_name: 'Combat Rifle',
            quantity: 1,
            rarity: 'rare',
            item_type: 'weapon',
            equipped: true,
            found_at: '2026-01-01T00:30:00Z',
          },
        ],
        pack_slots_used: 2,
        carry_capacity: 25,
      }) as never

      await mountView()

      expect(wrapper.find('.pack-panel').exists()).toBe(true)
      expect(wrapper.find('.pack-count').text()).toBe('2 / 25')
      const rows = wrapper.findAll('.pack-detail-item')
      expect(rows).toHaveLength(1)
      expect(rows[0]!.text()).toContain('Desk Fan')
      expect(rows[0]!.text()).toContain('x2')
    })

    it('renders the event log with events', async () => {
      await mountView()

      expect(wrapper.text()).toContain('Event Log')
      expect(wrapper.text()).toContain('A raider attacked.')
      expect(wrapper.text()).toContain('Found a medkit.')
    })

    it('protects a paused site from recall even when the trip clock has elapsed', async () => {
      Object.assign(exploration, {
        start_time: '2026-01-01T00:00:00Z',
        paused_at: '2026-01-01T05:00:00Z',
      })
      await mountView()
      expect(wrapper.find('[aria-label="Recall dweller"]').exists()).toBe(false)
      expect(wrapper.text()).not.toContain('Complete Exploration')
      expect(siteButton().element).toBeTruthy()
    })

    it('renders action buttons', async () => {
      await mountView()

      expect(wrapper.find('.explorer-navigation [aria-label="Recall dweller"]').exists()).toBe(true)
      expect(wrapper.text()).not.toContain('Recall Dweller')
      // progress < 100% so Complete button should not be visible
      expect(wrapper.text()).not.toContain('Complete Exploration')
    })

    it('disables the Expedition site CTA when no sites are available', async () => {
      siteStore.availableSites = []
      vi.spyOn(siteStore, 'fetchAvailableSites').mockResolvedValue([])

      await mountView()

      expect((siteButton().element as HTMLButtonElement).disabled).toBe(true)
    })

    it('starts the Expedition site CTA dark until availability resolves', async () => {
      let resolveSites!: (sites: (typeof availableSite)[]) => void
      vi.spyOn(siteStore, 'fetchAvailableSites').mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSites = resolve
          })
      )

      await mountView()

      expect(siteButton().classes()).toContain('bg-secondary')
      expect(siteButton().classes()).not.toContain('bg-primary')

      resolveSites([availableSite])
      await flushPromises()

      expect(siteButton().classes()).toContain('bg-primary')
      wrapper.unmount()
    })

    it('keeps the Expedition site CTA enabled when sites are available', async () => {
      await mountView()

      const button = siteButton()
      expect(button, 'the Expedition site CTA must render').toBeDefined()
      expect(button!.attributes('disabled')).toBeUndefined()
      expect((button!.element as HTMLButtonElement).disabled).toBe(false)
    })
  })

  describe('Loading state', () => {
    it('renders after a direct link loads only the detailed dweller record', async () => {
      dwellerStore.dwellers = []

      await mountView()

      expect(wrapper.text()).toContain('Amata Almodovar')
      expect(wrapper.text()).not.toContain('Loading exploration data...')
    })

    it('renders loading state when no exploration data', async () => {
      delete explorationStore.activeExplorations['expl-1']
      dwellerStore.dwellers = []

      await mountView()

      expect(wrapper.text()).toContain('Loading exploration data...')
      expect(wrapper.find('.loading-state').exists()).toBe(true)
    })

    it('shows the AT RISK badge from roster vitals before the detailed record loads', async () => {
      // No detailed record yet (the beforeEach one is removed); the roster
      // dweller carries the low-health vitals the badge must surface.
      delete dwellerStore.detailedDwellers['dweller-1']
      dwellerStore.dwellers = [{ ...mockDweller, health: 10 }]

      await mountView()

      expect(wrapper.find('[aria-label="Dweller at risk"]').exists()).toBe(true)
      expect(wrapper.text()).toContain('AT RISK')
    })
  })

  describe('Empty / no events', () => {
    it('renders empty event log message when no events', async () => {
      explorationStore.activeExplorations['expl-1'] = makeExploration({ events: [] }) as never

      await mountView()

      expect(wrapper.text()).toContain('No events yet')
    })
  })

  describe('Short-schema exploration (missing loot_collected)', () => {
    it('renders without crashing when loot_collected is undefined', async () => {
      const { loot_collected: _omit, ...shortExploration } = exploration
      explorationStore.activeExplorations['expl-1'] = shortExploration as typeof exploration

      await mountView()

      // Should render the summary card, not throw / blank out
      expect(wrapper.text()).toContain('Amata Almodovar')
      expect(wrapper.text()).toContain('Event Log')
      expect(wrapper.find('.loading-state').exists()).toBe(false)
    })
  })

  describe('Site reconnect on explorer switch', () => {
    it('refreshes site offers when the journey snapshot gains a discovery', async () => {
      const fetchSites = vi.spyOn(siteStore, 'fetchAvailableSites').mockResolvedValue([])
      await mountView()
      fetchSites.mockClear()

      explorationStore.activeExplorations['expl-1'].events.push(siteFoundEvent() as never)
      await flushPromises()

      expect(fetchSites).toHaveBeenCalledOnce()
      expect(fetchSites).toHaveBeenCalledWith('expl-1')
      wrapper.unmount()
    })

    it('opens the site picker from a notification link without entering', async () => {
      await router.push('/vault/test-vault/exploration/expl-1?siteId=red_rocket')
      const enter = vi.spyOn(siteStore, 'enterSite')
      await mountView()

      expect((wrapper.vm as unknown as { showSiteModal: boolean }).showSiteModal).toBe(true)
      expect((wrapper.vm as unknown as { reportedSiteId: string }).reportedSiteId).toBe(
        'red_rocket'
      )
      expect(enter).not.toHaveBeenCalled()
      wrapper.unmount()
    })

    it('waits for reconnect when switching explorers with different reported sites', async () => {
      await router.push('/vault/test-vault/exploration/expl-1?siteId=red_rocket')
      explorationStore.activeExplorations['expl-2'] = makeExploration({ id: 'expl-2' }) as never
      await mountView()
      let finishReconnect!: (room: SiteRoomView | null) => void
      vi.mocked(siteStore.fetchCurrentRoom).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishReconnect = resolve
          })
      )
      vi.mocked(siteStore.fetchAvailableSites).mockClear()
      await router.push('/vault/test-vault/exploration/expl-2?siteId=super_duper_mart')
      await flushPromises()
      try {
        expect(siteModal().props('show')).toBe(false)
        expect(siteStore.fetchAvailableSites).not.toHaveBeenCalled()
        finishReconnect(null)
        await flushPromises()
        expect(siteModal().props('show')).toBe(true)
        expect(siteStore.fetchAvailableSites).toHaveBeenCalledWith('expl-2')
      } finally {
        finishReconnect(null)
        wrapper.unmount()
      }
    })

    it('waits for reconnect before opening the reported-site picker', async () => {
      await router.push('/vault/test-vault/exploration/expl-1?siteId=red_rocket')
      let finishReconnect!: (room: SiteRoomView | null) => void
      vi.mocked(siteStore.fetchCurrentRoom).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishReconnect = resolve
          })
      )
      await mountView()

      explorationStore.activeExplorations['expl-1'].events.push(siteFoundEvent() as never)
      await flushPromises()
      expect(siteModal().props('show')).toBe(false)
      expect(siteStore.fetchAvailableSites).not.toHaveBeenCalled()
      finishReconnect(null)
      await flushPromises()
      expect(siteModal().props('show')).toBe(true)
      wrapper.unmount()
    })

    it('opens a notification for the current explorer after initialization', async () => {
      await mountView()
      expect(siteModal().props('show')).toBe(false)
      vi.mocked(siteStore.fetchCurrentRoom).mockClear()

      await router.push('/vault/test-vault/exploration/expl-1?siteId=red_rocket')
      await flushPromises()

      expect(siteModal().props('show')).toBe(true)
      expect(siteStore.fetchCurrentRoom).not.toHaveBeenCalled()
      wrapper.unmount()
    })

    it('re-opens a reported site after the picker is closed', async () => {
      await router.push('/vault/test-vault/exploration/expl-1?siteId=red_rocket')
      await mountView()
      expect(siteModal().props('show')).toBe(true)

      siteModal().vm.$emit('close')
      await flushPromises()

      expect(siteModal().props('show')).toBe(false)
      // Closing drops the query link so the same journal click can open it again.
      expect(router.currentRoute.value.query.siteId).toBeUndefined()

      await router.push('/vault/test-vault/exploration/expl-1?siteId=red_rocket')
      await flushPromises()

      expect(siteModal().props('show')).toBe(true)
      expect(siteModal().props('reportedSiteId')).toBe('red_rocket')
      wrapper.unmount()
    })

    it('keeps notification entry open across explorers with the same reported site', async () => {
      await router.push('/vault/test-vault/exploration/expl-1?siteId=red_rocket')
      explorationStore.activeExplorations['expl-2'] = makeExploration({ id: 'expl-2' }) as never
      await mountView()

      await router.push('/vault/test-vault/exploration/expl-2?siteId=red_rocket')
      await flushPromises()

      expect(siteModal().props('show')).toBe(true)
      expect(siteModal().props('explorationId')).toBe('expl-2')
      wrapper.unmount()
    })

    it('re-scopes the site store and reconnects when the exploration changes', async () => {
      const resetSpy = vi.spyOn(siteStore, 'reset')
      const fetchCurrentRoomSpy = vi.spyOn(siteStore, 'fetchCurrentRoom').mockResolvedValue(null)
      vi.spyOn(explorationStore, 'fetchExplorationDetails').mockImplementation(async (id: string) =>
        makeExploration({ id })
      )
      explorationStore.activeExplorations['expl-2'] = makeExploration({ id: 'expl-2' }) as never

      await mountView()
      resetSpy.mockClear()
      fetchCurrentRoomSpy.mockClear()

      await router.push('/vault/test-vault/exploration/expl-2')
      await flushPromises()

      expect(resetSpy).toHaveBeenCalled()
      expect(fetchCurrentRoomSpy).toHaveBeenCalledWith('expl-2')
      wrapper.unmount()
    })

    it('does not reopen the modal when the previous explorer reconnect finishes late', async () => {
      let finishOld!: (room: SiteRoomView | null) => void
      vi.spyOn(siteStore, 'fetchCurrentRoom')
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finishOld = resolve
            })
        )
        .mockResolvedValueOnce(null)
      explorationStore.activeExplorations['expl-2'] = makeExploration({ id: 'expl-2' }) as never

      await mountView()
      await router.push('/vault/test-vault/exploration/expl-2')
      await flushPromises()
      finishOld({ exploration_id: 'expl-1' } as SiteRoomView)
      await flushPromises()

      expect(siteModal().props('show')).toBe(false)
      wrapper.unmount()
    })

    it('does not let a stale site-options response disable the new explorer CTA', async () => {
      let resolveFirstSites!: (sites: AvailableSiteView[]) => void
      // First call (expl-1) stays pending; the second (expl-2) rejects.
      vi.spyOn(siteStore, 'fetchAvailableSites')
        .mockImplementationOnce(
          () =>
            new Promise<AvailableSiteView[]>((resolve) => {
              resolveFirstSites = resolve
            })
        )
        .mockRejectedValueOnce(new Error('network failure'))
      vi.spyOn(explorationStore, 'fetchExplorationDetails').mockImplementation(async (id: string) =>
        makeExploration({ id })
      )
      explorationStore.activeExplorations['expl-2'] = makeExploration({ id: 'expl-2' }) as never

      await mountView()
      await router.push('/vault/test-vault/exploration/expl-2')
      await flushPromises()

      // The stale expl-1 response lands after the switch; it must not mark the
      // current explorer's options as loaded (which would disable the CTA).
      resolveFirstSites([])
      await flushPromises()

      const button = siteButton()
      expect(button, 'the Expedition site CTA must render').toBeDefined()
      expect(button!.attributes('disabled')).toBeUndefined()
      expect((wrapper.vm as unknown as { siteOptionsLoaded: boolean }).siteOptionsLoaded).toBe(
        false
      )
      wrapper.unmount()
    })
  })
})
