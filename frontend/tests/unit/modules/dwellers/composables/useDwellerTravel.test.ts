import { afterEach, beforeEach, expect, it, vi } from 'vite-plus/test'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { defineComponent, nextTick, ref } from 'vue'
import { travelRenderers, useDwellerTravel } from '@/modules/dwellers/composables/useDwellerTravel'

const roster = ref([
  { id: 'amy', room_id: 'kitchen' },
  { id: 'bob', room_id: 'kitchen' },
])
const enabled = ref(true)
const revertedMoves = new Set<string>()
let landed: () => void
let animate: ReturnType<typeof vi.fn>

// Two room cards, each listing its dwellers the way RoomDwellers tags them.
const Grid = defineComponent({
  setup() {
    useDwellerTravel(roster, enabled, { revertedMoves })
    return { roster }
  },
  template: `<div data-vault-scene>
    <div data-vault-door />
    <section v-for="room in ['kitchen', 'diner']" :key="room" :data-room="room">
      <div
        v-for="d in roster.filter((x) => x.room_id === room)"
        :key="d.id"
        :data-dweller-id="d.id"
        data-onboarding="dweller-drag-source"
        tabindex="0"
      >
        <span class="portrait-clip-all"><img class="avatar-image" /></span>
      </div>
    </section>
  </div>`,
})

const ghosts = () => document.body.querySelectorAll('[aria-hidden="true"]')

beforeEach(() => {
  roster.value = [
    { id: 'amy', room_id: 'kitchen' },
    { id: 'bob', room_id: 'kitchen' },
  ]
  enabled.value = true
  revertedMoves.clear()
  animate = vi.fn(
    () =>
      ({
        cancel: vi.fn(),
        pause: vi.fn(),
        finished: new Promise<void>((resolve) => (landed = resolve)),
      }) as unknown as Animation
  )
  HTMLElement.prototype.animate = animate as unknown as HTMLElement['animate']
})

enableAutoUnmount(afterEach)
afterEach(() => {
  document.body.innerHTML = ''
})

it('walks a copy of the avatar to the new room and reveals the real one when it lands', async () => {
  const wrapper = mount(Grid, { attachTo: document.body })
  roster.value = [
    { id: 'amy', room_id: 'diner' },
    { id: 'bob', room_id: 'kitchen' },
  ]
  await nextTick()
  await nextTick()

  expect(ghosts()).toHaveLength(1)
  const arrived = wrapper.get('[data-room="diner"] [data-dweller-id="amy"]').element as HTMLElement
  expect(arrived.style.visibility).toBe('hidden')

  landed()
  await new Promise((resolve) => setTimeout(resolve))
  expect(ghosts()).toHaveLength(0)
  expect(arrived.style.visibility).toBe('')
  expect(animate.mock.contexts.at(-1)).toBe(arrived)
  expect(animate.mock.calls.at(-1)![0]).toContainEqual(
    expect.objectContaining({ scale: '1.1 .86' })
  )
  const settle = animate.mock.results.at(-1)!.value
  landed()
  await nextTick()
  expect(settle.cancel).toHaveBeenCalledOnce()
})

it('stays still when the prototype is off, and on the first roster load', async () => {
  enabled.value = false
  mount(Grid, { attachTo: document.body })
  roster.value = [
    { id: 'amy', room_id: 'diner' },
    { id: 'bob', room_id: 'kitchen' },
  ]
  await nextTick()
  await nextTick()

  expect(ghosts()).toHaveLength(0)
  expect(animate).not.toHaveBeenCalled()
  expect(avatar('diner').style.visibility).toBe('')
})

const move = async (amy: string) => {
  roster.value = [
    { id: 'amy', room_id: amy },
    { id: 'bob', room_id: 'kitchen' },
  ]
  await nextTick()
  await nextTick()
}
const avatar = (room: string) =>
  document.querySelector<HTMLElement>(`[data-room="${room}"] [data-dweller-id="amy"]`)!

