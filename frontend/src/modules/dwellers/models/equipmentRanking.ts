import type { Outfit } from '@/modules/combat/models/equipment'

/** The SPECIAL fields an outfit can boost, in the codebase's canonical order. */
const SPECIAL_BONUS_KEYS = [
  'strength',
  'perception',
  'endurance',
  'charisma',
  'intelligence',
  'agility',
  'luck',
] as const

type SpecialBonusKey = (typeof SPECIAL_BONUS_KEYS)[number]

/**
 * Resolve the room ability to a known SPECIAL key. Rooms store lower-case
 * abilities, but callers may pass any casing; anything else ranks by total only.
 */
function normalizeAbility(ability: string | null | undefined): SpecialBonusKey | null {
  if (!ability) return null
  const key = ability.toLowerCase()
  return SPECIAL_BONUS_KEYS.find((stat) => stat === key) ?? null
}

/** An outfit's bonus in one stat; absent fields count as zero. */
function bonusFor(outfit: Outfit, key: SpecialBonusKey): number {
  const bonus = outfit[key]
  return typeof bonus === 'number' && Number.isFinite(bonus) ? bonus : 0
}

/** Sum of every SPECIAL bonus the outfit grants. */
function totalSpecialBonus(outfit: Outfit): number {
  return SPECIAL_BONUS_KEYS.reduce((total, key) => total + bonusFor(outfit, key), 0)
}

function compareNames(a: Outfit, b: Outfit): number {
  if (a.name === b.name) return 0
  return a.name < b.name ? -1 : 1
}

/**
 * Order outfits so the ones boosting the working room's stat come first: primary
 * is the bonus in `ability`, then the outfit's total SPECIAL bonus, then name.
 * Without a known ability the list still reads usefully — total SPECIAL, then name.
 * Returns a new array; the caller's list (often a store getter) is never reordered.
 */
export function rankOutfitsForAbility(
  outfits: Outfit[],
  ability: string | null | undefined
): Outfit[] {
  const primary = normalizeAbility(ability)
  return [...outfits].sort((a, b) => {
    if (primary) {
      const delta = bonusFor(b, primary) - bonusFor(a, primary)
      if (delta !== 0) return delta
    }
    const totalDelta = totalSpecialBonus(b) - totalSpecialBonus(a)
    if (totalDelta !== 0) return totalDelta
    return compareNames(a, b)
  })
}
