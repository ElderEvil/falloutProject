import { describe, it, expect, vi, beforeEach } from 'vite-plus/test'
import { createIconifyMock } from '../../../helpers/mocks'
import { mount, flushPromises } from '@vue/test-utils'
import RelationshipList from '@/modules/social/components/relationships/RelationshipList.vue'
import { AMBIENT_LINES } from '@/modules/social/models/ambient'

vi.mock('@iconify/vue/offline', () => createIconifyMock())

const { relationships, pregnancies, fetchVaultRelationships, breakUp } = vi.hoisted(() => ({
  breakUp: vi.fn(),
  relationships: [] as Record<string, unknown>[],
  pregnancies: [] as Record<string, unknown>[],
  fetchVaultRelationships: vi.fn(),
}))

vi.mock('@/modules/social/stores/relationship', () => ({
  useRelationshipStore: () => ({
    relationships,
    isLoading: false,
    fetchVaultRelationships,
    initiateRomance: vi.fn(),
    makePartners: vi.fn(),
    marry: vi.fn(),
    breakUp,
  }),
}))

vi.mock('@/modules/social/stores/pregnancy', () => ({
  usePregnancyStore: () => ({
    pregnancies,
  }),
}))

const { allDwellers, dwellers } = vi.hoisted(() => ({
  allDwellers: [] as Record<string, unknown>[],
  dwellers: [] as Record<string, unknown>[],
}))

vi.mock('@/modules/dwellers/stores/dweller', () => ({
  useDwellerStore: () => ({
    filter: { allDwellers, dwellers },
  }),
}))

vi.mock('@/modules/social/components/relationships/RelationshipCard.vue', () => ({
  default: {
    name: 'RelationshipCard',
    template: '<div class="relationship-card-stub"><slot/></div>',
    props: ['relationship', 'dweller1', 'dweller2', 'children', 'pregnancy', 'generation'],
    emits: ['select-dweller', 'initiate-romance', 'make-partners', 'marry', 'break-up'],
  },
}))

const dweller1 = { id: 'd1', first_name: 'Alice', last_name: 'Smith' }
const dweller2 = { id: 'd2', first_name: 'Bob', last_name: 'Jones' }

const relationship = (overrides: Record<string, unknown> = {}) => ({
  id: 'r1',
  dweller_1_id: 'd1',
  dweller_2_id: 'd2',
  relationship_type: 'friend',
  affinity: 50,
  ...overrides,
})

function mountList(props: Record<string, unknown> = {}) {
  return mount(RelationshipList, {
    props: { vaultId: 'v1', ...props },
    global: {
      stubs: {
        Teleport: { template: '<div><slot /></div>' },
        TerminalEmptyState: { template: '<div class="empty-stub" />' },
      },
    },
  })
}

const cards = (wrapper: ReturnType<typeof mount>) =>
  wrapper.findAllComponents({ name: 'RelationshipCard' })