it('keeps the walking copy and the hidden arrival out of focus and onboarding', async () => {
  mount(Grid, { attachTo: document.body })
  await move('diner')

  const [ghost] = ghosts() as unknown as HTMLElement[]
  expect(ghost!.hasAttribute('inert')).toBe(true)
  expect(ghost!.hasAttribute('tabindex')).toBe(false)
  expect(document.querySelectorAll('[data-onboarding]')).toHaveLength(1)
  expect(avatar('diner').hasAttribute('data-onboarding')).toBe(false)

  landed()
  await new Promise((resolve) => setTimeout(resolve))
  expect(avatar('diner').getAttribute('data-onboarding')).toBe('dweller-drag-source')
})

it('replaces a walk with a visible walk home when the player sends the dweller back', async () => {
  mount(Grid, { attachTo: document.body })
  await move('diner')
  await move('kitchen')

  const all = ghosts() as unknown as HTMLElement[]
  expect(all).toHaveLength(1)
  expect(all[0]!.style.visibility).toBe('')
  expect(avatar('kitchen').style.visibility).toBe('hidden')
})

it('puts a dweller whose move was refused straight back without walking home', async () => {
  mount(Grid, { attachTo: document.body })
  await move('diner')
  expect(ghosts()).toHaveLength(1)
  revertedMoves.add('amy')
  await move('kitchen')

  expect(ghosts()).toHaveLength(0)
  expect(avatar('kitchen').style.visibility).toBe('')
})

it('drops walks in flight when the prototype turns off or the grid goes away', async () => {
  const wrapper = mount(Grid, { attachTo: document.body })
  await move('diner')
  enabled.value = false
  await nextTick()
  expect(ghosts()).toHaveLength(0)
  expect(avatar('diner').style.visibility).toBe('')

  enabled.value = true
  await nextTick()
  await move('kitchen')
  expect(ghosts()).toHaveLength(1)
  wrapper.unmount()
  expect(ghosts()).toHaveLength(0)
})

it('routes through the shaft and cleans up a detached destination immediately', async () => {
  mount(Grid, { attachTo: document.body })
  const shaft = document.createElement('div')
  shaft.dataset.shaft = ''
  document.body.append(shaft)
  const rect = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: HTMLElement) {
      const end = this.parentElement?.dataset.room === 'diner'
      return new DOMRect(this === shaft ? 90 : end ? 200 : 0, end ? 120 : 0, 20, 20)
    })
  await move('diner')
  rect.mockRestore()
  const frames = animate.mock.calls.map((call) => call[0] as Keyframe[])
  const trip = frames.find((set) => String(set[0]?.transform).startsWith('translate('))!
  expect(trip.map((frame) => frame.transform)).toEqual([
    'translate(0px, 0px)',
    'translate(90px, 0px)',
    'translate(90px, 120px)',
    'translate(200px, 120px)',
  ])
  // Out of sight between floors, while the shaft's lamp marks the car and blinks on arrival.
  const [boarding, alighting] = [trip[1]!.offset!, trip[2]!.offset!]
  const hidden = frames.find((set) =>
    set.some((frame) => frame.opacity === 0 && !('transform' in frame))
  )!
  expect(hidden.filter((frame) => frame.opacity === 0).map((frame) => frame.offset)).toEqual([
    expect.closeTo(boarding + 0.03),
    expect.closeTo(alighting - 0.03),
  ])
  expect(document.querySelectorAll('.bg-warning')).toHaveLength(1)
  const lamp = frames.at(-1)!
  expect(lamp.filter((frame, i) => frame.opacity === 1 && lamp[i - 1]?.opacity === 0)).toHaveLength(
    3
  )
  const stride = animate.mock.calls[0]![0] as Keyframe[]
  // 90 and 110 pixels produce five and six steps, separated by a planted ride.
  expect(stride.filter((frame) => String(frame.transform).includes('rotate'))).toHaveLength(11)
  expect(stride.some((frame) => String(frame.transform).includes('translateY'))).toBe(false)
  expect(stride.slice(11, 13).map((frame) => frame.transform)).toEqual(['none', 'none'])
  const target = avatar('diner')
  target.remove()
  await nextTick()
  expect(ghosts()).toHaveLength(0)
  expect(target.style.visibility).toBe('')
})

