/** Happiness a dweller starts at, and the point at which output is unmodified. */
export const HAPPINESS_NEUTRAL = 50

const OUTPUT_FLOOR = 0.5
const OUTPUT_CEILING = 1.5

/**
 * A worker's output multiplier for their happiness. Mirrors the backend
 * `app/utils/happiness.py::production_efficiency`, so the room panel quotes the
 * rate the tick actually pays; the slope comes from `/balance` rather than a
 * constant here.
 */
export function happinessOutputEfficiency(
  happiness: number | null | undefined,
  perPoint: number
): number {
  const value = typeof happiness === 'number' ? happiness : HAPPINESS_NEUTRAL
  const efficiency = 1 + perPoint * (value - HAPPINESS_NEUTRAL)
  return Math.min(OUTPUT_CEILING, Math.max(OUTPUT_FLOOR, efficiency))
}
