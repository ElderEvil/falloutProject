import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createIconifyMock } from '../helpers/mocks'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, disposePinia, getActivePinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import WorldEventView from '@/modules/world-event/views/WorldEventView.vue'
import { useWorldEventStore, type WorldEvent } from '@/modules/world-event/stores/worldEvent'

// Iconify is mocked so icon assertions read the resolved name from `data-icon`.
vi.mock('@iconify/vue/offline', () =>
  createIconifyMock({ template: '<svg :data-icon="icon"></svg>' })
)

function eventFixture(overrides: Partial<WorldEvent> = {}): WorldEvent {
  return {
    event_id: 'evt-1',
    kind: 'GHOUL_WEEK',
    title: 'Week of the Ghoul',
    description: 'Ferals pour out of the ruins.',
    bane: 'Feral ghoul attacks are far more common.',
    boon: 'Radio recruits are often ghouls.',
    bounty_label: 'feral attacks beaten',
    target_amount: 8,
    progress_amount: 4,
    participant_count: 12,
    contribution: 2,
    status: 'ACTIVE',
    starts_at: '2026-01-01T00:00:00Z',
    ends_at: new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString(),
    reward: [
      { at: 2, reward_type: 'caps', amount: 100 },
      { at: 4, reward_type: 'caps', amount: 200 },
      { at: 8, reward_type: 'caps', amount: 400 },
    ],
    paid_caps: null,
    next_week: { kind: 'MERCHANT_WEEK', title: 'Week of the Merchant', starts_at: null },
    ...overrides,
  }
}

describe('WorldEventView', () => {
  let router: Router
  let wrapper: VueWrapper | undefined
  let store: ReturnType<typeof useWorldEventStore>

  beforeEach(async () => {
    setActivePinia(createPinia())
    store = useWorldEventStore()
    // The view loads on mount and polls; keep both off the network.
    vi.spyOn(store, 'load').mockResolvedValue()

    router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/vault/:id/world-event', component: WorldEventView }],
    })
    await router.push('/vault/vault-1/world-event')
    await router.isReady()
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = undefined
    const pinia = getActivePinia()
    if (pinia) disposePinia(pinia)
  })

  async function mountView() {
    wrapper = mount(WorldEventView, {
      global: {
        plugins: [router],
        stubs: {
          VaultPageShell: { template: '<main><slot /></main>' },
          PageContentRail: { template: '<div><slot /></div>' },
          PageHeader: {
            props: ['title'],
            template: '<header><h1>{{ title }}</h1></header>',
          },
          TerminalLoadingState: true,
        },
      },
    })
    await flushPromises()
    return wrapper
  }

  it('shows the week with its bane, boon, bounty ladder and next week', async () => {
    store.event = eventFixture()
    await mountView()

    expect(wrapper!.get('h2').text()).toBe('Week of the Ghoul')
    expect(wrapper!.get('.week-bane').text()).toContain('far more common')
    expect(wrapper!.get('.week-boon').text()).toContain('often ghouls')
    expect(wrapper!.text()).toContain('Bounty: 4 feral attacks beaten')
    const tiers = wrapper!.findAll('.bounty-tier')
    expect(tiers.map((tier) => tier.get('svg').attributes('data-icon'))).toEqual([
      'mdi:check-circle',
      'mdi:check-circle',
      'mdi:circle-outline',
    ])
    expect(tiers[2]!.text()).toContain('8 → 400 caps')
    expect(wrapper!.find('[data-icon="mdi:skull-outline"]').exists()).toBe(true)
    const next = wrapper!.get('.next-week')
    expect(next.text()).toContain('Week of the Merchant')
    expect(next.find('[data-icon="mdi:cart-outline"]').exists()).toBe(true)
  })

  it.each([
    [{}, 'every tier the server reaches pays you'],
    [{ contribution: 0 }, 'Add one to the bounty (feral attacks beaten)'],
    [{ status: 'COMPLETED' as const, paid_caps: 200 }, 'The bounty paid your vault 200 caps.'],
    [{ status: 'EXPIRED' as const }, 'fell short of the first tier'],
  ])('tells the vault where it stands (%o)', async (overrides, text) => {
    store.event = eventFixture(overrides)
    await mountView()

    expect(wrapper!.get('.week-standing').text()).toContain(text)
  })

  it('renders the empty state when no week is running', async () => {
    store.event = null
    await mountView()

    expect(wrapper!.text()).toContain('No week is broadcasting right now.')
  })
})
