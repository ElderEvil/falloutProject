import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { defineComponent, nextTick, ref } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import RoomIncidentLife from '@/modules/dwellers/components/RoomIncidentLife.vue'
import VaultActor from '@/modules/dwellers/components/VaultActor.vue'
import { useRoomExchange } from '@/modules/dwellers/composables/useRoomExchange'
import { vaultMotion } from '@/modules/dwellers/composables/useDwellerTravel'
import { creatureSeed, raiderLookFor, raiderWeaponKind } from '@/core/utils/creatureAssets'
import type { RoomIncident } from '@/modules/dwellers/models/roomIncident'

const incident = (overrides: Partial<RoomIncident> = {}): RoomIncident => ({
  id: 'incident-1',
  type: 'raider_attack',
  room_id: 'r1',
  status: 'active',
  difficulty: 1,
  progress: { current: 0, target: 90, label: '' },
  rooms_affected: [],
  enemies_defeated: 0,
  unclaimed_loot: [],
  ...overrides,
})

let frames = new Map<number, FrameRequestCallback>()
let frameId = 0
let timestamp = 0

function installFrames() {
  frames = new Map()
  frameId = 0
  timestamp = 0
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    const id = ++frameId
    frames.set(id, callback)
    return id
  })
  vi.stubGlobal('cancelAnimationFrame', (id: number) => {
    frames.delete(id)
  })
}

function tick(ms: number) {
  timestamp += ms
  const due = [...frames.values()]
  frames.clear()
  for (const callback of due) callback(timestamp)
}

