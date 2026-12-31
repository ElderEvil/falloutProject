import { creatureSeed } from '@/core/utils/creatureAssets'
import { petStrike, vaultPet } from '@/modules/pets/models/pet'
import { computed, onScopeDispose, ref, watch } from 'vue'
import { useDocumentVisibility, usePreferredReducedMotion } from '@vueuse/core'
import {
  hasDamage,
  windupMs,
  impactMs,
  type CombatPlaybackSnapshot,
  type CombatPlaybackSound,
  type PlayingCombatAction,
} from '../models/playback'

const duration = (event: PlayingCombatAction) => windupMs(event) + impactMs(event)

/** Plays resolved facts locally; never advances combat or writes server state. */
export function useCombatPlayback(
  source: () => CombatPlaybackSnapshot | null,
  onImpact?: (event: PlayingCombatAction) => void,
  petFor?: (ownerId: string) => Parameters<typeof vaultPet>[0] | null | undefined,
  sound?: CombatPlaybackSound
) {
  const health = ref<Record<string, number>>({})
  const active = ref<PlayingCombatAction | null>(null)
  const phase = ref<'prepare' | 'impact' | null>(null)
  const damageNumbers = ref<Array<{ id: number; fighterId: string; amount: number }>>([])
  const visibility = useDocumentVisibility()
  const reducedMotion = usePreferredReducedMotion()
  const queue: PlayingCombatAction[] = []
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const cueTimers = new Set<ReturnType<typeof setTimeout>>()
  const strikes = new Map<string, number>()
  const unconfirmedHealth = new Map<string, { before: Set<number>; after: number }>()
  let latest: CombatPlaybackSnapshot | null = null
  let lastEventId: string | undefined
  let lastUpdate = 0
  let rate = 1
  let sequence = 0
  let primed = false

  const later = (callback: () => void, ms: number) => {
    const timer = setTimeout(() => {
      timers.delete(timer)
      callback()
    }, ms)
    timers.add(timer)
    return timer
  }

  const scheduleCue = (callback: () => void, ms: number) => {
    const timer = setTimeout(
      () => {
        cueTimers.delete(timer)
        timers.delete(timer)
        callback()
      },
      Math.max(0, ms)
    )
    cueTimers.add(timer)
    timers.add(timer)
    return timer
  }

  const clearCueTimers = () => {
    for (const timer of cueTimers) {
      clearTimeout(timer)
      timers.delete(timer)
    }
    cueTimers.clear()
  }

  const reset = () => {
    clearCueTimers()
    for (const timer of timers) clearTimeout(timer)
    timers.clear()
    unconfirmedHealth.clear()
    queue.length = 0
    strikes.clear()
    active.value = null
    phase.value = null
    damageNumbers.value = []
    primed = false
    lastEventId = undefined
  }

  const synchronize = () => {
    reset()
    health.value = { ...latest?.health }
    lastEventId = latest?.events.at(-1)?.id
    primed = latest !== null
  }

  const reconcileHealth = () => {
    const current = { ...latest?.health }
    for (const [id, pending] of unconfirmedHealth) {
      // Incident rosters and journals refresh independently. Preserve an impact
      // while the roster still reports one of its earlier HP values.
      if (current[id] === undefined || pending.before.has(current[id])) current[id] = pending.after
      else unconfirmedHealth.delete(id)
    }
    health.value = current
  }

  const playNext = () => {
    clearCueTimers()
    let event = queue.shift()
    let playing: PlayingCombatAction | undefined
    if (event) {
      // Resolve the assist before scheduling either phase. Catch-up uses the base clock.
      if (rate === 1 && !event.petAttack && hasDamage(event.action)) {
        const pet = petFor?.(event.action.actor_id)
        const look = pet && vaultPet(pet)
        if (look) event = { ...event, petAttack: petStrike(look.species, creatureSeed(event.id)) }
      }
      const strike = (strikes.get(event.action.actor_id) ?? 0) + 1
      strikes.set(event.action.actor_id, strike)
      playing = { ...event, rate, accelerated: rate > 1, strike }
      active.value = playing
    } else active.value = null
    if (!event || !playing) {
      phase.value = null
      reconcileHealth()
      return
    }
    phase.value = 'prepare'
    const cues = sound?.cues(playing) ?? []
    // Bursts follow the rig, which stays still during catch-up and reduced motion.
    const cuePlan = rate > 1 || reducedMotion.value === 'reduce' ? cues.slice(0, 1) : cues
    const scheduleSoundCues = (delayMs = 0) => {
      clearCueTimers()
      if (!sound) return
      for (const cue of cuePlan) {
        scheduleCue(() => sound.play(cue.sound), cue.atMs / rate + delayMs)
      }
    }
    scheduleSoundCues()
    for (const target of event.action.targets) {
      if (target.health_before != null) health.value[target.target_id] = target.health_before
    }
    const actionDuration = duration(event) / rate
    const windup = windupMs(event) / rate
    const applyImpact = () => {
      phase.value = 'impact'
      for (const target of event.action.targets) {
        if (target.health_after != null) {
          const pending = unconfirmedHealth.get(target.target_id) ?? {
            before: new Set<number>(),
            after: target.health_after,
          }
          if (target.health_before != null) pending.before.add(target.health_before)
          pending.after = target.health_after
          unconfirmedHealth.set(target.target_id, pending)
          health.value[target.target_id] = target.health_after
        }
        if (target.damage > 0) {
          const id = ++sequence
          damageNumbers.value.push({ id, fighterId: target.target_id, amount: target.damage })
          later(() => {
            damageNumbers.value = damageNumbers.value.filter((number) => number.id !== id)
          }, 900)
        }
      }
      onImpact?.(event)
      later(playNext, actionDuration - windup)
    }
    // The rendered formation knows the distance only after Vue lays out the turn.
    // Let it insert one run before the windup, keeping every cue on the same clock.
    const timer = later(applyImpact, windup)
    if (rate === 1)
      playing.startRun = (ms) => {
        if (ms <= 0 || !timers.delete(timer)) return
        clearTimeout(timer)
        playing.running = true
        scheduleSoundCues(ms)
        later(() => {
          playing.running = false
        }, ms)
        later(applyImpact, ms + windup)
      }
  }

  watch(
    source,
    (snapshot) => {
      const previousKey = latest?.key
      latest = snapshot
      const now = Date.now()
      const missedHistory =
        lastEventId && !snapshot?.events.some((event) => event.id === lastEventId)
      if (
        !primed ||
        !snapshot ||
        previousKey !== snapshot.key ||
        missedHistory ||
        visibility.value === 'hidden' ||
        now - lastUpdate > 10_000
      ) {
        synchronize()
      } else {
        const index = snapshot.events.findIndex((event) => event.id === lastEventId)
        const fresh = snapshot.events
          .slice(index + 1)
          .filter((event): event is PlayingCombatAction => !!event.action)
        lastEventId = snapshot.events.at(-1)?.id
        queue.push(...fresh)
        const backlog = queue.reduce((ms, event) => ms + duration(event), 0)
        rate = Math.max(1, Math.min(3, backlog / 1800))
        if (backlog / rate > 6000) synchronize()
        else if (!active.value) playNext()
      }
      lastUpdate = now
    },
    { immediate: true, flush: 'sync' }
  )

  // Hidden tabs cannot keep animation timers in step with the live fight.
  watch(visibility, synchronize)
  onScopeDispose(reset)

  return {
    health,
    active,
    phase,
    damageNumbers,
    isPlaying: computed(() => active.value !== null),
    reset: synchronize,
  }
}
