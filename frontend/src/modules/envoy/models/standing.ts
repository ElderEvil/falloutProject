/**
 * What a pair's standing does to its treaty bill.
 *
 * Mirrors `_STANDING_UPKEEP_BANDS` in `backend/app/utils/diplomacy.py` — same ladder the meter
 * draws. The server owns the price a pair actually pays; this exists so an offer can quote that
 * price before it is answered, instead of quoting list and billing a discount later.
 */
const BANDS: readonly (readonly [number, number])[] = [
  [80, -40],
  [60, -25],
  [25, -10],
  [-24, 0],
  [-59, 15],
  [-80, 30],
]

/** Percent added to (or taken off) the daily bill at this standing. */
export function standingUpkeepPct(standing: number): number {
  for (const [floor, pct] of BANDS) {
    if (standing >= floor) return pct
  }
  return 50
}

/** Python's `round` is half-to-even; JS `Math.round` is half-up, and the server rounds first. */
function roundHalfToEven(value: number): number {
  const floor = Math.floor(value)
  const fraction = value - floor
  if (fraction > 0.5) return floor + 1
  if (fraction < 0.5) return floor
  return floor % 2 === 0 ? floor : floor + 1
}

/** An answered treaty adds this much standing, so an offer is quoted at the price it will bill. */
export const ACCEPT_STANDING = 5

/** The daily price of a treaty at this standing, rounded the way the server rounds it. */
export function upkeepAtStanding(base: number, standing: number): number {
  return Math.max(0, roundHalfToEven((base * (100 + standingUpkeepPct(standing))) / 100))
}
