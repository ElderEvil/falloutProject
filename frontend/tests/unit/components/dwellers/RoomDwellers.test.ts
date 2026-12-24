import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createAxiosMock } from '../../helpers/mocks'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { defineComponent, nextTick, reactive, ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import RoomDwellers from '@/modules/dwellers/components/RoomDwellers.vue'
import VaultActor from '@/modules/dwellers/components/VaultActor.vue'
import { useRelationshipStore } from '@/modules/social/stores/relationship'
import { AMBIENT_LINES } from '@/modules/social/models/ambient'
import type { Relationship } from '@/modules/social/models/relationship'
import { useDwellerFilterStore } from '@/modules/dwellers/stores/dwellerFilter'
import { makeDweller } from '../../helpers/dwellerFixtures'
import { useRoomStore } from '@/modules/rooms/stores/room'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { vaultMotion } from '@/modules/dwellers/composables/useDwellerTravel'
import { TooltipProvider } from '@/core/components/ui/tooltip'
import axios from '@/core/plugins/axios'
import { useDwellerTapMove } from '@/modules/dwellers/composables/useDwellerTapMove'

vi.mock('@/core/plugins/axios', () => createAxiosMock())

vi.mock('@iconify/vue/offline', () => ({
  Icon: {
    name: 'Icon',
    props: ['icon'],
    template: '<span :data-icon="icon" />',
  },
}))

enableAutoUnmount(afterEach)

afterEach(() => {
  useDwellerTapMove().clear()
})

const touchClick = (element: Element) => {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })
  Object.defineProperty(event, 'pointerType', { value: 'touch' })
  element.dispatchEvent(event)
}

const alice = makeDweller({
  id: 'd1',
  room_id: 'r1',
  first_name: 'Alice',
  last_name: 'Smith',
  level: 3,
  apprentice_stat: null,
})

const bob = {
  ...alice,
  id: 'd2',
  room_id: 'r2',
  first_name: 'Bob',
  last_name: 'Jones',
}

function setFilteredDwellers(dwellers: Array<Record<string, unknown>>) {
  useDwellerFilterStore().dwellers = dwellers as never
}

const ambientRelationship = (overrides: Partial<Relationship> = {}): Relationship => ({
  id: 'rel-1',
  dweller_1_id: 'd1',
  dweller_2_id: 'd2',
  relationship_type: 'friend',
  affinity: 40,
  shares_room: true,
  ambient_kind: 'bonding',
  ...overrides,
})

/** Put a pair in the relationship store the component already reads. */
function setRelationships(rows: Relationship[]) {
  useRelationshipStore().relationships = rows
}

const mountDwellers = () =>
  mount(
    defineComponent({
      components: { RoomDwellers, TooltipProvider },
      template:
        '<TooltipProvider :delay-duration="0"><RoomDwellers room-id="r1" /></TooltipProvider>',
    }),
    { attachTo: document.body }
  )

beforeEach(() => {
  setActivePinia(createPinia())
  setFilteredDwellers([alice])
})

it('selects a dweller on tap for touch assignment', async () => {
  const wrapper = mountDwellers()

  touchClick(wrapper.get('.dweller-avatar').element)
  await nextTick()

  expect(wrapper.find('.dweller-avatar--selected').exists()).toBe(true)
})

it('shows dweller details in an app tooltip on keyboard focus without a browser title', async () => {
  const wrapper = mountDwellers()
  const avatar = wrapper.get('.dweller-avatar')
  expect(avatar.attributes('title')).toBeUndefined()
  await avatar.trigger('focus')
  await vi.waitFor(() =>
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain('Alice Smith (Lv3)')
  )
  expect(avatar.attributes('draggable')).toBe('true')
})