it.each([true, false])(
  'walks a granted exit through the door with a painted room frame: %s',
  async (painted) => {
    const DepartureGrid = defineComponent({
      setup() {
        useDwellerTravel(roster, enabled, { grantedExitId: ref('amy') })
        return { roster }
      },
      template: `<div data-vault-scene>
      <div data-vault-door />
      <section data-room="kitchen">
        <div
          v-for="d in roster.filter((x) => x.room_id === 'kitchen')"
          :key="d.id"
          :data-dweller-id="d.id"
        >
          <canvas data-clip="walk" />
          <canvas data-pet="macaw" />
          <canvas data-pet="dog" />
        </div>
      </section>
    </div>`,
    })
    const wrapper = mount(DepartureGrid, { attachTo: document.body })
    const source = wrapper.get('[data-dweller-id="amy"] canvas').element as HTMLCanvasElement
    if (!painted) delete source.dataset.clip
    const stop = vi.fn()
    const render = vi.fn(() => stop)
    travelRenderers.set(source, render)
    const fly = vi.fn()
    const walk = vi.fn()
    travelRenderers.set(wrapper.get<HTMLCanvasElement>('[data-pet="macaw"]').element, fly)
    travelRenderers.set(wrapper.get<HTMLCanvasElement>('[data-pet="dog"]').element, walk)
    const getContext = vi
      .spyOn(HTMLCanvasElement.prototype, 'getContext')
      .mockReturnValue(null as unknown as CanvasRenderingContext2D)
    const rect = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        if (this.hasAttribute('data-vault-scene')) return new DOMRect(0, 0, 400, 300)
        if (this.hasAttribute('data-vault-door')) return new DOMRect(0, 0, 40, 20)
        return new DOMRect(0, 0, 20, 20)
      })

    roster.value = [{ id: 'bob', room_id: 'kitchen' }]
    await nextTick()
    await nextTick()

    expect(ghosts()).toHaveLength(1)
    expect(render).toHaveBeenCalledWith(
      expect.any(HTMLCanvasElement),
      expect.objectContaining({ running: false, evict: true })
    )
    expect(fly).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ running: true }))
    expect(walk).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ running: false })
    )
    landed()
    await new Promise((resolve) => setTimeout(resolve))
    expect(stop).toHaveBeenCalled()
    expect(ghosts()).toHaveLength(0)
    rect.mockRestore()
    getContext.mockRestore()
  }
)

it('does not walk a dweller out when a roster filter hides them', async () => {
  mount(Grid, { attachTo: document.body })
  roster.value = [roster.value[1]!]
  await nextTick()
  await nextTick()
  expect(ghosts()).toHaveLength(0)
})

it('does not treat a bulk roster replacement as a departure walk', async () => {
  const wrapper = mount(Grid, { attachTo: document.body })
  roster.value = [{ id: 'new', room_id: 'kitchen' }]
  await nextTick()
  await nextTick()
  expect(ghosts()).toHaveLength(0)
  wrapper.unmount()
})

it('keeps the size of an explorer returning without a room after its portrait unmounts', async () => {
  const explorers = ref([{ id: 'amy', status: 'exploring', room_id: null }])
  const gate = mount(
    defineComponent({
      setup() {
        useDwellerTravel(explorers, enabled)
        return { explorers }
      },
      template: `<div data-vault-scene data-vault-door><div v-if="explorers[0].status==='exploring'" data-explorer="amy"/></div>`,
    }),
    { attachTo: document.body }
  )
  const figure = gate.get('[data-explorer]').element
  vi.spyOn(figure, 'getBoundingClientRect').mockImplementation(() =>
    figure.isConnected ? new DOMRect(0, 0, 43, 86) : new DOMRect()
  )
  explorers.value[0]!.status = 'idle'
  await nextTick()
  await nextTick()
  expect(document.querySelector<HTMLElement>('[inert]')?.style.height).toBe('86px')
})

it('walks inside the vault scene, under page overlays, at scene coordinates', async () => {
  mount(Grid, { attachTo: document.body })
  const rect = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: HTMLElement) {
      if (this.hasAttribute('data-vault-scene')) return new DOMRect(50, 30, 400, 300)
      const diner = this.closest<HTMLElement>('[data-room]')?.dataset.room === 'diner'
      return new DOMRect(diner ? 200 : 60, diner ? 120 : 40, 20, 20)
    })
  await move('diner')
  rect.mockRestore()

  const ghost = ghosts()[0] as HTMLElement
  // A body-level layer would paint over modals and the control bar; the scene keeps it at grid level.
  expect(ghost.parentElement!.parentElement).toBe(document.querySelector('[data-vault-scene]'))
  expect([ghost.style.position, ghost.style.left, ghost.style.top]).toEqual([
    'absolute',
    '10px',
    '10px',
  ])
})

