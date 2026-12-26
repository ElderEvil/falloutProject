import type { DwellerShort, SpecialKey } from './dweller'
import { formatDuration, parseUtcMs } from '@/core/utils/time'
import type { TrainingSettings } from '@/core/composables/useGameBalance'

/**
 * How far an apprentice is from their next SPECIAL point in a room of this tier.
 * Without the server's training times there is no countdown, rather than a guessed one.
 */
export function apprenticeProgress(
  dweller: DwellerShort,
  roomTier: number,
  now: number,
  training: TrainingSettings | null
) {
  const statKey = (dweller.apprentice_stat ?? '').toLowerCase()
  const currentStat = dweller[statKey as SpecialKey] ?? 1
  const startedAt = dweller.apprentice_started_at ? parseUtcMs(dweller.apprentice_started_at) : null
  const elapsed = startedAt ? Math.max(0, now - startedAt) : 0
  const durationMs = training
    ? (training.base_duration_seconds + currentStat * training.per_level_increase_seconds) *
      (training[`tier_${roomTier as 1 | 2 | 3}_multiplier`] ?? 1) *
      1000
    : Infinity
  const remainingMs = durationMs - elapsed
  return {
    statKey,
    currentStat,
    targetStat: Math.min(currentStat + 1, 10),
    progressPercent: startedAt ? Math.min(100, (elapsed / durationMs) * 100) : 0,
    ready: remainingMs <= 0,
    timeRemaining: !training
      ? ''
      : remainingMs <= 0
        ? 'Ready'
        : formatDuration(Math.ceil(remainingMs / 60_000) * 60, {
            omitZeroHours: true,
            suffix: 'left',
          }),
  }
}