it.each([
  ['an equipped pet with an image', '/static/pets/dogmeat.webp'],
  ['an equipped pet without an image', null],
] as const)('marks %s on the avatar and in the tooltip', async (_name, image_url) => {
  setFilteredDwellers([{ ...alice, pet: { id: 'pet-1', name: 'Dogmeat', image_url } }])

  const wrapper = mountDwellers()
  const avatar = wrapper.get('.dweller-avatar')
  expect(avatar.attributes('role')).toBe('group')
  expect(avatar.attributes('aria-label')).toBe('Alice Smith (Lv3), pet Dogmeat')
  expect(avatar.find('.dweller-pet-fallback').exists()).toBe(image_url === null)
  expect(avatar.find('.dweller-pet img').exists()).toBe(image_url !== null)
  if (image_url !== null) {
    expect(avatar.get('.dweller-pet img').attributes('src')).toContain('dogmeat.webp')
  }

  await avatar.trigger('focus')
  await vi.waitFor(() =>
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain('Pet Dogmeat')
  )
})

it('orders workers before apprentices and marks the apprentice avatar', () => {
  setFilteredDwellers([
    {
      ...alice,
      id: 'a1',
      first_name: 'Ash',
      last_name: 'Apprentice',
      level: 2,
      apprentice_stat: 'strength',
    },
    alice,
  ])

  const wrapper = mountDwellers()
  const avatars = wrapper.findAll('.dweller-avatar')

  expect(avatars[0].attributes('aria-label')).toContain('Alice Smith (Lv3)')
  expect(avatars[1].attributes('aria-label')).toContain(
    'Ash Apprentice (Lv2), apprentice in Strength'
  )
  expect(avatars[0].attributes('class')).not.toContain('dweller-avatar--apprentice')
  expect(avatars[1].attributes('class')).toContain('dweller-avatar--apprentice')
  expect(avatars[0].find('.apprentice-badge').exists()).toBe(false)
  expect(avatars[1].find('.apprentice-badge').exists()).toBe(true)
})

it('carries the drag-source anchor only on a dweller that can depart', () => {
  setFilteredDwellers([
    { ...alice, id: 'kid', first_name: 'Kid', age_group: 'child' },
    { ...alice, id: 'hurt', first_name: 'Hurt', health: 0 },
    { ...alice, id: 'away', first_name: 'Away', status: 'exploring' },
    { ...alice, id: 'elder', first_name: 'Elder', age_group: 'elder' },
  ])

  const wrapper = mountDwellers()
  const anchorFor = (name: string) =>
    wrapper
      .findAll('.dweller-avatar')
      .find((avatar) => avatar.attributes('aria-label')?.startsWith(name))
      ?.attributes('data-onboarding')

  // The guide asks for a healthy adult, so the spotlight must not land on a child,
  // a wounded dweller or one already away.
  expect(anchorFor('Kid')).toBeUndefined()
  expect(anchorFor('Hurt')).toBeUndefined()
  expect(anchorFor('Away')).toBeUndefined()
  expect(anchorFor('Elder')).toBe('dweller-drag-source')
})

it('keeps the worker visible while a build refresh reloads the filtered page', async () => {
  const filter = useDwellerFilterStore()
  const roomStore = useRoomStore()
  useVaultStore().activeVaultId = 'vault-1'
  useAuthStore().token = 'test-token'
  filter.allDwellers = []
  filter.allDwellersLoadedVaultId = null
  setFilteredDwellers([alice])

  const wrapper = mountDwellers()
  expect(wrapper.findAll('.dweller-avatar')).toHaveLength(1)

  let resolveRoster!: () => void
  const rosterSpy = vi.spyOn(filter, 'fetchAllDwellers').mockReturnValueOnce(
    new Promise<void>((resolve) => {
      resolveRoster = resolve
    })
  )
  const filteredSpy = vi.spyOn(filter, 'fetchWithCurrentFilters').mockImplementation(async () => {
    setFilteredDwellers([bob])
  })
  vi.mocked(axios.post).mockResolvedValueOnce({ data: [] })
  // Preload the dweller barrel: the room store reaches it through a lazy import.
  await import('@/modules/dwellers/stores/dweller')

  const refresh = roomStore.remodelRoom('r1')
  await flushPromises()
  expect(rosterSpy).toHaveBeenCalledWith('vault-1', false, true)
  expect(filteredSpy).not.toHaveBeenCalled()
  expect(wrapper.findAll('.dweller-avatar')).toHaveLength(1)
  expect(wrapper.get('.dweller-avatar').attributes('aria-label')).toContain('Alice Smith')

  filter.allDwellers = [alice, bob] as never
  filter.allDwellersLoadedVaultId = 'vault-1'
  resolveRoster()
  await refresh
  await nextTick()

  expect(filteredSpy).toHaveBeenCalledWith('vault-1')
  expect(wrapper.findAll('.dweller-avatar')).toHaveLength(1)
  expect(wrapper.get('.dweller-avatar').attributes('aria-label')).toContain('Alice Smith')
})

