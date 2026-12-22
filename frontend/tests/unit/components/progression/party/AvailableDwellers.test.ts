import { describe, expect, it, vi } from 'vite-plus/test'
import { createIconifyMock } from '../../../helpers/mocks'
import { mount } from '@vue/test-utils'
import AvailableDwellers from '@/modules/progression/components/party/AvailableDwellers.vue'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'

vi.mock('@iconify/vue/offline', () => createIconifyMock({ template: '<i />', props: [] }))

const dweller = (
  id: string,
  firstName: string,
  status = 'idle',
  level = 1,
  overrides: Partial<DwellerShort> = {}
): DwellerShort =>
  ({
    id,
    first_name: firstName,
    last_name: 'Dweller',
    level,
    status,
    thumbnail_url: `/static/dweller_thumbnails/${id}.png`,
    health: 100,
    max_health: 100,
    radiation: 0,
    rarity: 'common',
    strength: 3,
    perception: 4,
    endurance: 5,
    charisma: 2,
    intelligence: 8,
    agility: 6,
    luck: 1,
    ...overrides,
  }) as DwellerShort

const mountList = (props: Record<string, unknown> = {}) =>
  mount(AvailableDwellers, {
    props: {
      dwellers: [],
      selectedIds: [],
      maxPartySize: 3,
      isLoading: false,
      showEligibleBadge: false,
      error: null,
      ...props,
    },
  })

describe('status label', () => {
  it('labels an idle dweller instead of leaving the row unlabelled', () => {
    const wrapper = mountList({ dwellers: [dweller('1', 'Ada')] })

    expect(wrapper.find('.dweller-status').text()).toBe('Idle')
  })

  it('uses the roster vocabulary rather than the raw status key', () => {
    const wrapper = mountList({ dwellers: [dweller('1', 'Ben', 'resting')] })

    expect(wrapper.find('.dweller-status').text()).toBe('Socializing')
  })
})