describe('RelationshipList', () => {
  beforeEach(() => {
    relationships.length = 0
    pregnancies.length = 0
    allDwellers.length = 0
    dwellers.length = 0
    fetchVaultRelationships.mockReset()
    fetchVaultRelationships.mockResolvedValue(undefined)
    breakUp.mockReset().mockResolvedValue(true)
  })

  it('searches either name and narrows results to available next steps', async () => {
    allDwellers.push(dweller1, dweller2, { id: 'd3', first_name: 'Sam' })
    relationships.push(
      relationship({ affinity: 70 }),
      relationship({
        id: 'r2',
        dweller_1_id: 'd3',
        relationship_type: 'romantic',
        affinity: 80,
        can_make_partners: false,
        social_blocker: 'Sam already has a partner',
      }),
      relationship({ id: 'r3', dweller_2_id: 'd3' })
    )
    const wrapper = mountList({ stageFilter: 'forming' })
    const search = wrapper.get('input[type="search"]')
    await search.setValue(' JONES ')
    expect(cards(wrapper)).toHaveLength(2)
    await wrapper.get('button[aria-pressed="false"]').trigger('click')
    expect(cards(wrapper).map((card) => card.props('relationship').id)).toEqual(['r1'])
    await search.setValue('alice smith')
    expect(cards(wrapper)).toHaveLength(1)
    await search.setValue('Sam')
    expect(cards(wrapper)).toHaveLength(0)
    await wrapper.get('button[aria-label="Clear filters"]').trigger('click')
    expect(cards(wrapper)).toHaveLength(3)
  })

  it('renders a card only when both dwellers resolve', async () => {
    allDwellers.push({ ...dweller1 }, { ...dweller2 })
    relationships.push(relationship())

    const wrapper = mountList()
    await flushPromises()

    expect(cards(wrapper)).toHaveLength(1)
    expect(cards(wrapper)[0].props('dweller1')).toEqual(dweller1)
    expect(cards(wrapper)[0].props('dweller2')).toEqual(dweller2)
    expect(wrapper.text()).not.toContain('Refresh')
  })

  it('puts the ambient line under a pair that shares its room', async () => {
    allDwellers.push(dweller1, dweller2)
    relationships.push(relationship({ shares_room: true, ambient_kind: 'bonding' }))

    const wrapper = mountList()
    await flushPromises()

    const line = wrapper.get('.ambient-line')
    expect(AMBIENT_LINES.bonding).toContain(line.text())
    expect(line.attributes('data-tone')).toBe('positive')
  })

  it.each([
    ['the pair is apart', { shares_room: false, ambient_kind: 'bonding' }],
    ['the tick named nothing', { shares_room: true, ambient_kind: null }],
  ])('leaves the card unadorned when %s', async (_name, overrides) => {
    allDwellers.push(dweller1, dweller2)
    relationships.push(relationship(overrides))

    const wrapper = mountList()
    await flushPromises()

    expect(cards(wrapper)).toHaveLength(1)
    expect(wrapper.find('.ambient-line').exists()).toBe(false)
  })

  it('remembers the last interaction when the pair has no live cue', async () => {
    allDwellers.push(dweller1, dweller2)
    const anHourAgo = new Date(Date.now() - 60 * 60_000).toISOString()
    relationships.push(
      relationship({ ambient_last_kind: 'bonding', ambient_last_at: anHourAgo }),
      relationship({ id: 'r2' })
    )

    const wrapper = mountList()
    await flushPromises()

    expect(wrapper.findAll('.ambient-last-seen')).toHaveLength(1)
    expect(wrapper.get('.ambient-last-seen').text()).toContain('last seen bonding,')
  })

  it('keeps the live ambient line alone for a co-located pair with a kind', async () => {
    allDwellers.push(dweller1, dweller2)
    relationships.push(
      relationship({
        shares_room: true,
        ambient_kind: 'bonding',
        ambient_last_kind: 'feud',
        ambient_last_at: new Date(Date.now() - 60 * 60_000).toISOString(),
      })
    )

    const wrapper = mountList()
    await flushPromises()

    expect(wrapper.find('.ambient-last-seen').exists()).toBe(false)
    expect(wrapper.find('.ambient-line').exists()).toBe(true)
  })

  it.each([
    ['neither dweller has loaded', []],
    ['only one dweller resolved', [{ ...dweller1 }]],
  ])('omits a relationship when %s', async (_name, loaded) => {
    allDwellers.push(...loaded)
    relationships.push(relationship())

    const wrapper = mountList()
    await flushPromises()

    expect(cards(wrapper)).toHaveLength(0)
  })

  it('shows only tension pairs in the tensions filter', async () => {
    allDwellers.push(dweller1, dweller2, { id: 'd3', first_name: 'Cara' }, { id: 'd4' })
    relationships.push(
      relationship({ relationship_type: 'rival', affinity: -30, tension_tier: 'rivalry' }),
      relationship({
        id: 'r2',
        dweller_1_id: 'd3',
        dweller_2_id: 'd4',
        affinity: 20,
      })
    )

    const wrapper = mountList({ stageFilter: 'tensions' })
    await flushPromises()

    expect(cards(wrapper)).toHaveLength(1)
    expect(cards(wrapper)[0].props('relationship')).toMatchObject({
      id: 'r1',
      relationship_type: 'rival',
      affinity: -30,
      tension_tier: 'rivalry',
    })
  })

  it('forwards select-dweller events from the card', async () => {
    allDwellers.push(dweller1, dweller2)
    relationships.push(relationship())

    const wrapper = mountList()
    await flushPromises()

    cards(wrapper)[0].vm.$emit('select-dweller', 'd1')

    expect(wrapper.emitted('select-dweller')).toEqual([['d1']])
  })

  it('waits for a themed confirmation and supports canceling a breakup', async () => {
    allDwellers.push(dweller1, dweller2)
    relationships.push(relationship({ relationship_type: 'partner' }))
    const nativeConfirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const wrapper = mountList()
    await flushPromises()

    const request = async () => {
      cards(wrapper)[0].vm.$emit('break-up')
      await flushPromises()
    }
    const button = (text: string) => wrapper.findAll('button').find((item) => item.text() === text)!

    await request()
    expect(nativeConfirm).not.toHaveBeenCalled()
    expect(breakUp).not.toHaveBeenCalled()
    expect(wrapper.get('[role="dialog"]').text()).toContain('End relationship?')
    expect(wrapper.get('[role="dialog"]').text()).toContain('Alice and Bob')
    expect(wrapper.get('[role="dialog"]').text()).toContain('50 → 20')

    await button('Cancel').trigger('click')
    await flushPromises()
    expect(breakUp).not.toHaveBeenCalled()

    await request()
    await button('End relationship').trigger('click')
    await flushPromises()

    expect(breakUp).toHaveBeenCalledExactlyOnceWith('r1')
    wrapper.unmount()
    nativeConfirm.mockRestore()
  })
})
