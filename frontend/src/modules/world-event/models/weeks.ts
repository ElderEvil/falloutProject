/** Icons per week kind live here, not in the API: the offline icon subset is built from source literals. */
const WEEK_ICONS: Record<string, string> = {
  GHOUL_WEEK: 'mdi:skull-outline',
  RADROACH_WEEK: 'mdi:bug-outline',
  RAIDER_WEEK: 'mdi:sword-cross',
  DEATHCLAW_WEEK: 'mdi:paw',
  MOLE_RAT_WEEK: 'mdi:rodent',
  RADSCORPION_WEEK: 'mdi:spider-outline',
  PET_WEEK: 'mdi:dog-side',
  MERCHANT_WEEK: 'mdi:cart-outline',
}

export const weekIcon = (kind?: string | null) => WEEK_ICONS[kind ?? ''] ?? 'mdi:radio-tower'

export interface BountyTier {
  at: number
  caps: number
  reached: boolean
}

/** The bounty ladder from the stored reward list; untiered (pre-week) rewards yield none. */
export function bountyTiers(
  reward: Array<Record<string, unknown>>,
  progress: number
): BountyTier[] {
  return reward
    .filter((entry) => typeof entry.at === 'number')
    .map((entry) => ({
      at: entry.at as number,
      caps: Number(entry.amount ?? 0),
      reached: progress >= (entry.at as number),
    }))
}
