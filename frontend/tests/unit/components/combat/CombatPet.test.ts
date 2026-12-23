import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import CombatPet from '@/modules/combat/components/CombatPet.vue'
import CombatantMotion from '@/modules/combat/components/CombatantMotion.vue'
import type { PlayingCombatAction } from '@/modules/combat/models/playback'
import { petStrike } from '@/modules/pets/models/pet'
import { creatureSeed } from '@/core/utils/creatureAssets'

vi.mock('@iconify/vue/offline', () => ({
  Icon: { props: ['icon'], template: '<span :data-icon="icon" />' },
}))

enableAutoUnmount(afterEach)

const actorStub = {
  props: ['model', 'clip'],
  template: '<span data-test="actor" :data-clip="clip" />',
}

const action = (overrides: Partial<PlayingCombatAction> = {}): PlayingCombatAction => ({
  id: 'hit-1',
  message: 'Ada attacks',
  action: {
    actor_id: 'd1',
    actor_body: 'human',
    effect: 'shot',
    targets: [{ target_id: 'threat', body: 'human', damage: 5 }],
  },
  ...overrides,
})

function mountPet(props: Record<string, unknown> = {}) {
  return mount(CombatPet, {
    props: {
      pet: { name: 'Polly', image_url: null },
      ownerName: 'Ada',
      facing: 'right',
      ...props,
    },
    global: { stubs: { VaultActor: actorStub } },
  })
}

describe('CombatPet flight', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('takes off into a hover loop with the macaw flight clips', async () => {
    const wrapper = mountPet()
    await nextTick()
    expect(wrapper.attributes('data-species')).toBe('macaw')
    expect(wrapper.attributes('data-flight')).toBe('takeoff')
    expect(wrapper.attributes('style')).toContain('--pet-hover: 40%')
    expect(wrapper.get('[data-test="actor"]').attributes('data-clip')).toBe('Walk_To_Fly')

    await vi.advanceTimersByTimeAsync(1000)
    await flushPromises()
    expect(wrapper.attributes('data-flight')).toBe('hover')
    expect(wrapper.get('[data-test="actor"]').attributes('data-clip')).toBe('Walk_Fly')
  })

  it('lands when its owner goes down and takes off again when revived', async () => {
    const wrapper = mountPet()
    await vi.advanceTimersByTimeAsync(1000)
    await wrapper.setProps({ ownerDown: true })
    expect(wrapper.attributes('data-flight')).toBe('landing')
    expect(wrapper.get('[data-test="actor"]').attributes('data-clip')).toBe('Fly_To_Walk')

    await vi.advanceTimersByTimeAsync(1200)
    await flushPromises()
    expect(wrapper.attributes('data-flight')).toBe('ground')
    expect(wrapper.get('[data-test="actor"]').attributes('data-clip')).toBe('Stand_Sad')

    await wrapper.setProps({ ownerDown: false })
    expect(wrapper.attributes('data-flight')).toBe('takeoff')
    expect(wrapper.get('[data-test="actor"]').attributes('data-clip')).toBe('Walk_To_Fly')
  })

  it('uses Run_Fly for a moving macaw and Walk_Fly for a moving drone', async () => {
    const macaw = mountPet({ ownerId: 'd1', arena: true })
    await vi.advanceTimersByTimeAsync(1000)
    await macaw.setProps({ action: action({ running: true }), phase: 'prepare' })
    expect(macaw.get('[data-test="actor"]').attributes('data-clip')).toBe('Run_Fly')

    const drone = mountPet({
      pet: { name: 'Alien Drone', image_url: null },
      ownerId: 'd1',
      arena: true,
    })
    await vi.advanceTimersByTimeAsync(1000)
    await drone.setProps({ action: action({ running: true }), phase: 'prepare' })
    expect(drone.attributes('data-species')).toBe('drone')
    expect(drone.get('[data-test="actor"]').attributes('data-clip')).toBe('Walk_Fly')
  })

  it('keeps ground pets on the floor and off the flight state machine', async () => {
    const wrapper = mountPet({ pet: { name: 'Dogmeat', image_url: null } })
    await nextTick()
    expect(wrapper.attributes('data-species')).toBe('dog')
    expect(wrapper.attributes('data-flight')).toBeUndefined()
    expect(wrapper.attributes('style')).not.toContain('--pet-hover')
    expect(wrapper.get('[data-test="actor"]').attributes('data-clip')).toBe('Idle01')
  })

  it('derives the companion strike beat from the owner’s authoritative Arena action', async () => {
    const event = action()
    const wrapper = mountPet({ ownerId: 'd1', arena: true, action: event, phase: 'impact' })
    await nextTick()

    expect(wrapper.getComponent(CombatantMotion).props('action')?.petAttack).toEqual(
      petStrike('macaw', creatureSeed(event.id))
    )
    expect(wrapper.get('[data-test="actor"]').attributes('data-clip')).toBe('Fight_Attack')
  })

  it('assigns pet attacks only to the owner’s damaging action, never to hits on the owner', async () => {
    const attacked = action()
    const attacker = mountPet({ ownerId: 'd1', arena: true, action: attacked, phase: 'impact' })
    await nextTick()
    expect(attacker.getComponent(CombatantMotion).props('action')?.petAttack).toBeDefined()

    const incoming: PlayingCombatAction = action({
      action: {
        actor_id: 'threat',
        actor_body: 'human',
        effect: 'shot',
        targets: [{ target_id: 'd1', body: 'human', damage: 4 }],
      },
    })
    const hit = mountPet({
      pet: { name: 'Dogmeat', image_url: null },
      ownerId: 'd1',
      arena: true,
      action: incoming,
      phase: 'impact',
    })
    await nextTick()
    expect(hit.getComponent(CombatantMotion).props('action')?.petAttack).toBeUndefined()
    expect(hit.get('[data-test="actor"]').attributes('data-clip')).toBe('Fight_Stand')

    const empty = action({
      action: {
        actor_id: 'd1',
        actor_body: 'human',
        effect: 'shot',
        targets: [{ target_id: 'threat', body: 'human', damage: 0 }],
      },
    })
    const missed = mountPet({ ownerId: 'd1', arena: true, action: empty, phase: 'impact' })
    await nextTick()
    expect(missed.getComponent(CombatantMotion).props('action')?.petAttack).toBeUndefined()
  })
})