it("keeps social copy off the room card: that is the room detail's job", () => {
  setFilteredDwellers([alice, { ...alice, id: 'd2', first_name: 'Bob' }])
  setRelationships([ambientRelationship()])

  const wrapper = mountDwellers()

  expect(wrapper.findAll('.dweller-avatar')).toHaveLength(2)
  expect(AMBIENT_LINES.bonding.some((line) => wrapper.text().includes(line))).toBe(false)
})

it('ignores a roster loaded for a different vault', () => {
  const filter = useDwellerFilterStore()
  filter.allDwellers = [alice] as never
  filter.allDwellersLoadedVaultId = 'vault-1'
  useVaultStore().activeVaultId = 'vault-2'
  setFilteredDwellers([])

  const wrapper = mountDwellers()

  expect(wrapper.find('.dweller-avatar').exists()).toBe(false)
})

it('lets dwellers wander their room only when the living vault is on', () => {
  setFilteredDwellers([alice, { ...alice, id: 'd2', first_name: 'Bob' }])
  localStorage.setItem('visual-effects:living-vault-choice', 'false')
  expect(mountDwellers().find('.room-dwellers--living').exists()).toBe(false)

  localStorage.setItem('visual-effects:living-vault-choice', 'true')
  const wrapper = mountDwellers()
  localStorage.removeItem('visual-effects:living-vault-choice')

  expect(wrapper.find('.room-dwellers--living').exists()).toBe(true)
  // Each dweller walks its own seeded span and rhythm, so the room never marches in step.
  const [first, second] = wrapper.findAll('.dweller-avatar').map((a) => a.attributes('style'))
  expect(first).toContain('--wander-span')
  expect(first).not.toBe(second)
})

it('passes room tier, size and worker slot for the room work clip', () => {
  localStorage.setItem('visual-effects:living-vault-choice', 'true')
  setFilteredDwellers([
    { ...alice, id: 'w1', first_name: 'Ada', level: 10, status: 'working' },
    { ...alice, id: 'w2', first_name: 'Grace', level: 5, status: 'working' },
  ])
  const wrapper = mount(
    defineComponent({
      components: { RoomDwellers, TooltipProvider },
      template: `<TooltipProvider><RoomDwellers room-id="r1" :room="{name:'Diner',category:'production',ability:'agility',tier:2,size:6}" /></TooltipProvider>`,
    })
  )
  localStorage.removeItem('visual-effects:living-vault-choice')
  const actors = wrapper.findAllComponents(VaultActor)
  expect(actors[0].props('roomTier')).toBe(2)
  expect(actors[0].props('roomSize')).toBe(6)
  expect(actors[0].props('roomSlot')).toBe(0)
  expect(actors[1].props('roomSlot')).toBe(1)
})

it.each([
  ['Theme workshop', "{name:'Theme workshop',category:'theme'}"],
  ['Barbershop', "{name:'Barbershop',category:'Misc.',ability:'Charisma'}"],
])('assigns %s work to the crafting activity', (_, room) => {
  localStorage.setItem('visual-effects:living-vault-choice', 'true')
  setFilteredDwellers([{ ...alice, status: 'working' }])
  const wrapper = mount(
    defineComponent({
      components: { RoomDwellers, TooltipProvider },
      template: `<TooltipProvider><RoomDwellers room-id="r1" :room="${room}" /></TooltipProvider>`,
    })
  )
  localStorage.removeItem('visual-effects:living-vault-choice')
  expect(wrapper.get('[data-activity]').attributes('data-activity')).toBe('glint')
})