function mountWithMotion(
  value: RoomIncident,
  motion: {
    enabled: ReturnType<typeof ref<boolean>>
    paused: ReturnType<typeof ref<boolean>>
    speed: ReturnType<typeof ref<number>>
  }
) {
  const Host = defineComponent({
    components: { RoomIncidentLife },
    setup() {
      return { value, step: useRoomExchange(() => value.id) }
    },
    template: '<RoomIncidentLife :incident="value" side="left" :nearby="false" :step="step" />',
  })
  return mount(Host, { global: { provide: { [vaultMotion]: motion } } })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('RoomIncidentLife', () => {
  it('advances the raider entrance on playback time and respects pause and speed', async () => {
    installFrames()
    const motion = { enabled: ref(true), paused: ref(false), speed: ref(1) }
    const wrapper = mountWithMotion(incident(), motion)
    await flushPromises()
    const clip = () => wrapper.findComponent(VaultActor).props('clip')
    expect(clip()).toBe('special')

    tick(0)
    for (let i = 0; i < 3; i++) tick(100)
    expect(clip()).toBe('special')

    motion.paused.value = true
    await nextTick()
    expect(frames.size).toBe(0)
    for (let i = 0; i < 50; i++) tick(100)
    expect(clip()).toBe('special')

    motion.paused.value = false
    await nextTick()
    expect(frames.size).toBeGreaterThan(0)
    tick(0)
    motion.speed.value = 2
    tick(100)
    await nextTick()
    expect(clip()).toBe('special')
    for (let i = 0; i < 2; i++) tick(100)
    await nextTick()
    expect(clip()).toBe('idle')
    for (let i = 0; i < 2; i++) tick(100)
    await nextTick()
    expect(clip()).toBe('hit')
    for (let i = 0; i < 6; i++) tick(100)
    await nextTick()
    expect(clip()).toBe('attack')
    expect(wrapper.findComponent(VaultActor).props()).toMatchObject({
      roomBeat: { phase: 'prepare', seconds: 0.4 },
    })
    tick(100)
    tick(100)
    await nextTick()
    expect(wrapper.findComponent(VaultActor).props()).toMatchObject({
      roomBeat: { phase: 'impact', seconds: 0.4 },
    })
    motion.speed.value = 1.5
    await nextTick()
    expect(wrapper.get('.incident-life').element.style.getPropertyValue('--tempo')).toBe('1.5')
    wrapper.unmount()
  })

  it('articulates insects and drives other rigged creatures with a static fallback', async () => {
    const creature = mount(RoomIncidentLife, {
      props: {
        incident: incident({ type: 'radroach_infestation' }),
        side: 'left',
        nearby: false,
        step: 0,
      },
    })
    const roach = creature.get('svg[data-creature="radroach"]')
    expect(roach.findAll('[data-leg]')).toHaveLength(6)
    await creature.setProps({ incident: incident({ type: 'mole_rat_attack' }) })
    const box = creature.get('.invader-art--creature')
    expect(box.attributes('data-creature')).toBe('mole-rat')
    expect(box.attributes('style')).toContain('aspect-ratio')
    expect(box.find('img').exists()).toBe(true)
    expect(creature.find('canvas[data-creature="mole-rat"]').exists()).toBe(true)
    expect(creature.find('.invader-art--raider').exists()).toBe(false)
    creature.unmount()

    const raider = mount(RoomIncidentLife, {
      props: { incident: incident(), side: 'left', nearby: false, step: 0 },
    })
    expect(raider.find('.invader-art--raider').exists()).toBe(true)
    expect(raider.find('.invader-art--raider img').exists()).toBe(true)
    raider.unmount()

    const synths = mount(RoomIncidentLife, {
      props: {
        incident: incident({ type: 'synth_raid', difficulty: 7 }),
        side: 'left',
        nearby: false,
        step: 0,
      },
    })
    const looks = synths
      .findAllComponents(VaultActor)
      .map((actor) => actor.find('canvas').attributes('data-raider'))
    // A smaller squad is the back of the full one, as in the open room, so the last gun matches there.
    const pair = mount(RoomIncidentLife, {
      props: {
        incident: incident({ type: 'synth_raid', difficulty: 4 }),
        side: 'left',
        nearby: false,
        step: 0,
      },
    })
    expect(
      pair
        .findAllComponents(VaultActor)
        .map((actor) => actor.find('canvas').attributes('data-raider'))
    ).toEqual(looks.slice(1))
    pair.unmount()
    expect(looks).toHaveLength(3)
    expect(new Set(looks)).toEqual(new Set(['synth-pistol', 'synth-rifle']))
    synths.unmount()
  })

  it('shows the raider the open room keeps when one is left', () => {
    const map = mount(RoomIncidentLife, {
      props: {
        incident: incident({ id: '3099fdf5-ab99-454a-a901-e35cd47d380d', difficulty: 1 }),
        side: 'left',
        nearby: false,
        step: 0,
      },
    })
    const seed = creatureSeed('3099fdf5-ab99-454a-a901-e35cd47d380d')
    const line = [0, 1, 2].map((i) => raiderLookFor(seed + i))
    const last = line.filter((look) => raiderWeaponKind(look.variant) !== 'melee').at(-1)!

    expect(map.findAll('canvas').map((el) => el.attributes('data-raider'))).toEqual([last.variant])
    map.unmount()
  })

  it('plays digging, attack-variant and death clips for extracted creatures', async () => {
    const wrapper = mount(RoomIncidentLife, {
      props: {
        incident: incident({ type: 'mole_rat_attack' }),
        side: 'left',
        nearby: false,
        step: 0,
        defenders: 1,
      },
    })
    const clip = () => wrapper.findComponent(VaultActor).props('clip')
    expect(clip()).toBe('digOut')

    await wrapper.setProps({ step: 7 })
    expect(clip()).toBe('attack2')

    await wrapper.setProps({
      incident: incident({
        type: 'mole_rat_attack',
        progress: { current: 90, target: 90, label: '' },
      }),
    })
    expect(clip()).toBe('digIn')

    await wrapper.setProps({ incident: incident({ type: 'radscorpion_attack' }), step: 0 })
    expect(clip()).toBe('digOut')

    await wrapper.setProps({ incident: incident({ type: 'feral_ghoul_attack' }), step: 0 })
    expect(clip()).toBe('special')
    wrapper.unmount()
  })
})

it('holds the fight until the raid is in, whoever is defending', async () => {
  installFrames()
  const lineup = ref<string>()
  let step!: ReturnType<typeof useRoomExchange>
  const Host = defineComponent({
    setup() {
      step = useRoomExchange(
        () => lineup.value,
        undefined,
        undefined,
        () => 'raid'
      )
      return () => null
    },
  })
  const wrapper = mount(Host)
  const run = (ms: number) => {
    for (let passed = 0; passed <= ms; passed += 100) tick(100)
  }
  lineup.value = 'raid:amy'
  await nextTick()
  expect(step.value).toBe(-2)
  run(400)
  // A changed lineup keeps the rest of the wait.
  lineup.value = 'raid:amy:bob'
  await nextTick()
  expect(step.value).toBe(-1)
  run(1000)
  // Once the raiders are inside, new defenders fight at once.
  lineup.value = 'raid:bob'
  await nextTick()
  expect(step.value).toBe(0)
  wrapper.unmount()
  vi.unstubAllGlobals()
})