describe('AvailableDwellers', () => {
  it('renders dwellers, marks the selected one and emits toggle on click', async () => {
    const wrapper = mountList({
      dwellers: [dweller('a', 'Lucy'), dweller('b', 'Max')],
      selectedIds: ['b'],
    })

    const items = wrapper.findAll('.dweller-item')
    expect(items).toHaveLength(2)
    expect(wrapper.find('.dweller-name').text()).toBe('Lucy Dweller')
    expect(items[0].find('i').attributes('icon')).toBe('mdi:checkbox-blank-outline')
    expect(items[1].find('i').attributes('icon')).toBe('mdi:checkbox-marked')

    await items[0].trigger('click')
    expect(wrapper.emitted('toggle')).toEqual([['a']])
  })

  it('identifies each candidate with a portrait, level, rarity, top SPECIAL and health', () => {
    const wrapper = mountList({
      dwellers: [
        dweller('a', 'Lucy', 'idle', 12, {
          rarity: 'rare',
          health: 82,
          max_health: 100,
          thumbnail_url: '/static/dweller_thumbnails/lucy.png',
        }),
      ],
    })

    const portrait = wrapper.find('.dweller-item img')
    expect(portrait.exists()).toBe(true)
    expect(portrait.attributes('alt')).toBe('Lucy Dweller')
    expect(portrait.attributes('src')).toContain('/static/dweller_thumbnails/lucy.png')

    const meta = wrapper.find('.dweller-stats').text()
    expect(meta).toContain('Lv 12')
    expect(meta).toContain('Rare')
    expect(meta).toContain('I 8')
    expect(meta).toContain('HP 82%')
  })

  it('marks low and critical health so a damaged pick reads at a glance', () => {
    const wrapper = mountList({
      dwellers: [
        dweller('a', 'Lucy', 'idle', 5, { health: 40 }),
        dweller('b', 'Max', 'idle', 5, { health: 10 }),
      ],
    })

    const [hurt, critical] = wrapper.findAll('.dweller-health')
    expect(hurt.text()).toBe('HP 40%')
    expect(hurt.attributes('data-health-tone')).toBe('warning')
    expect(critical.text()).toBe('HP 10%')
    expect(critical.attributes('data-health-tone')).toBe('critical')
  })

  it('reads the health threshold from the unrounded percentage', () => {
    const wrapper = mountList({
      dwellers: [
        dweller('a', 'Near', 'idle', 5, { health: 249, max_health: 500 }),
        dweller('b', 'Edge', 'idle', 5, { health: 124, max_health: 500 }),
      ],
    })

    // 49.8% rounds to 50 for the label but is still the warning band; 24.8% rounds to 25 but is critical.
    const [near, edge] = wrapper.findAll('.dweller-health')
    expect(near.text()).toBe('HP 50%')
    expect(near.attributes('data-health-tone')).toBe('warning')
    expect(edge.text()).toBe('HP 25%')
    expect(edge.attributes('data-health-tone')).toBe('critical')
  })

  it('renders no stat placeholders for an eligible dweller missing from the roster', () => {
    // PartySelectionModal keeps a partial record for eligibility ids the roster has not loaded.
    const partial = {
      id: 'c',
      first_name: 'Ghost',
      last_name: null,
      level: 1,
      status: 'idle',
    } as unknown as DwellerShort

    const wrapper = mountList({ dwellers: [partial] })
    const stats = wrapper.find('.dweller-stats').text()

    expect(stats).toBe('Lv 1')
    expect(stats).not.toContain('undefined')
    expect(stats).not.toContain('HP')
    expect(wrapper.find('.dweller-health').exists()).toBe(false)
  })

  it('exposes checkbox semantics bound to the selected state', () => {
    const wrapper = mountList({
      dwellers: [dweller('a', 'Lucy'), dweller('b', 'Max')],
      selectedIds: ['b'],
    })

    const items = wrapper.findAll('.dweller-item')
    expect(items[0].attributes('role')).toBe('checkbox')
    expect(items[0].attributes('tabindex')).toBe('0')
    expect(items[0].attributes('aria-checked')).toBe('false')
    expect(items[1].attributes('aria-checked')).toBe('true')
  })

  it.each(['enter', 'space'])('emits toggle when %s is pressed on a row', async (key) => {
    const wrapper = mountList({ dwellers: [dweller('a', 'Lucy')] })

    await wrapper.find('.dweller-item').trigger(`keydown.${key}`)

    expect(wrapper.emitted('toggle')).toEqual([['a']])
  })

  it('blocks new selections at capacity and allows a swap after removing a dweller', async () => {
    const wrapper = mountList({
      dwellers: [dweller('a', 'Lucy'), dweller('b', 'Max')],
      selectedIds: ['a'],
      maxPartySize: 1,
    })
    const [selected, available] = wrapper.findAll('[role="checkbox"]')

    expect(wrapper.get('[role="status"]').text()).toContain('Party full')
    expect(available.attributes('aria-disabled')).toBe('true')
    await available.trigger('click')
    await available.trigger('keydown.space')
    expect(wrapper.emitted('toggle')).toBeUndefined()

    await selected.trigger('keydown.enter')
    expect(wrapper.emitted('toggle')).toEqual([['a']])
    await wrapper.setProps({ selectedIds: [] })
    expect(available.attributes('aria-disabled')).toBeUndefined()
    await available.trigger('click')
    expect(wrapper.emitted('toggle')).toEqual([['a'], ['b']])
  })

  it('labels resting dwellers as Socializing', () => {
    const wrapper = mountList({ dwellers: [dweller('a', 'Lucy', 'resting')] })

    expect(wrapper.find('.dweller-status').text()).toBe('Socializing')
  })

  it('shows the eligibility spinner instead of the list while loading', () => {
    const wrapper = mountList({ isLoading: true })

    expect(wrapper.find('.loading-dwellers').exists()).toBe(true)
    expect(wrapper.find('.dwellers-list').exists()).toBe(false)
    expect(wrapper.find('.loading-text').text()).toBe('(Loading...)')
  })

  it('shows the generic empty state with a hint when no error is set', () => {
    const wrapper = mountList()

    expect(wrapper.find('.no-dwellers').text()).toContain('No available dwellers found')
    expect(wrapper.find('.hint').text()).toContain('Build more living quarters')
  })

  it('shows the eligibility error in place of the generic empty state', () => {
    const wrapper = mountList({ error: 'Failed to check eligibility' })

    expect(wrapper.find('.no-dwellers').text()).toContain('Failed to check eligibility')
    expect(wrapper.find('.hint').exists()).toBe(false)
  })

  it('shows the level-requirements badge only when asked', () => {
    expect(mountList().find('.eligible-badge').exists()).toBe(false)
    expect(mountList({ showEligibleBadge: true }).find('.eligible-badge').text()).toBe(
      '(Level Requirements Met)'
    )
  })

  it('shows why a dweller is out instead of dropping the name', () => {
    const blocked = dweller('c', 'Nora', 'questing')

    const wrapper = mountList({ blocked: [{ dweller: blocked, reason: 'On a quest' }] })

    expect(wrapper.findAll('.dweller-blocked')).toHaveLength(1)
    expect(wrapper.find('.dweller-blocked-reason').text()).toBe('On a quest')
    expect(wrapper.find('.no-dwellers').exists()).toBe(false)
  })

  it('keeps the empty state for a roster where nobody qualifies at all', () => {
    const wrapper = mountList()

    expect(wrapper.find('.no-dwellers').exists()).toBe(true)
  })
})