it('assigns storage work to a capacity room with Endurance', () => {
  localStorage.setItem('visual-effects:living-vault-choice', 'true')
  setFilteredDwellers([{ ...alice, status: 'working' }])
  const wrapper = mount(
    defineComponent({
      components: { RoomDwellers, TooltipProvider },
      template: `<TooltipProvider><RoomDwellers room-id="r1" :room="{name:'Storage room',category:'capacity',ability:'endurance'}" /></TooltipProvider>`,
    })
  )
  localStorage.removeItem('visual-effects:living-vault-choice')
  expect(wrapper.get('[data-activity]').attributes('data-activity')).toBe('glint')
})

it('passes room and status props to the rig for work and condition clips', () => {
  localStorage.setItem('visual-effects:living-vault-choice', 'true')
  setFilteredDwellers([
    {
      ...alice,
      rarity: 'common',
      age_group: 'adult',
      gender: 'female',
      health: 80,
      max_health: 100,
      radiation: 10,
      happiness: 90,
      is_pregnant: true,
      outfit_name: 'Combat armor',
    },
  ])
  const wrapper = mount(
    defineComponent({
      components: { RoomDwellers, TooltipProvider },
      template:
        '<TooltipProvider :delay-duration="0"><RoomDwellers room-id="r1" :room="{ name: \'Science Lab\', category: \'production\', ability: \'intelligence\' }" /></TooltipProvider>',
    }),
    { attachTo: document.body }
  )
  localStorage.removeItem('visual-effects:living-vault-choice')

  const actor = wrapper.findComponent(VaultActor)
  expect(actor.props('roomName')).toBe('Science Lab')
  expect(actor.props('health')).toBe(80)
  expect(actor.props('maxHealth')).toBe(100)
  expect(actor.props('radiation')).toBe(10)
  expect(actor.props('happiness')).toBe(90)
  expect(actor.props('pregnant')).toBe(true)
  expect(actor.props('outfit')).toBe('Combat armor')
})

it('keeps an equipped weapon out of sight in a peaceful room', () => {
  localStorage.setItem('visual-effects:living-vault-choice', 'true')
  setFilteredDwellers([
    {
      ...alice,
      weapon_type: 'melee',
      weapon_subtype: 'blunt',
      weapon_family: 'baseball bat',
    },
  ])
  const wrapper = mount(
    defineComponent({
      components: { RoomDwellers, TooltipProvider },
      template:
        '<TooltipProvider :delay-duration="0"><RoomDwellers room-id="r1" :room="{ name: \'Living Quarters\', category: \'capacity\', ability: \'charisma\' }" /></TooltipProvider>',
    }),
    { attachTo: document.body }
  )
  localStorage.removeItem('visual-effects:living-vault-choice')
  expect(wrapper.findComponent(VaultActor).props('weapon')).toBeUndefined()
  wrapper.unmount()
})

it('wraps the portrait and pet in one facing wrapper and paces room strides', () => {
  localStorage.setItem('visual-effects:living-vault-choice', 'true')
  setFilteredDwellers([
    {
      ...alice,
      rarity: 'legendary',
      age_group: 'adult',
      first_name: 'Sarah',
      last_name: 'Lyons',
      pet: { id: 'dog', name: 'Dogmeat', image_url: null },
    },
  ])
  const wrapper = mountDwellers()
  localStorage.removeItem('visual-effects:living-vault-choice')

  const avatar = wrapper.get('[data-dweller-id="d1"]')
  const figure = avatar.get('.dweller-figure')
  expect(figure.find('canvas[data-pet="dog"]').exists()).toBe(true)
  const style = avatar.attributes('style')
  const stride = Number(/--wander-stride:\s*([\d.]+)/.exec(style)?.[1])
  const duration = Number(/--wander-duration:\s*([\d.]+)s/.exec(style)?.[1])
  expect(stride).toBeGreaterThan(0)
  expect(stride).toBeLessThanOrEqual(0.9)
  expect(duration).toBeGreaterThanOrEqual(4)
  expect(duration).toBeLessThanOrEqual(6.4)
})

