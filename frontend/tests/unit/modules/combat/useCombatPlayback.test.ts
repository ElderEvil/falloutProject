import { petStrike } from '@/modules/pets/models/pet'
import { creatureSeed } from '@/core/utils/creatureAssets'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { useCombatPlayback } from '@/modules/combat/composables/useCombatPlayback'
import {
  combatSoundCues,
  type CombatPlaybackEvent,
  type CombatPlaybackSnapshot,
  type CombatPlaybackSound,
} from '@/modules/combat/models/playback'

const hit = (
  id: string,
  actor = 'a',
  target = 'b',
  before = 100,
  after = 90
): CombatPlaybackEvent => ({
  id,
  message: 'Attack',
  action: {
    actor_id: actor,
    effect: 'strike',
    skill: null,
    targets: [
      { target_id: target, damage: before - after, health_before: before, health_after: after },
    ],
  },
})

describe('combat playback', () => {
  const snapshot = ref<CombatPlaybackSnapshot>({ key: 'fight', health: {}, events: [] })
  const impact = vi.fn()
  let playback: ReturnType<typeof useCombatPlayback>
  let wrapper: ReturnType<typeof mount>
  const start = (petFor?: Parameters<typeof useCombatPlayback>[2], sound?: CombatPlaybackSound) => {
    wrapper = mount(
      defineComponent({
        setup() {
          playback = useCombatPlayback(() => snapshot.value, impact, petFor, sound)
          return () => null
        },
      })
    )
  }
  beforeEach(() => {
    vi.useFakeTimers()
    impact.mockClear()
    snapshot.value = { key: 'fight', health: { a: 100, b: 100, c: 100 }, events: [] }
  })
  afterEach(() => {
    wrapper?.unmount()
    vi.useRealTimers()
  })

  it('schedules the seeded pet clip before windup and preserves supplied beats', async () => {
    start((id) => (id === 'a' ? { name: 'Polly', image_url: null } : undefined))
    const supplied = petStrike('macaw', 2)
    const second = { ...hit('2'), petAttack: supplied }
    snapshot.value = { ...snapshot.value, events: [hit('1'), second, hit('3', 'a', 'b', 90, 90)] }
    expect(playback.active.value?.petAttack).toEqual(petStrike('macaw', creatureSeed('1')))
    await vi.advanceTimersByTimeAsync(349)
    expect(impact).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(impact).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(400)
    expect(playback.active.value?.petAttack).toEqual(supplied)
    await vi.advanceTimersByTimeAsync(750)
    expect(playback.active.value?.id).toBe('3')
    expect(playback.active.value?.petAttack).toBeUndefined()
  })

  it('waits for the approach before winding up and applying one impact', async () => {
    start()
    snapshot.value = { ...snapshot.value, events: [hit('1')] }
    const action = playback.active.value!
    action.startRun?.(600)
    await vi.advanceTimersByTimeAsync(599)
    expect(action.running).toBe(true)
    expect(playback.health.value.b).toBe(100)
    await vi.advanceTimersByTimeAsync(150)
    expect(action.running).toBe(false)
    expect(impact).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(playback.health.value.b).toBe(90)
    await vi.advanceTimersByTimeAsync(200)
    expect(impact).toHaveBeenCalledTimes(1)
  })

  it('plays participants in order and applies each target outcome at impact', async () => {
    start()
    snapshot.value = {
      ...snapshot.value,
      health: { a: 95, b: 90, c: 100 },
      events: [hit('1'), hit('2', 'b', 'a', 100, 95)],
    }
    expect(playback.active.value?.action.actor_id).toBe('a')
    expect(playback.health.value).toEqual({ a: 100, b: 100, c: 100 })
    await vi.advanceTimersByTimeAsync(150)
    expect(playback.health.value.b).toBe(90)
    expect(playback.health.value.a).toBe(100)
    expect(impact).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(200)
    expect(playback.active.value?.action.actor_id).toBe('b')
    await vi.advanceTimersByTimeAsync(150)
    expect(playback.health.value.a).toBe(95)
    await vi.advanceTimersByTimeAsync(200)
    expect(playback.isPlaying.value).toBe(false)
  })

  it('numbers each actor strike for combo variants and resets on a new fight', async () => {
    start()
    snapshot.value = {
      ...snapshot.value,
      events: [hit('1'), hit('2', 'a', 'b', 100, 95), hit('3', 'b', 'a', 100, 95)],
    }
    expect(playback.active.value?.strike).toBe(1)
    await vi.advanceTimersByTimeAsync(350)
    expect(playback.active.value?.action.actor_id).toBe('a')
    expect(playback.active.value?.strike).toBe(2)
    await vi.advanceTimersByTimeAsync(350)
    expect(playback.active.value?.action.actor_id).toBe('b')
    expect(playback.active.value?.strike).toBe(1)
    playback.reset()
    snapshot.value = { ...snapshot.value, events: [hit('4')] }
    snapshot.value = { ...snapshot.value, events: [hit('4'), hit('5')] }
    expect(playback.active.value?.strike).toBe(1)
  })

  it('plays an area skill once before the same actor ordinary attack', async () => {
    start()
    const skill = hit('skill')
    skill.action!.skill = 'Cleave'
    skill.action!.targets.push({ target_id: 'c', damage: 7, health_before: 100, health_after: 93 })
    snapshot.value = {
      ...snapshot.value,
      health: { a: 100, b: 85, c: 93 },
      events: [skill, hit('normal', 'a', 'b', 90, 85)],
    }
    await vi.advanceTimersByTimeAsync(249)
    expect(playback.damageNumbers.value).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(playback.health.value).toEqual({ a: 100, b: 90, c: 93 })
    expect(impact).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(300)
    expect(playback.active.value?.id).toBe('normal')
    await vi.advanceTimersByTimeAsync(150)
    expect(playback.health.value.b).toBe(85)
  })

  it('skips history on entry and deduplicates repeated rolling windows', async () => {
    snapshot.value.events = [hit('old')]
    start()
    expect(playback.isPlaying.value).toBe(false)
    snapshot.value = {
      ...snapshot.value,
      health: { a: 100, b: 90 },
      events: [hit('old'), hit('new')],
    }
    snapshot.value = { ...snapshot.value, events: [...snapshot.value.events] }
    await vi.advanceTimersByTimeAsync(1000)
    expect(impact).toHaveBeenCalledTimes(1)
    snapshot.value = { ...snapshot.value, events: [hit('new')] }
    await vi.advanceTimersByTimeAsync(1000)
    expect(impact).toHaveBeenCalledTimes(1)
  })

  it.each(['reset', 'different fight', 'missing history', 'long absence'])(
    'cancels pending effects after %s',
    async (reason) => {
      start()
      snapshot.value = { ...snapshot.value, events: [hit('1')] }
      if (reason === 'reset') playback.reset()
      else {
        if (reason === 'long absence') vi.setSystemTime(Date.now() + 11_000)
        snapshot.value = {
          key: reason === 'different fight' ? 'other' : 'fight',
          health: { b: 42 },
          events: reason === 'missing history' ? [hit('missing')] : snapshot.value.events,
        }
      }
      await vi.advanceTimersByTimeAsync(1000)
      expect(impact).not.toHaveBeenCalled()
      expect(playback.isPlaying.value).toBe(false)
    }
  )

  it('cancels impact and damage timers when the scene unmounts', async () => {
    start()
    snapshot.value = { ...snapshot.value, events: [hit('1')] }
    wrapper.unmount()
    await vi.advanceTimersByTimeAsync(1000)
    expect(impact).not.toHaveBeenCalled()
    expect(playback.damageNumbers.value).toEqual([])
  })

  it('schedules event-timed weapon cues and clears the remainder on reset', async () => {
    const play = vi.fn()
    start(undefined, {
      play,
      cues: (event) => combatSoundCues(event, { weapon: 'rifle' }),
    })
    const shot: CombatPlaybackEvent = {
      ...hit('1'),
      action: { ...hit('1').action!, effect: 'shot' },
    }
    snapshot.value = { ...snapshot.value, events: [shot] }
    expect(play).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(7)
    expect(play).toHaveBeenCalledExactlyOnceWith('combatRifle')
    await vi.advanceTimersByTimeAsync(65)
    expect(play).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(100)
    expect(play).toHaveBeenCalledTimes(3)
    expect(play.mock.calls.every(([sound]) => sound === 'combatRifle')).toBe(true)
  })

  it('clears remaining scheduled cues on reset', async () => {
    const play = vi.fn()
    start(undefined, {
      play,
      cues: (event) => combatSoundCues(event, { weapon: 'rifle' }),
    })
    const shot: CombatPlaybackEvent = {
      ...hit('1'),
      action: { ...hit('1').action!, effect: 'shot' },
    }
    snapshot.value = { ...snapshot.value, events: [shot] }
    await vi.advanceTimersByTimeAsync(7)
    expect(play).toHaveBeenCalledTimes(1)
    playback.reset()
    await vi.advanceTimersByTimeAsync(1000)
    expect(play).toHaveBeenCalledTimes(1)
  })

  it('clears remaining scheduled cues on unmount', async () => {
    const play = vi.fn()
    start(undefined, {
      play,
      cues: (event) => combatSoundCues(event, { weapon: 'rifle' }),
    })
    const shot: CombatPlaybackEvent = {
      ...hit('1'),
      action: { ...hit('1').action!, effect: 'shot' },
    }
    snapshot.value = { ...snapshot.value, events: [shot] }
    await vi.advanceTimersByTimeAsync(7)
    expect(play).toHaveBeenCalledTimes(1)
    wrapper.unmount()
    await vi.advanceTimersByTimeAsync(1000)
    expect(play).toHaveBeenCalledTimes(1)
  })

  it('delays scheduled cues after an approach run shifts the action clock', async () => {
    const play = vi.fn()
    start(undefined, {
      play,
      cues: () => [{ atMs: 10, sound: 'combatGun' }],
    })
    snapshot.value = { ...snapshot.value, events: [hit('1')] }
    playback.active.value!.startRun?.(500)
    await vi.advanceTimersByTimeAsync(509)
    expect(play).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(play).toHaveBeenCalledExactlyOnceWith('combatGun')
  })

  it('bounds a backlog instead of replaying an indefinitely old fight', () => {
    start()
    snapshot.value = {
      ...snapshot.value,
      health: { b: 1 },
      events: Array.from({ length: 60 }, (_, index) => hit(String(index))),
    }
    expect(playback.isPlaying.value).toBe(false)
    expect(playback.health.value.b).toBe(1)
  })

  it('keeps impacts while a roster lags, then accepts healing after it catches up', async () => {
    start()
    snapshot.value = { ...snapshot.value, events: [hit('1'), hit('2', 'a', 'b', 90, 85)] }
    await vi.advanceTimersByTimeAsync(700)
    expect(playback.health.value.b).toBe(85)
    snapshot.value = { ...snapshot.value, health: { b: 90 } }
    expect(playback.health.value.b).toBe(85)
    snapshot.value = { ...snapshot.value, health: { b: 85 } }
    snapshot.value = { ...snapshot.value, health: { b: 100 } }
    expect(playback.health.value.b).toBe(100)
  })

  it('uses current healed HP when entering a fight with historical damage', () => {
    snapshot.value.events = [hit('old')]
    start()
    expect(playback.health.value.b).toBe(100)
    expect(playback.isPlaying.value).toBe(false)
  })
})
