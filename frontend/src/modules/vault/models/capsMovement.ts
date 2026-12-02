import type { VaultVitalsSample } from '@/modules/vault/api/vault'

export type CapsDirection = 'up' | 'down' | 'flat'

export interface CapsMovement {
  delta: number
  /** Game hours the loaded window covers — not the wall clock, and not the requested span. */
  gameHours: number
  perHour: number | null
  direction: CapsDirection
}

const capsFormat = new Intl.NumberFormat('en-US')

/**
 * Movement across the *loaded* samples, measured in game seconds: the window the
 * player is looking at is the one the rate has to describe.
 */
export function buildCapsMovement(samples: readonly VaultVitalsSample[]): CapsMovement | null {
  if (samples.length < 2) return null
  const first = samples[0]!
  const last = samples[samples.length - 1]!
  const delta = last.caps - first.caps
  const gameHours = (last.game_time - first.game_time) / 3600
  return {
    delta,
    gameHours,
    perHour: gameHours > 0 ? delta / gameHours : null,
    direction: delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat',
  }
}

/** `+1,500` / `−1,500` / `±0` — signed, with a real minus rather than a hyphen. */
export function signedCaps(value: number): string {
  // Sign from the rounded value: −0.4 caps is not a loss, and "−0" is a lie.
  const rounded = Math.round(value)
  const sign = rounded > 0 ? '+' : rounded < 0 ? '−' : '±'
  return `${sign}${capsFormat.format(Math.abs(rounded))}`
}

export function formatCaps(value: number | null): string {
  return value === null ? '—' : capsFormat.format(value)
}