it('paces a four-pixel shuffle to match the available travel', async ({ onTestFinished }) => {
  onTestFinished(() => {
    vi.restoreAllMocks()
  })
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(66)
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(46)
  vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockReturnValue(10)
  setFilteredDwellers([alice])
  const wrapper = mountDwellers()
  await flushPromises()
  const { style } = wrapper.get<HTMLElement>('.dweller-avatar').element
  const duration = parseFloat(style.getPropertyValue('--wander-duration'))
  expect(Math.abs(parseFloat(style.getPropertyValue('--wander-span')))).toBe(4)
  expect(Number(style.getPropertyValue('--wander-stride'))).toBeCloseTo(
    4 / (duration * 0.2 * 55),
    2
  )
})

it('pulls the pet anchor inward and stills the stride when a narrow room has no spare margin', async () => {
  localStorage.setItem('visual-effects:living-vault-choice', 'true')
  setFilteredDwellers([
    { ...alice, id: 'd1', first_name: 'Lou' },
    {
      ...alice,
      id: 'd2',
      first_name: 'Piper',
      rarity: 'legendary',
      age_group: 'adult',
      pet: { id: 'dog', name: 'Dogmeat', image_url: null },
    },
  ])
  const metrics = {
    clientWidth: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth'),
    offsetWidth: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth'),
    offsetLeft: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetLeft'),
  }
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get() {
      return this.matches('.room-dwellers') ? 162 : 0
    },
  })
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get() {
      return this.matches('.dweller-avatar') ? 46 : 0
    },
  })
  Object.defineProperty(HTMLElement.prototype, 'offsetLeft', {
    configurable: true,
    get() {
      return this.dataset.dwellerId === 'd2' ? 91 : 24
    },
  })
  try {
    const wrapper = mountDwellers()
    await flushPromises()
    await nextTick()
    localStorage.removeItem('visual-effects:living-vault-choice')

    const [, piper] = wrapper.findAll('.dweller-avatar')
    expect(piper!.attributes('style')).toContain('--wander-span: 0px')
    expect(piper!.attributes('style')).toContain('--wander-stride: 0.00')
    const anchor = Number(/--pet-anchor:\s*([\d.]+)%/.exec(piper!.attributes('style')!)?.[1])
    expect(anchor).toBeGreaterThan(0)
    expect(anchor).toBeLessThan(62)
  } finally {
    localStorage.removeItem('visual-effects:living-vault-choice')
    for (const [name, descriptor] of Object.entries(metrics)) {
      if (descriptor) Object.defineProperty(HTMLElement.prototype, name, descriptor)
      else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[name]
    }
  }
})

it('keeps the same thumbnail and anchors the whole living figure to the floor', async () => {
  const thumbnail_url = '/static/dweller_thumbnails/base/standing.webp'
  setFilteredDwellers([{ ...alice, thumbnail_url }])
  localStorage.setItem('visual-effects:living-vault-choice', 'false')
  const original = mountDwellers().get('img').element
  expect(original.style.objectPosition).toBe('center top')
  expect(original.style.objectFit).toBe('')

  localStorage.removeItem('visual-effects:living-vault-choice')
  const avatar = mountDwellers().get('[data-dweller-id="d1"]')
  const image = avatar.get('img').element
  expect(image.src).toBe(original.src)
  expect(image.style.objectPosition).toBe('center bottom')
  expect(image.style.objectFit).toBe('contain')
  expect(avatar.text()).toContain('3')
  await avatar.trigger('keydown.enter')
  expect(useDwellerTapMove().selected.value?.id).toBe('d1')
})

