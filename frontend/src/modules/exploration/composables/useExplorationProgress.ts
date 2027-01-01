import { computed, toValue } from 'vue'
import type { MaybeRefOrGetter } from 'vue'
import { createSharedComposable } from '@vueuse/core'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'
import { useNow } from '@/core/composables/useNow'
import { formatRemaining, parseUtcMs as parseStartTimeMs } from '@/core/utils/time'
import type { Exploration } from '@/modules/exploration/stores/exploration'

export { formatRemaining, parseStartTimeMs }

/** Clamped 0–100 elapsed fraction of a `[startedAtMs, endsAtMs]` window; a zero-length window reads as complete. */
export function linearProgress(startedAtMs: number, endsAtMs: number, nowMs = Date.now()): number {
  const total = endsAtMs - startedAtMs
  if (total <= 0) return 100
  return Math.max(0, Math.min(100, ((nowMs - startedAtMs) / total) * 100))
}

function effectiveNow(exploration: Exploration, nowMs: number): number {
  return exploration.paused_at ? parseStartTimeMs(exploration.paused_at) : nowMs
}

/** A roam on the map walks out for half its planned hours and home twice as fast. */
export const roamHours = (duration: number) => duration * 0.75

function plannedMs({ duration, pos_x, target_location_id }: Exploration): number {
  const roams = pos_x != null && !target_location_id
  return (roams ? roamHours(duration) : duration) * 3600 * 1000
}

export function getProgressPercentage(exploration: Exploration, nowMs = Date.now()): number {
  const currentMs = effectiveNow(exploration, nowMs)
  if (exploration.status === 'returning') {
    const { return_started_at: startedAt, return_completes_at: completesAt } = exploration
    if (!startedAt || !completesAt) return 100
    return linearProgress(parseStartTimeMs(startedAt), parseStartTimeMs(completesAt), currentMs)
  }
  if (exploration.status !== 'active') return 100
  const start = parseStartTimeMs(exploration.start_time)
  return linearProgress(start, start + plannedMs(exploration), currentMs)
}

export function getTimeRemaining(exploration: Exploration, nowMs = Date.now()): string {
  const currentMs = effectiveNow(exploration, nowMs)
  if (exploration.status === 'returning') {
    if (!exploration.return_completes_at) return 'Returning home'
    const remaining = (parseStartTimeMs(exploration.return_completes_at) - currentMs) / 1000
    if (remaining <= 0) return 'Arriving home'
    return `Returning — ${formatRemaining(remaining)}`
  }
  const progress = getProgressPercentage(exploration, nowMs)
  const remaining = (plannedMs(exploration) / 1000) * (1 - progress / 100)
  if (remaining <= 0) return 'Complete!'
  return formatRemaining(remaining)
}

// Ending a trip forces a retreat. Resolve the pending encounter before either action.
function canEndTrip(exploration: Exploration): boolean {
  return exploration.status === 'active' && !exploration.paused_at && !exploration.pending_toll
}

export function canRecall(exploration: Exploration, nowMs = Date.now()): boolean {
  return canEndTrip(exploration) && getProgressPercentage(exploration, nowMs) < 100
}

export function isReadyToComplete(exploration: Exploration, nowMs = Date.now()): boolean {
  return canEndTrip(exploration) && getProgressPercentage(exploration, nowMs) >= 100
}

export const useExpeditionClock = createSharedComposable(() => useNow(60_000))

type Vitals = Pick<DwellerShort, 'health' | 'max_health' | 'radiation'>

export function tollMinutesLeft(deadline: string, now: number) {
  return Math.max(0, Math.ceil((parseStartTimeMs(deadline) - now) / 60_000))
}

export function explorerVitals(run: Exploration, dweller?: Vitals | null) {
  if (!dweller?.max_health) return null
  const health = run.health ?? dweller.health
  const radiation = run.radiation ?? dweller.radiation
  const maxHealth = dweller.max_health
  const lowHealth = health / maxHealth <= 0.3
  const highRadiation = radiation / maxHealth >= 0.5
  return {
    health,
    radiation,
    maxHealth,
    lowHealth,
    highRadiation,
    atRisk: lowHealth || highRadiation,
  }
}

export function prioritizeExplorations(
  runs: Exploration[],
  getDweller: (id: string) => Vitals | null,
  now: number
) {
  const priority = (run: Exploration) => {
    if (run.pending_toll) return -1
    if (run.paused_at) return 0
    if (run.status === 'returning') return 4
    if (explorerVitals(run, getDweller(run.dweller_id))?.atRisk) return 1
    return isReadyToComplete(run, now) ? 2 : 3
  }
  return [...runs].sort((a, b) => {
    if (a.pending_toll && b.pending_toll) {
      return parseStartTimeMs(a.pending_toll.deadline) - parseStartTimeMs(b.pending_toll.deadline)
    }
    return (
      priority(a) - priority(b) || getProgressPercentage(b, now) - getProgressPercentage(a, now)
    )
  })
}

export function useExplorationProgress(
  exploration: MaybeRefOrGetter<Exploration | null | undefined>
) {
  const now = useExpeditionClock()

  const resolved = computed(() => toValue(exploration))
  const progress = computed(() => {
    const exp = resolved.value
    return exp ? getProgressPercentage(exp, now.value) : 0
  })
  const timeRemaining = computed(() => {
    const exp = resolved.value
    return exp ? getTimeRemaining(exp, now.value) : ''
  })
  const isReturning = computed(() => resolved.value?.status === 'returning')
  const isReady = computed(() => {
    const exp = resolved.value
    return exp ? isReadyToComplete(exp, now.value) : false
  })
  const recallable = computed(() => {
    const exp = resolved.value
    return exp ? canRecall(exp, now.value) : false
  })

  return { progress, timeRemaining, isReturning, isReady, canRecall: recallable }
}
