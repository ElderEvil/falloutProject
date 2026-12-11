import { formatDuration } from '@/core/utils/time'

/**
 * The cart's remaining time as a bare duration: "24m", "1h", "1h 4m".
 *
 * `formatDuration` keeps a zero minute component, so a whole hour prints "1h 0m" — tolerable where
 * a suffix follows, noise in a sentence that already reads "Leaves in 1h 0m".
 */
export function formatCountdown(totalSeconds: number): string {
  return formatDuration(Math.max(0, totalSeconds), { omitZeroHours: true }).replace(/ 0m$/, '')
}