const mountRoom = (props: Record<string, unknown>) =>
  mount(
    defineComponent({
      components: { RoomDwellers, TooltipProvider },
      setup: () => ({ props }),
      template:
        '<TooltipProvider :delay-duration="0"><RoomDwellers room-id="r1" v-bind="props" /></TooltipProvider>',
    }),
    { attachTo: document.body }
  )
const raid = {
  id: 'i1',
  type: 'raider_attack',
  room_id: 'r1',
  status: 'active',
  difficulty: 6,
  progress: { current: 0, target: 90, label: '' },
  rooms_affected: [],
  enemies_defeated: 0,
  unclaimed_loot: [],
}

it('drops work to face an incident in the room, and only while it is being fought', () => {
  setFilteredDwellers([alice])
  const room = mountRoom({ incident: raid, roomX: 0, shaftX: 6 })
  const band = room.get('.room-dwellers')
  expect(band.attributes('data-scene')).toBe('fight')
  expect(band.attributes('style')).toContain('--threat-face: 1')
  expect(room.find('[data-activity]').exists()).toBe(false)
  expect(room.findAll('.invader')).toHaveLength(2)
  expect(room.findAll('.invader canvas[data-raider]')).toHaveLength(2)

  // A fire next door only warms the room: nobody stops working.
  const nearby = mountRoom({
    incident: { ...raid, type: 'fire', room_id: 'r2', rooms_affected: ['r1'] },
  })
  expect(nearby.get('.room-dwellers').attributes('data-scene')).toBeUndefined()
})

it('panics without a weapon during a raid when a pregnant resident cannot fight', () => {
  setFilteredDwellers([{ ...alice, is_pregnant: true, weapon_type: 'gun' }])
  const room = mountRoom({ incident: raid, roomX: 0, shaftX: 6 })
  const actor = room.get('.dweller-avatar').getComponent(VaultActor)
  expect(actor.props('clip')).toBe('incidentPregnantRun')
  expect(actor.props('weapon')).toBeUndefined()
})

it('draws an armed defender weapon as room combat opens', () => {
  setFilteredDwellers([{ ...alice, weapon_type: 'gun' }])
  const room = mountRoom({ incident: raid, roomX: 0, shaftX: 6 })
  const actor = room.get('.dweller-avatar').getComponent(VaultActor)
  expect(actor.props('clip')).toBe('incidentUnsheathe')
  expect(actor.props('weapon')).toBe('pistol')
})

it.each(['child', 'teen'] as const)(
  'panics without a weapon during a raid when a %s resident cannot fight',
  (age_group) => {
    setFilteredDwellers([{ ...alice, age_group, weapon_type: 'gun' }])
    const room = mountRoom({ incident: raid, roomX: 0, shaftX: 6 })
    const actor = room.get('.dweller-avatar').getComponent(VaultActor)
    expect(actor.props('clip')).toBe('incidentChildRun')
    expect(room.find('[data-defender]').exists()).toBe(false)
    expect(actor.props('facing')).toBe('left')
    expect(actor.props('weapon')).toBeUndefined()
  }
)

it('ranks only living adults when a mixed room defends against a raid', () => {
  setFilteredDwellers([
    { ...alice, id: 'teen', age_group: 'teen' },
    { ...alice, id: 'dead', status: 'dead' },
    { ...alice, id: 'fallen', health: 0 },
    alice,
  ])
  const room = mountRoom({ incident: raid, roomX: 0, shaftX: 6 })
  expect(room.findAll('[data-defender]')).toHaveLength(1)
  expect(room.get('[data-defender="0"]').attributes('data-dweller-id')).toBe(alice.id)
  expect(room.getComponent({ name: 'RoomIncidentLife' }).props('defenders')).toBe(1)
})

