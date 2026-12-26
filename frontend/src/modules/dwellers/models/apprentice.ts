import type { DwellerShort, SpecialKey } from './dweller'
import { formatDuration, parseUtcMs } from '@/core/utils/time'

// Mirrors backend TrainingService.calculate_training_duration (seconds).
const TRAINING_BASE_SECONDS = 7200
const TRAINING_PER_LEVEL_SECONDS = 1800
const TIER_MULTIPLIERS: Record<number, number> = { 1: 1.0, 2: 0.75, 3: 0.6 }

/** How far an apprentice is from their next SPECIAL point in a room of this tier. */
export function apprenticeProgress(dweller: DwellerShort, roomTier: number, now: number) {
  const statKey = (dweller.apprentice_stat ?? '').toLowerCase()
  const currentStat = dweller[statKey as SpecialKey] ?? 1
  const durationMs =
    (TRAINING_BASE_SECONDS + currentStat * TRAINING_PER_LEVEL_SECONDS) *
    (TIER_MULTIPLIERS[roomTier] ?? 1.0) *
    1000
  const startedAt = dweller.apprentice_started_at ? parseUtcMs(dweller.apprentice_started_at) : null
  const elapsed = startedAt ? Math.max(0, now - startedAt) : 0
  const remainingMs = durationMs - elapsed
  return {
    statKey,
    currentStat,
    targetStat: Math.min(currentStat + 1, 10),
    progressPercent: startedAt ? Math.min(100, (elapsed / durationMs) * 100) : 0,
    ready: remainingMs <= 0,
    timeRemaining:
      remainingMs <= 0
        ? 'Ready'
        : formatDuration(Math.ceil(remainingMs / 60_000) * 60, {
            omitZeroHours: true,
            suffix: 'left',
          }),
  }
}
