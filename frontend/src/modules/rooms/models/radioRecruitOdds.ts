/** What a recruitment broadcast can attract, in one line the player can act on. */

/** The studio tier that unlocks legendary visitors; the odds themselves come from the server. */
const LEGENDARY_UNLOCK_TIER = 3

function percent(chance: number): string {
  return `${Number((chance * 100).toFixed(2))}%`
}

/**
 * Turn the served odds into copy.
 *
 * The server decides which odds apply (the best staffed studio tier); this only explains them.
 * A zero legendary chance is not a detail to hide: the tier that unlocks it is the upgrade the
 * player is weighing, so the line names the requirement instead of staying silent.
 */
export function describeRecruitOdds(
  tier: number,
  rareChance: number,
  legendaryChance: number
): string | null {
  if (tier <= 0) return null
  const rare = `Rare ${percent(rareChance)}`
  if (legendaryChance > 0) {
    return `Tier ${tier} studio · ${rare} · Legendary ${percent(legendaryChance)}`
  }
  if (tier < LEGENDARY_UNLOCK_TIER) {
    return `Tier ${tier} studio · ${rare} · Legendary: tier-3 studio only`
  }
  return `Tier ${tier} studio · ${rare}`
}