it('panics youth during fire instead of extinguishing and keeps adults on the hose', () => {
  setFilteredDwellers([
    { ...alice, id: 'd1', age_group: 'child' },
    {
      ...alice,
      id: 'd2',
      first_name: 'Bob',
      last_name: 'Jones',
      age_group: 'adult',
      weapon_type: 'gun',
    },
  ])
  const room = mountRoom({
    incident: {
      ...raid,
      type: 'fire',
      progress: { current: 0, target: 100, label: 'Containment' },
    },
    roomX: 0,
    shaftX: 6,
  })
  const youth = room.get('[data-dweller-id="d1"]').getComponent(VaultActor)
  const adult = room.get('[data-dweller-id="d2"]').getComponent(VaultActor)
  expect(youth.props('clip')).toBe('incidentChildRun')
  expect(youth.props('weapon')).toBeUndefined()
  expect(adult.props('clip')).toBe('extinguish')
  expect(adult.props('weapon')).toBeUndefined()
})

it('holds the death pose without a weapon for a dead resident', () => {
  setFilteredDwellers([
    {
      ...alice,
      rarity: 'common',
      age_group: 'adult',
      status: 'dead',
      health: 0,
      weapon_type: 'gun',
    },
  ])
  const room = mountRoom({
    room: { name: 'Diner', category: 'production', ability: 'agility' },
  })
  const actor = room.get('.dweller-avatar').getComponent(VaultActor)
  expect(actor.props('clip')).toBe('deathWasteland')
  expect(actor.props('weapon')).toBeUndefined()
})

it('cancels a shot when the front raider falls before contact', async () => {
  vi.useFakeTimers()
  try {
    const props = reactive({ incident: { ...raid } })
    const room = mountRoom(props)
    const layer = room.get('canvas.room-effects').element as HTMLCanvasElement
    vi.spyOn(layer, 'getContext').mockReturnValue(null)
    const measure = vi.spyOn(layer, 'getBoundingClientRect')
    await vi.advanceTimersByTimeAsync(1056)
    expect(measure).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(64)
    expect(measure).toHaveBeenCalledOnce()
    props.incident.progress = { ...raid.progress, current: 45 }
    await nextTick()
    expect(room.findAll('.invader.down')).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(160)
    expect(room.get('.invader:not(.down)').getComponent(VaultActor).props('clip')).not.toBe('hit')
  } finally {
    vi.useRealTimers()
  }
})

it('fells invaders as the fight is won', () => {
  setFilteredDwellers([alice])
  const room = mountRoom({
    incident: { ...raid, progress: { current: 45, target: 90, label: '' } },
  })
  expect(room.findAll('.invader.down')).toHaveLength(1)
})

it('cheers briefly after a win and keeps loot glinting until it is collected', async () => {
  vi.useFakeTimers()
  setFilteredDwellers([alice])
  const props = reactive<Record<string, unknown>>({ incident: raid, aftermath: null })
  const room = mountRoom(props)
  const band = () => room.get('.room-dwellers')

  props.incident = null
  props.aftermath = {
    incidentId: 'i1',
    outcome: 'victory',
    unclaimed: [{ item_type: 'junk', name: 'Scrap' }],
  }
  await nextTick()
  expect(band().attributes('data-scene')).toBe('victory')
  expect(room.find('.loot-glint').exists()).toBe(true)

  vi.advanceTimersByTime(1600)
  await nextTick()
  expect(band().attributes('data-scene')).toBeUndefined()
  expect(room.find('.loot-glint').exists()).toBe(true)

  props.aftermath = null
  await nextTick()
  expect(room.find('.loot-glint').exists()).toBe(false)
  vi.useRealTimers()
})

