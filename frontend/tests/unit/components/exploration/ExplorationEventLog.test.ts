import { describe, it, expect, vi } from 'vite-plus/test'
import { createIconifyMock } from '../../helpers/mocks'
import { mount } from '@vue/test-utils'
import ExplorationEventLog from '@/modules/exploration/components/ExplorationEventLog.vue'

vi.mock('@iconify/vue/offline', () => createIconifyMock())

const routerMock = vi.hoisted(() => ({ push: vi.fn() }))

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: routerMock.push }),
  useRoute: () => ({ params: { id: 'vault-1' }, query: {} }),
}))

const makeEvent = (
  overrides: Partial<{ type: string; description: string; time_elapsed_hours: number }> = {}
) => ({
  type: overrides.type ?? 'combat',
  description: overrides.description ?? 'A raider attacked.',
  timestamp: '2026-01-01T00:00:00Z',
  time_elapsed_hours: overrides.time_elapsed_hours ?? 2.5,
})

const makeLootEvent = () => ({
  type: 'loot',
  description: 'Found a stash.',
  timestamp: '2026-01-01T00:00:00Z',
  time_elapsed_hours: 1.5,
  loot: {
    item: { name: 'Laser rifle', rarity: 'Rare', value: 100 },
    caps: 25,
  },
})

const mountLog = (props: Record<string, unknown> = {}) =>
  mount(ExplorationEventLog, { props, global: { stubs: { Icon: true } } })

describe('ExplorationEventLog', () => {
  it('shows each recorded HP and radiation change with its sign and skips zero effects', () => {
    const rows = mountLog({
      events: [
        { ...makeEvent({ type: 'danger' }), health_loss: 7, radiation_gain: 12 },
        { ...makeEvent({ type: 'item_use' }), health_restored: 24, radiation_removed: 10 },
        { ...makeEvent(), health_loss: 0 },
      ],
    }).findAll('.event-row')
    expect(rows[0].text()).toContain('−7 HP')
    expect(rows[0].text()).toContain('+12 RAD')
    expect(rows[1].text()).toContain('+24 HP')
    expect(rows[1].text()).toContain('−10 RAD')
    expect(rows[2].text()).not.toMatch(/HP|RAD/)
  })

  it('renders event rows when events are provided', () => {
    const events = [
      makeEvent({ type: 'combat', description: 'A raider attacked.', time_elapsed_hours: 1.25 }),
      makeEvent({ type: 'loot', description: 'Found a medkit.', time_elapsed_hours: 3.0 }),
    ]

    const wrapper = mountLog({ events })

    expect(wrapper.text()).toContain('A raider attacked.')
    expect(wrapper.text()).toContain('Found a medkit.')
    expect(wrapper.findAll('.event-row')).toHaveLength(2)
  })

  it('renders the uppercase type badge and the formatted event time', () => {
    const wrapper = mountLog({ events: [makeEvent({ type: 'combat', time_elapsed_hours: 2.5 })] })

    expect(wrapper.find('.event-type-badge').text()).toBe('COMBAT')
    expect(wrapper.find('.event-time').text()).toBe('02:30')
  })

  it('renders the section title and empty state when no events', () => {
    const wrapper = mountLog({ events: [] })

    expect(wrapper.find('.section-title').text()).toContain('Event Log')
    expect(wrapper.text()).toContain('No events yet')
    expect(wrapper.find('.no-events').exists()).toBe(true)
    expect(wrapper.find('.event-list').exists()).toBe(false)
  })

  const orderedEvents = [
    makeEvent({ type: 'combat', description: 'First event', time_elapsed_hours: 1.0 }),
    makeEvent({ type: 'loot', description: 'Second event', time_elapsed_hours: 2.0 }),
  ]

  it.each([
    [true, ['Second event', 'First event']],
    [false, ['First event', 'Second event']],
  ])('orders rows newest-first only when reverse is %s', (reverse, expected) => {
    const rows = mountLog({ events: orderedEvents, reverse }).findAll('.event-row')

    expect(rows[0].text()).toContain(expected[0])
    expect(rows[1].text()).toContain(expected[1])
  })

  it('renders the loot line with its rarity on the item chip and the event accent', () => {
    const wrapper = mountLog({ events: [makeLootEvent()] })

    const lootLine = wrapper.find('.loot-line')
    expect(lootLine.exists()).toBe(true)
    expect(lootLine.text()).toContain('Laser rifle (Rare)')
    expect(lootLine.text()).toContain('25 caps')
    expect(wrapper.find('.event-row').attributes('style')).toContain(
      'border-left-color: var(--color-rarity-legendary)'
    )
  })

  it('hides loot line when showLoot is false', () => {
    expect(
      mountLog({ events: [makeLootEvent()], showLoot: false })
        .find('.loot-line')
        .exists()
    ).toBe(false)
  })

  it('offers a View site action for a discovered site and re-opens it in place', async () => {
    routerMock.push.mockClear()
    const wrapper = mountLog({
      events: [
        {
          ...makeEvent({ type: 'discovery', description: 'You spotted a ruin.' }),
          event: 'site_found',
          site_id: 'site-42',
        },
      ],
    })

    const button = wrapper.findAll('button').find((b) => b.text().includes('View site'))
    expect(button).toBeTruthy()

    await button!.trigger('click')

    expect(routerMock.push).toHaveBeenCalledWith({ query: { siteId: 'site-42' } })

    await wrapper.setProps({ availableSiteIds: ['other-site'] })
    expect(wrapper.text()).not.toContain('View site')
    expect(wrapper.text()).toContain('You spotted a ruin.')
  })

  it('opens the selected explorer from the list journal', async () => {
    const wrapper = mountLog({
      explorationId: 'exp-2',
      events: [{ ...makeEvent(), event: 'site_found', site_id: 'mart' }],
    })
    await wrapper.get('button').trigger('click')
    expect(routerMock.push).toHaveBeenCalledWith({
      name: 'exploration-detail',
      params: { id: 'vault-1', explorationId: 'exp-2' },
      query: { siteId: 'mart' },
    })
  })

  it('does not offer View site for events without a site id', () => {
    const wrapper = mountLog({ events: [makeEvent({ type: 'discovery' })] })

    expect(wrapper.findAll('button').some((b) => b.text().includes('View site'))).toBe(false)
  })
})
