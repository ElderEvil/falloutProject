import { afterEach, describe, expect, it, vi, beforeEach } from 'vite-plus/test'
import { enableAutoUnmount, mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { reactive } from 'vue'
import { withBottomBar } from '../../helpers/roomPanel'
import RoomIncidentDetail from '@/modules/rooms/components/RoomIncidentDetail.vue'
import IncidentScene from '@/modules/rooms/components/IncidentScene.vue'
import DwellerListRow from '@/modules/dwellers/components/DwellerListRow.vue'
import type { Incident, IncidentTeamMember } from '@/modules/combat/models/incident'

enableAutoUnmount(afterEach)

const assignResponders = vi.fn()
const fetchIncidentTeam = vi.fn()
const getIncidentTeam = vi.fn<(incidentId: string) => IncidentTeamMember[]>(() => [])
const activeIncidents: Incident[] = []
const unloadedTeams = reactive(new Set<string>())
const hasLoadedIncidentTeam = (id: string) => !unloadedTeams.has(id)

vi.mock('@/modules/combat/stores/incident', () => ({
  useIncidentStore: () => ({
    assignResponders,
    fetchIncidentTeam,
    getIncidentTeam,
    activeIncidents,
    hasLoadedIncidentTeam,
  }),
}))

vi.mock('@/modules/auth/stores/auth', () => ({
  useAuthStore: () => ({ token: 'test-token' }),
}))

const incident = (overrides: Partial<Incident> = {}): Incident =>
  ({
    id: 'incident-1',
    room_id: 'room-1',
    type: 'raider_attack',
    family: 'intrusion',
    objective: 'defeat',
    difficulty: 4,
    start_time: '2026-01-01T00:00:00Z',
    progress: { current: 30, target: 100, label: 'Threat' },
    risk: { kind: 'casualties', rooms_affected: 1 },
    rooms_affected: ['room-1'],
    response: { label: 'Send defenders' },
    events: [],
    ...overrides,
  }) as Incident

const dweller = (overrides: Record<string, unknown> = {}) => ({
  id: 'd1',
  first_name: 'Alice',
  last_name: 'Smith',
  level: 5,
  health: 90,
  max_health: 100,
  age_group: 'adult',
  room_id: 'room-2',
  status: 'idle',
  combat_power: 10,
  ...overrides,
})

const teamMember = (dwellerId: string): IncidentTeamMember => ({
  id: `tm-${dwellerId}`,
  team_id: 'team-1',
  dweller_id: dwellerId,
  slot_number: 1,
  status: 'assigned',
  created_at: null,
  updated_at: null,
})

const mountDetail = async (props: Record<string, unknown> = {}, flush = true) => {
  const wrapper = mount(withBottomBar(RoomIncidentDetail), {
    props: { incident: incident(), vaultId: 'vault-1', dwellers: [], ...props },
    global: {
      stubs: {
        UButton: {
          props: ['disabled', 'loading', 'variant', 'size'],
          template: '<button :disabled="disabled" @click="$emit(\'click\')"><slot /></button>',
        },
      },
    },
  })
  // The team load resolves on mount; send controls stay disabled until then.
  if (flush) await flushPromises()
  return wrapper
}

const clickButton = async (wrapper: VueWrapper, text: string) => {
  const button = wrapper
    .findAll('button:not([role="tab"])')
    .find((entry) => entry.text().includes(text))
  expect(button, `button "${text}"`).toBeDefined()
  await button!.trigger('click')
}

const suggestAndSend = async (wrapper: VueWrapper, count: number) => {
  await clickButton(wrapper, 'Suggest squad')
  await clickButton(wrapper, `Send ${count} selected`)
}

const expectSent = (ids: string[]) =>
  expect(assignResponders).toHaveBeenCalledWith('vault-1', 'incident-1', ids, 'test-token')

const suggestedNames = (wrapper: VueWrapper) =>
  wrapper.findAllComponents(DwellerListRow).map((row) => row.get('h3').text())

describe('RoomIncidentDetail', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    assignResponders.mockReset()
    assignResponders.mockResolvedValue(undefined)
    fetchIncidentTeam.mockReset()
    fetchIncidentTeam.mockResolvedValue(undefined)
    getIncidentTeam.mockReset()
    getIncidentTeam.mockReturnValue([])
    activeIncidents.length = 0
    unloadedTeams.clear()
  })

  it('retries missing teams without sending a squad', async () => {
    unloadedTeams.add('incident-1')
    const wrapper = await mountDetail()
    await clickButton(wrapper, 'Retry')
    expect(fetchIncidentTeam).toHaveBeenCalledTimes(2)
    expect(assignResponders).not.toHaveBeenCalled()
  })

  it('warns about training and totals the selected power before dispatch', async () => {
    const wrapper = await mountDetail({ dwellers: [dweller({ status: 'training' })] })
    await clickButton(wrapper, 'Suggest squad')
    expect(wrapper.text()).toContain('10 POW')
    expect(wrapper.text()).toContain('Training stops for Alice')
    expect(assignResponders).not.toHaveBeenCalled()
  })

  it('anchors care to each defender at the shared health and radiation thresholds', async () => {
    const wrapper = await mountDetail({
      dwellers: [
        [49, 0],
        [50, 0],
        [50, 50],
        [24, 50],
        [51, 49],
      ].map(([health, radiation], i) =>
        dweller({ id: String(i), room_id: 'room-1', radiation, health })
      ),
    })
    const icons = wrapper
      .findAll('.incident-responder')
      .map((slot) =>
        slot
          .findAll('button:not([aria-label^="Open "])')
          .map((button) => button.attributes('aria-label')?.split(' ')[1])
      )
    expect(icons).toEqual([['Stimpak'], [], ['RadAway'], ['Stimpak', 'RadAway'], []])
    expect(wrapper.find('header button').exists()).toBe(false)
  })

  it('lets defenders be sent while the vault door still holds', async () => {
    const start_time = new Date(Date.now() + 20_000).toISOString()
    const wrapper = await mountDetail({ incident: incident({ start_time }), dwellers: [dweller()] })
    expect(wrapper.get('[role="status"]').text()).toContain('The vault door is holding')
    expect(wrapper.text()).toContain('Suggest squad')
  })

  it.each([
    ['a raid still at the vault door', 0, 'raider_attack', ['room-1'], 'left'],
    ['a raid that moved on, left of the lift', 0, 'raider_attack', ['door', 'room-1'], 'right'],
    ['a raid right of the lift', 9, 'raider_attack', ['door', 'room-1'], 'left'],
    ['vermin left of the lift', 0, 'mole_rat_attack', ['room-1'], 'right'],
    ['a fire', 9, 'fire', ['room-1'], 'right'],
  ])('puts %s on the side the grid shows', async (_, x, type, rooms_affected, side) => {
    const wrapper = await mountDetail({
      incident: incident({ type, rooms_affected } as never),
      rooms: [{ id: 'room-1', coordinate_x: x, coordinate_y: 0 }],
    })
    expect(wrapper.getComponent(IncidentScene).props('threatSide')).toBe(side)
  })

  it('loads the empty incident, shows arriving residents and offers only outside help', async () => {
    const wrapper = await mountDetail()
    expect(fetchIncidentTeam).toHaveBeenCalledWith('vault-1', 'incident-1')
    expect(wrapper.text()).toContain('RAIDER ATTACK')
    expect(wrapper.text()).toContain('Threat · 30 / 100')
    expect(wrapper.text()).toContain('No responders in the room')
    const scene = 'section[aria-label="Incident live status"]'
    expect(wrapper.find(scene).exists()).toBe(true)
    expect(wrapper.find('[aria-label="Battle log"]').exists()).toBe(true)

    const resident = dweller({ room_id: 'room-1' })
    await wrapper.setProps({ dwellers: [resident] })
    expect(wrapper.get(scene).text()).toContain('Alice')
    expect(wrapper.text()).not.toContain('RESIDENT')
    expect(suggestedNames(wrapper)).toEqual([])

    await wrapper.setProps({
      dwellers: [resident, dweller({ id: 'd2', first_name: 'Bob' })],
    })
    expect(suggestedNames(wrapper)).toEqual(['Bob Smith'])
    await suggestAndSend(wrapper, 1)
    expectSent(['d2'])
  })

  it('suggests the strongest adults, then sends the reviewed squad', async () => {
    const wrapper = await mountDetail({
      dwellers: [
        dweller({ id: 'd1', first_name: 'Alice', combat_power: 10 }),
        dweller({ id: 'd2', first_name: 'Bob', combat_power: 90 }),
        dweller({ id: 'd3', first_name: 'Cara', combat_power: 50 }),
        dweller({ id: 'd4', first_name: 'Dan', combat_power: 5 }),
      ],
    })

    expect(wrapper.text()).toContain('Suggest squad')
    expect(assignResponders).not.toHaveBeenCalled()
    await clickButton(wrapper, 'Suggest squad')
    // The suggestion stages a selection; nothing is dispatched until confirmed.
    expect(assignResponders).not.toHaveBeenCalled()
    expect(
      wrapper
        .findAll('button:not([role="tab"])')
        .filter((button) => button.text().includes('Selected'))
    ).toHaveLength(3)
    await clickButton(wrapper, 'Send 3 selected')

    expectSent(['d2', 'd3', 'd1'])
  })

  it('trims a confirmed squad when the fight loses slots underneath it', async () => {
    const wrapper = await mountDetail({
      dwellers: [
        dweller({ id: 'd1', first_name: 'Alice', combat_power: 10 }),
        dweller({ id: 'd2', first_name: 'Bob', combat_power: 90 }),
        dweller({ id: 'd3', first_name: 'Cara', combat_power: 50 }),
      ],
    })

    await clickButton(wrapper, 'Suggest squad')
    expect(wrapper.text()).toContain('Send 3 selected')

    // A poll reports four helpers already in the fight, leaving two of six slots: the staged
    // three must shrink rather than ask for a slot the fight no longer has.
    getIncidentTeam.mockReturnValue(['x1', 'x2', 'x3', 'x4'].map(teamMember))
    await wrapper.setProps({
      incident: incident({
        id: 'incident-1',
        progress: { current: 40, target: 100, label: 'Threat' },
      }),
    })
    await flushPromises()

    expect(wrapper.text()).toContain('Send 2 selected')
    await clickButton(wrapper, 'Send 2 selected')

    expectSent(['d2', 'd3'])
  })

  it('stages only the highest-power helpers and clears the selection after sending', async () => {
    const wrapper = await mountDetail({
      dwellers: [
        dweller({ id: 'd1', first_name: 'Alice', combat_power: 10 }),
        dweller({ id: 'd2', first_name: 'Bob', combat_power: 90 }),
      ],
    })

    await clickButton(wrapper, 'Suggest squad')
    // Deselect the weaker of the two suggestions (Bob is first, Alice second).
    const selected = wrapper
      .findAll('button:not([role="tab"])')
      .filter((button) => button.text().includes('Selected'))
    await selected[1].trigger('click')
    await clickButton(wrapper, 'Send 1 selected')

    expectSent(['d2'])
    expect(wrapper.text()).not.toContain('Send 1 selected')
  })

  it('ranks the entire list by unrounded power and then display name without changing the source list', async () => {
    const dwellers = [
      dweller({ id: 'd1', first_name: 'Alice', combat_power: 10.1 }),
      dweller({ id: 'd2', first_name: 'Zed', combat_power: 10.4 }),
      dweller({ id: 'd3', first_name: 'Bob', combat_power: 10.1 }),
      dweller({ id: 'd4', first_name: 'Aaron', last_name: null, combat_power: 10.1 }),
    ]
    const wrapper = await mountDetail({ dwellers })

    expect(suggestedNames(wrapper)).toEqual(['Zed Smith', 'Aaron', 'Alice Smith', 'Bob Smith'])
    expect(dwellers.map((candidate) => candidate.id)).toEqual(['d1', 'd2', 'd3', 'd4'])
    await suggestAndSend(wrapper, 3)
    expectSent(['d2', 'd4', 'd1'])
  })

  it('never re-sends an assigned helper with stale room data and backfills three new candidates', async () => {
    getIncidentTeam.mockReturnValue([teamMember('d1')])
    const assigned = dweller({ first_name: 'Assigned', combat_power: 100 })
    const wrapper = await mountDetail({ dwellers: [assigned] })
    expect(suggestedNames(wrapper)).toEqual([])
    expect(wrapper.text()).not.toContain('Suggest squad')
    expect(assignResponders).not.toHaveBeenCalled()

    await wrapper.setProps({
      dwellers: [
        assigned,
        dweller({ id: 'd2', first_name: 'Bob', combat_power: 90 }),
        dweller({ id: 'd3', first_name: 'Cara', combat_power: 50 }),
        dweller({ id: 'd4', first_name: 'Dan', combat_power: 10 }),
      ],
    })
    expect(suggestedNames(wrapper)).toEqual(['Bob Smith', 'Cara Smith', 'Dan Smith'])
    await suggestAndSend(wrapper, 3)
    expectSent(['d2', 'd3', 'd4'])
  })

  it('excludes responders committed to another live incident but allows completed members', async () => {
    activeIncidents.push(incident({ id: 'incident-2', vault_id: 'vault-1' }))
    getIncidentTeam.mockImplementation((id: string) =>
      id === 'incident-2'
        ? [
            teamMember('d1'),
            { ...teamMember('d2'), status: 'dispatched' },
            { ...teamMember('d3'), status: 'completed' },
          ]
        : []
    )
    const wrapper = await mountDetail({
      dwellers: [
        dweller({ id: 'd1', first_name: 'Assigned', combat_power: 100 }),
        dweller({ id: 'd2', first_name: 'Dispatched', combat_power: 90 }),
        dweller({ id: 'd3', first_name: 'Finished', combat_power: 50 }),
        dweller({ id: 'd4', first_name: 'Free', combat_power: 10 }),
      ],
    })

    expect(suggestedNames(wrapper)).toEqual(['Finished Smith', 'Free Smith'])
    await suggestAndSend(wrapper, 2)
    expectSent(['d3', 'd4'])
  })

  it('excludes dead, away and child dwellers from the send list', async () => {
    const wrapper = await mountDetail({
      dwellers: [
        dweller({ id: 'd1', first_name: 'Away', status: 'exploring' }),
        dweller({ id: 'd2', first_name: 'Gone', status: 'dead' }),
        dweller({ id: 'd3', first_name: 'Child', age_group: 'child' }),
        dweller({ id: 'd4', first_name: 'Hurt', health: 0 }),
      ],
    })

    expect(wrapper.text()).toContain('All available adults are already defending or away.')
  })

  it('lists the free responder and level beside the battle log and sends a manual pick', async () => {
    const wrapper = await mountDetail({ dwellers: [dweller({ level: 9 })] })
    const tabs = wrapper.findAll('[role="tab"]').map((tab) => tab.text())
    expect(tabs).toEqual(['Helpers · 1 free', 'Battle log 0'])
    expect(wrapper.find('[aria-label="Battle log"]').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('Room management is locked')
    expect(wrapper.text()).toContain('· Lv 9')

    await clickButton(wrapper, 'Select')
    await clickButton(wrapper, 'Send 1 selected')
    expectSent(['d1'])
  })

  it('locks controls while loading the team and again while sending the squad', async () => {
    const load = Promise.withResolvers<void>()
    const send = Promise.withResolvers<void>()
    fetchIncidentTeam.mockReturnValueOnce(load.promise)
    assignResponders.mockReturnValueOnce(send.promise)
    const wrapper = await mountDetail(
      {
        dwellers: [
          dweller({ combat_power: 90 }),
          dweller({ id: 'd2', first_name: 'Bob', combat_power: 50 }),
        ],
      },
      false
    )
    const controls = () => wrapper.findAll('button:not([role="tab"])')
    expect(controls()).toHaveLength(0)
    expect(wrapper.text()).toContain('Waiting for incident teams')
    expect(assignResponders).not.toHaveBeenCalled()

    load.resolve()
    await flushPromises()
    expect(controls().some((button) => button.attributes('disabled') === undefined)).toBe(true)
    await suggestAndSend(wrapper, 2)
    expectSent(['d1', 'd2'])
    expect(controls().length).toBeGreaterThan(0)
    expect(controls().every((button) => button.attributes('disabled') !== undefined)).toBe(true)
    await clickButton(wrapper, 'Send 2 selected')
    expect(assignResponders).toHaveBeenCalledOnce()

    send.resolve()
    await flushPromises()
    expect(wrapper.text()).toContain('Suggest squad')
  })

  it.each([
    [
      'an assigned responder',
      { ...teamMember('d1'), origin_room_id: 'origin' },
      ['POW 10', 'HELPER', 'Lv 7', 'Returns to'],
    ],
    ['a dispatched responder', { ...teamMember('d1'), status: 'dispatched' }, ['DISPATCHED']],
  ])('renders %s by name only', async (_label, member, forbidden) => {
    getIncidentTeam.mockReturnValue([member])
    const wrapper = await mountDetail({
      rooms: [{ id: 'origin', name: 'Original Diner' }],
      dwellers: [dweller({ room_id: 'room-1', id: 'd1', first_name: 'Alice', level: 7 })],
    })

    expect(wrapper.text()).toContain('Alice')
    forbidden.forEach((fragment) => expect(wrapper.text()).not.toContain(fragment))
  })

  it('keeps a named placeholder for team members missing from the dweller list', async () => {
    getIncidentTeam.mockReturnValue([teamMember('dweller-unknown-1234')])
    const wrapper = await mountDetail({ dwellers: [] })

    expect(wrapper.text()).toContain('Responder 1')
  })

  it('offers only new helpers for manual selection', async () => {
    getIncidentTeam.mockReturnValue([teamMember('d1')])
    const wrapper = await mountDetail({
      dwellers: [
        dweller({ id: 'd1', first_name: 'Alice', room_id: 'room-1' }),
        dweller({ id: 'd2', first_name: 'Bob', room_id: 'room-2' }),
      ],
    })

    expect(suggestedNames(wrapper)).toEqual(['Bob Smith'])
    await clickButton(wrapper, 'Select')
    await clickButton(wrapper, 'Send 1 selected')

    expectSent(['d2'])
  })

  it('suggests the strongest available defenders outside the current team', async () => {
    getIncidentTeam.mockReturnValue([teamMember('d1')])
    const wrapper = await mountDetail({
      dwellers: [
        dweller({ id: 'd1', first_name: 'Alice', room_id: 'room-1', combat_power: 10 }),
        dweller({ id: 'd2', first_name: 'Bob', room_id: 'room-2', combat_power: 90 }),
        dweller({ id: 'd3', first_name: 'Cara', room_id: 'room-2', combat_power: 50 }),
      ],
    })

    expect(suggestedNames(wrapper)).toEqual(['Bob Smith', 'Cara Smith'])
    await suggestAndSend(wrapper, 2)

    expectSent(['d2', 'd3'])
  })

  it('suggests only the strongest for the last place and blocks sending once it fills', async () => {
    const team = ['d1', 'd2', 'd3', 'd4', 'd5'].map(teamMember)
    getIncidentTeam.mockReturnValue(team)
    const gus = dweller({ id: 'd7', first_name: 'Gus', combat_power: 80 })
    const wrapper = await mountDetail({
      dwellers: [
        dweller({ id: 'd6', first_name: 'Fay', combat_power: 90 }),
        gus,
        dweller({ id: 'd8', first_name: 'Hal', combat_power: 70 }),
      ],
    })
    await suggestAndSend(wrapper, 1)
    expectSent(['d6'])

    getIncidentTeam.mockReturnValue([...team, teamMember('d6')])
    await wrapper.setProps({ incident: incident(), dwellers: [gus] })
    await flushPromises()
    const suggest = wrapper.findAll('button').find((button) => button.text() === 'Suggest squad')
    expect(suggest?.attributes('disabled')).toBeDefined()
    await suggest!.trigger('click')
    expect(wrapper.text()).not.toContain('selected')
    expect(assignResponders).toHaveBeenCalledOnce()
  })

  it.each(['incident-1', 'incident-2'])(
    'waits for an unknown team (%s) and recovers after a successful poll',
    async (unknownTeamId) => {
      activeIncidents.push(incident({ id: 'incident-2', vault_id: 'vault-1' }))
      unloadedTeams.add(unknownTeamId)
      // The store resolves a failed fetch without inserting a team cache entry.
      const wrapper = await mountDetail({ dwellers: [dweller()] })

      expect(wrapper.findAllComponents(DwellerListRow)).toHaveLength(0)
      expect(wrapper.findAll('button:not([role="tab"])').map((button) => button.text())).toEqual([
        'Retry',
      ])
      expect(wrapper.text()).toContain('Waiting for incident teams')
      expect(wrapper.text()).not.toContain('All available adults')
      expect(assignResponders).not.toHaveBeenCalled()

      // A confirmed empty team is usable; the reactive store cache enables sending.
      unloadedTeams.delete(unknownTeamId)
      await flushPromises()

      expect(wrapper.findAllComponents(DwellerListRow)).toHaveLength(1)
      expect(wrapper.text()).not.toContain('Waiting for incident teams')
      await suggestAndSend(wrapper, 1)
      expectSent(['d1'])
    }
  )

  it('does not wait for an unknown team in another vault', async () => {
    activeIncidents.push(incident({ id: 'incident-2', vault_id: 'vault-2' }))
    unloadedTeams.add('incident-2')
    const wrapper = await mountDetail({ dwellers: [dweller()] })

    expect(wrapper.text()).not.toContain('Waiting for incident teams')
    await suggestAndSend(wrapper, 1)
    expectSent(['d1'])
  })

  it.each([
    ['no rounds yet', [], true],
    ['a fought round', [{ id: 'e1', kind: 'round', message: 'Trade fire.', data: null }], false],
    [
      'a containment event',
      [{ id: 'e1', kind: 'containment', message: 'Foam spreads.', data: null }],
      false,
    ],
  ])('handles the pending-round hint for %s', async (_label, events, pending) => {
    getIncidentTeam.mockReturnValue([teamMember('d1')])
    const wrapper = await mountDetail({
      dwellers: [dweller({ room_id: 'room-1', id: 'd1', first_name: 'Alice' })],
      incident: incident({ events }),
    })

    expect(wrapper.text().includes('Waiting for the first round.')).toBe(pending)
  })

  it('shows status, posting and proximity in list order, then suggests by combat power', async () => {
    const rooms = [
      {
        id: 'room-1',
        name: 'Incident room',
        coordinate_x: 0,
        coordinate_y: 1,
        size: 3,
        size_min: 3,
      },
      { id: 'near', name: 'Diner', coordinate_x: 3, coordinate_y: 1, size: 3, size_min: 3 },
      {
        id: 'middle',
        name: 'Water Treatment',
        coordinate_x: 6,
        coordinate_y: 1,
        size: 3,
        size_min: 3,
      },
      {
        id: 'far',
        name: 'Power Generator',
        coordinate_x: 24,
        coordinate_y: 4,
        size: 3,
        size_min: 3,
      },
    ]
    const wrapper = await mountDetail({
      rooms,
      dwellers: [
        dweller({
          id: 'far',
          first_name: 'Strong',
          room_id: 'far',
          status: 'working',
          combat_power: 100,
        }),
        dweller({
          id: 'near-worker',
          first_name: 'Worker',
          room_id: 'near',
          status: 'working',
          combat_power: 50,
        }),
        dweller({
          id: 'near-idle',
          first_name: 'Idle',
          room_id: 'near',
          status: 'idle',
          combat_power: 10,
        }),
        dweller({
          id: 'middle',
          first_name: 'Middle',
          room_id: 'middle',
          status: 'working',
          combat_power: 30,
        }),
      ],
    })
    expect(suggestedNames(wrapper)).toEqual([
      'Idle Smith',
      'Worker Smith',
      'Middle Smith',
      'Strong Smith',
    ])
    const worker = wrapper.findAllComponents(DwellerListRow)[1]
    expect(worker.text()).toContain('Working')
    expect(worker.text()).toContain('Diner')
    expect(worker.text()).toContain('Same floor')
    expect(worker.text()).toContain('90/100')
    await suggestAndSend(wrapper, 3)
    expectSent(['far', 'near-worker', 'middle'])
  })

  it('keeps other-room residents and Arena fighters out of the helper list', async () => {
    activeIncidents.push(incident({ id: 'other', vault_id: 'vault-1', room_id: 'room-2' }))
    const wrapper = await mountDetail({
      dwellers: [
        dweller({ id: 'resident', room_id: 'room-2', status: 'working' }),
        dweller({ id: 'arena', room_id: 'arena', status: 'fighting' }),
        dweller({ id: 'free', first_name: 'Free', room_id: null, status: 'idle' }),
      ],
    })
    expect(suggestedNames(wrapper)).toEqual(['Free Smith'])
    expect(wrapper.text()).toContain('Unassigned')
  })
})