it('plays a level-up beat once when a resident levels and then returns to work', async () => {
  vi.useFakeTimers()
  try {
    localStorage.setItem('visual-effects:living-vault-choice', 'true')
    setFilteredDwellers([alice])
    const room = mountRoom({
      room: { name: 'Science Lab', category: 'production', ability: 'intelligence' },
    })
    const actor = () => room.getComponent(VaultActor)
    expect(actor().props('clip')).toBeUndefined()

    setFilteredDwellers([{ ...alice, level: 4 }])
    await nextTick()
    expect(actor().props('clip')).toBe('levelUp')
    const play = () =>
      (room.get('.dweller-avatar').element as HTMLElement).style.getPropertyValue('--play')
    expect(play()).toBe('paused')

    vi.advanceTimersByTime(1599)
    await nextTick()
    expect(actor().props('clip')).toBe('levelUp')
    vi.advanceTimersByTime(1)
    await nextTick()
    expect(actor().props('clip')).toBeUndefined()
    expect(play()).toBe('running')
  } finally {
    vi.useRealTimers()
    localStorage.removeItem('visual-effects:living-vault-choice')
  }
})

it('does not replay a level-up beat for a resident who joins at a higher level', async () => {
  vi.useFakeTimers()
  try {
    localStorage.setItem('visual-effects:living-vault-choice', 'true')
    setFilteredDwellers([alice])
    const room = mountRoom({
      room: { name: 'Science Lab', category: 'production', ability: 'intelligence' },
    })

    setFilteredDwellers([alice, { ...bob, room_id: 'r1', level: 12 }])
    await nextTick()
    for (const actor of room.findAllComponents(VaultActor)) {
      expect(actor.props('clip')).toBeUndefined()
    }
  } finally {
    vi.useRealTimers()
    localStorage.removeItem('visual-effects:living-vault-choice')
  }
})

it.each([
  ['success', 'nukaRush', 3600],
  ['failure', 'awkward', 1400],
] as const)('plays the %s room rush beat for its residents', async (outcome, clip, duration) => {
  vi.useFakeTimers()
  try {
    localStorage.setItem('visual-effects:living-vault-choice', 'true')
    setFilteredDwellers([alice])
    const props = reactive<Record<string, unknown>>({ rushed: false, rushOutcome: null })
    const room = mountRoom(props)
    const actor = () => room.getComponent(VaultActor)
    expect(actor().props('clip')).toBeUndefined()

    props.rushed = true
    props.rushOutcome = outcome
    await nextTick()
    expect(actor().props('clip')).toBe(clip)

    vi.advanceTimersByTime(duration - 1)
    await nextTick()
    expect(actor().props('clip')).toBe(clip)
    vi.advanceTimersByTime(1)
    await nextTick()
    expect(actor().props('clip')).toBeUndefined()
  } finally {
    vi.useRealTimers()
    localStorage.removeItem('visual-effects:living-vault-choice')
  }
})

it('keeps the static portrait fallback when a room event fires with Living Vault off', async () => {
  localStorage.setItem('visual-effects:living-vault-choice', 'false')
  setFilteredDwellers([
    { ...alice, thumbnail_url: '/static/dweller_thumbnails/base/standing.webp' },
  ])
  const props = reactive<Record<string, unknown>>({ rushed: false, rushOutcome: null })
  try {
    const room = mountRoom(props)
    props.rushed = true
    props.rushOutcome = 'success'
    await nextTick()
    expect(room.find('canvas').exists()).toBe(false)
    expect(room.find('.dweller-avatar img').exists()).toBe(true)
  } finally {
    localStorage.removeItem('visual-effects:living-vault-choice')
  }
})

it('marks a dweller whose request to leave is still open until it is answered', async () => {
  const leavingIds = ref<ReadonlySet<string>>(new Set(['d1']))
  const wrapper = mount(
    defineComponent({
      components: { RoomDwellers, TooltipProvider },
      template: '<TooltipProvider><RoomDwellers room-id="r1" /></TooltipProvider>',
    }),
    {
      attachTo: document.body,
      global: {
        provide: {
          [vaultMotion as symbol]: {
            enabled: ref(true),
            paused: ref(false),
            speed: ref(1),
            leavingIds,
          },
        },
      },
    }
  )
  const ambient = () => wrapper.get('[data-dweller-id="d1"]').attributes('data-ambient')
  expect(ambient()).toBe('leaving')
  leavingIds.value = new Set()
  await nextTick()
  expect(ambient()).toBeUndefined()
})