it('keeps the walk on its route when the rooms shift inside the scene', async () => {
  mount(Grid, { attachTo: document.body })
  let shift = 0
  const rect = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(function (this: HTMLElement) {
      if (this.hasAttribute('data-vault-scene')) return new DOMRect(0, 0, 400, 300)
      const diner = this.closest<HTMLElement>('[data-room]')?.dataset.room === 'diner'
      return new DOMRect(diner ? 200 : 0, (diner ? 120 : 0) + shift, 20, 20)
    })
  await move('diner')
  // A banner inside the grid container collapses mid-walk and lifts every room by 100 pixels.
  shift = -100
  await new Promise((resolve) => requestAnimationFrame(resolve))
  rect.mockRestore()
  expect(ghosts()[0]!.parentElement!.style.translate).toBe('0px -100px')
})

it('opens the boarding and arrival shaft doors around the ride and closes them again', async () => {
  const LiftGrid = defineComponent({
    setup() {
      useDwellerTravel(roster, enabled, { revertedMoves })
      return { roster }
    },
    template: `<div data-vault-scene>
      <section v-for="room in ['kitchen', 'diner']" :key="room" :data-room="room">
        <div
          v-for="d in roster.filter((x) => x.room_id === room)"
          :key="d.id"
          :data-dweller-id="d.id"
        >
          <span class="portrait-clip-all"><img class="avatar-image" /></span>
        </div>
      </section>
      <div data-shaft data-lift-floor="origin">
        <img data-elevator-doors />
      </div>
      <div data-shaft data-lift-floor="destination">
        <img data-elevator-doors />
      </div>
    </div>`,
  })
  const wrapper = mount(LiftGrid, { attachTo: document.body })
  function rects(this: HTMLElement) {
    if (this.hasAttribute('data-vault-scene')) return new DOMRect(0, 0, 400, 300)
    if (this.dataset.liftFloor === 'origin') return new DOMRect(90, 20, 20, 60)
    if (this.dataset.liftFloor === 'destination') return new DOMRect(90, 100, 20, 60)
    const diner = this.closest<HTMLElement>('[data-room]')?.dataset.room === 'diner'
    return new DOMRect(diner ? 200 : 60, diner ? 120 : 40, 20, 20)
  }
  const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(rects)
  await move('diner')
  rect.mockRestore()

  const originOpen = wrapper.get('[data-lift-floor="origin"] [data-elevator-doors]').element
  const destinationOpen = wrapper.get(
    '[data-lift-floor="destination"] [data-elevator-doors]'
  ).element
  const trip = animate.mock.calls.find(([frames]) =>
    frames.some(
      (frame) => typeof frame.transform === 'string' && frame.transform.startsWith('translate(')
    )
  )![0] as Keyframe[]
  const board = trip[1]!.offset!
  const alight = trip[2]!.offset!

  const parted = `translateX(${(-100 * 8) / 9}%)`
  // Door frames run on their own clock, so read each stop back in milliseconds.
  const doorStops = (node: Element) => {
    const calls = animate.mock.calls.filter((_, i) => animate.mock.contexts[i] === node)
    const [frames, options] = calls.at(-1)! as unknown as [Keyframe[], { duration: number }]
    return frames.map((frame) => [Math.round(frame.offset! * options.duration), frame.transform])
  }
  const index = animate.mock.calls.findIndex(([frames]) => frames === trip)
  const { duration } = (animate.mock.calls[index] as unknown as [unknown, { duration: number }])[1]
  const origin = doorStops(originOpen)
  const arrival = doorStops(destinationOpen)
  for (const stops of [origin, arrival])
    expect(stops.map(([, transform]) => transform)).toEqual([
      'translateX(0%)',
      'translateX(0%)',
      parted,
      parted,
      'translateX(0%)',
    ])
  expect(origin[2]![0]).toBe(Math.round(board * duration))
  expect(arrival[2]![0]).toBe(Math.round(alight * duration))
  // The car has to leave before the arrival doors part.
  expect(arrival[1]![0]).toBeGreaterThan(board * duration)

  // A second rider comes while the doors close behind the first: they reverse from where they are.
  const rides = animate.mock.contexts.filter((node) => node === originOpen).length
  const first = animate.mock.results[animate.mock.contexts.indexOf(originOpen)]!.value as Animation
  first.currentTime = 300
  roster.value = roster.value.map((d) => (d.id === 'bob' ? { ...d, room_id: 'diner' } : d))
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(rects)
  await nextTick()
  await nextTick()
  expect(animate.mock.contexts.filter((node) => node === originOpen)).toHaveLength(rides + 1)
  const shared = doorStops(originOpen)
  expect(shared[0]![1]).not.toBe('translateX(0%)')
  expect(shared[0]![1]).not.toBe(parted)
  expect(shared.at(-3)).toEqual([Math.round(board * duration), parted])
  expect(shared.at(-1)![1]).toBe('translateX(0%)')
})

