import type { components } from '@/core/types/api.generated'

/**
 * The bootstrapped schema predates the crafted-item stats, and regenerating the whole file would
 * pull in unrelated API drift (pending petition/notification changes), so the three new fields are
 * merged here until the next full type sync.
 */
export type CraftingRecipe = components['schemas']['CraftingRecipeRead'] & {
  damage_min?: number | null
  damage_max?: number | null
  special?: Record<string, number>
}
export type CraftResult = components['schemas']['CraftResultRead']
export type CraftingOrder = components['schemas']['CraftingOrderRead']
export type CraftableItemType = 'weapon' | 'outfit' | 'theme'
