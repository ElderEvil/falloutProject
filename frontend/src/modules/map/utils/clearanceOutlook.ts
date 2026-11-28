export type ClearanceBand = 'blocked' | 'repelled' | 'costly' | 'clean'

export interface ClearanceProfile {
  partyCount: number
  partyPower: number
  minParty: number
  requiredPower: number
  completePower: number
}

export interface ClearanceOutlook {
  band: ClearanceBand
  shortfall: number
}

export function getClearanceOutlook(profile: ClearanceProfile): ClearanceOutlook | null {
  const { partyCount, partyPower, minParty, requiredPower, completePower } = profile
  const values = [partyCount, partyPower, minParty, requiredPower, completePower]
  if (values.some((value) => !Number.isFinite(value))) return null
  if (minParty < 1 || requiredPower <= 0 || completePower < requiredPower) return null

  if (partyCount < minParty) return { band: 'blocked', shortfall: minParty - partyCount }
  if (partyPower >= completePower) return { band: 'clean', shortfall: 0 }
  if (partyPower >= requiredPower) return { band: 'costly', shortfall: 0 }
  return { band: 'repelled', shortfall: 0 }
}

/**
 * Neumaier compensated summation, matching CPython 3.12+ `sum()` used by the
 * resolver. A naive reduce can disagree at a band boundary: [2.8, 5.6, 4.6] is
 * 13.0 server-side and 12.999999999999998 with a plain loop.
 */
export function sumCombatPower(values: readonly number[]): number {
  let sum = 0
  let compensation = 0
  for (const value of values) {
    const next = sum + value
    compensation += Math.abs(sum) >= Math.abs(value) ? sum - next + value : value - next + sum
    sum = next
  }
  return sum + compensation
}

/**
 * Floored and marked approximate: the resolver compares raw floats, and
 * `6 * 1.3 = 7.800000000000001` can leave a party just below a threshold that
 * prints identically. The band badge is the authoritative verdict.
 */
export function formatPower(value: number): string {
  return `~${Math.floor(value * 100) / 100}`
}