it('mirrors the figure wrapper so pets flip and trail with their owner', async () => {
  const PetGrid = defineComponent({
    setup() {
      useDwellerTravel(roster, enabled)
      return { roster }
    },
    template: `<div data-vault-scene>
      <section v-for="room in ['kitchen', 'diner']" :key="room" :data-room="room">
        <div
          v-for="d in roster.filter((x) => x.room_id === room)"
          :key="d.id"
          :data-dweller-id="d.id"
          data-onboarding="dweller-drag-source"
          tabindex="0"
        >
          <div class="dweller-figure">
            <span class="portrait-clip-all"><img class="avatar-image" /></span>
            <canvas v-if="d.id === 'amy'" data-pet="dog" />
          </div>
        </div>
      </section>
    </div>`,
  })
  mount(PetGrid, { attachTo: document.body })
  await move('diner')

  const ghost = ghosts()[0] as HTMLElement
  const figure = ghost.querySelector<HTMLElement>('.dweller-figure')!
  const image = ghost.querySelector<HTMLElement>('.portrait-clip-all')!
  const pet = ghost.querySelector<HTMLElement>('canvas[data-pet]')!
  expect(animate.mock.contexts).toContain(figure)
  expect(animate.mock.contexts).not.toContain(pet)
  const figureCall = animate.mock.calls.findIndex((_, i) => animate.mock.contexts[i] === figure)
  const footfallCall = animate.mock.calls.findIndex((_, i) => animate.mock.contexts[i] === image)
  expect(figureCall).toBeGreaterThanOrEqual(0)
  expect(footfallCall).toBeGreaterThanOrEqual(0)
  const frames = animate.mock.calls[figureCall]![0] as Keyframe[]
  expect(frames.length).toBeGreaterThan(0)
  expect(frames.every((frame) => typeof frame.scale === 'string')).toBe(true)
})

it.each([
  ['at the front of', true],
  ['hidden further back in', false],
])('walks someone %s the queue through the opening door into their room', async (_where, drawn) => {
  roster.value = [{ id: 'amy', room_id: null }]
  const Grid = defineComponent({
    setup() {
      useDwellerTravel(roster, enabled, { waitingIds: ref(new Set(['amy'])) })
      return { roster, drawn }
    },
    template: `<div data-vault-scene>
      <section data-vault-entrance>
        <div v-for="d in roster.filter((x) => drawn && !x.room_id)" :key="d.id" :data-dweller-id="d.id" />
      </section>
      <div data-vault-door />
      <section data-room="diner">
        <div v-for="d in roster.filter((x) => x.room_id)" :key="d.id" :data-dweller-id="d.id" />
      </section>
    </div>`,
  })
  mount(Grid, { attachTo: document.body })

  roster.value = [{ id: 'amy', room_id: 'diner' }]
  await nextTick()
  await nextTick()
  expect(ghosts()).toHaveLength(1)
  // Nobody moves until the heavy door has rolled open.
  const durations = animate.mock.calls.map(
    (call) => (call as unknown as [unknown, { duration: number }])[1].duration
  )
  expect(Math.max(...durations)).toBeGreaterThan(2000)
})
