/** What a recruitment broadcast can attract, in copy the player can act on. */

/** Studio tiers stop here; no higher tier exists to recommend. */
const MAX_STUDIO_TIER = 3

export interface RecruitOddsCopy {
  headline: string
  note: string
}

/**
 * Recycling restores a soft-deleted dweller with its original rarity and skips the rarity roll,
 * so the served odds describe fresh recruits only. Saying so beats a number that overstates the
 * payout.
 */
const RECYCLED_NOTE = 'Fresh recruits only — recycled survivors keep their own rarity.'

function percent(chance: number): string {
  return `${Number((chance * 100).toFixed(2))}%`
}

/**
 * Turn the served odds into copy.
 *
 * The server decides which odds apply (the best staffed studio tier); this only explains them. A
 * zero legendary chance names the upgrade instead of staying silent, and never claims which tier
 * unlocks legendaries — that rule lives in server config, not here.
 */
export function describeRecruitOdds(
  tier: number,
  rareChance: number,
  legendaryChance: number
): RecruitOddsCopy | null {
  if (tier <= 0) return null
  const rare = `Rare ${percent(rareChance)}`
  let headline = `Tier ${tier} studio · ${rare}`
  if (legendaryChance > 0) {
    headline += ` · Legendary ${percent(legendaryChance)}`
  } else if (tier < MAX_STUDIO_TIER) {
    headline += ' · Legendary answers need an upgraded studio'
  }
  return { headline, note: RECYCLED_NOTE }
}
