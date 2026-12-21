/** A storage row needs only the displayed fields to be searched or sorted. */
export interface FilterableStorageItem {
  name?: string | null
  rarity?: string | null
  value?: number | null
  damage_min?: number | null
  damage_max?: number | null
}

export type StorageSortKey = 'name' | 'value' | 'damage' | 'rarity'

export interface StorageFilterOptions {
  /** Case-insensitive substring match on the item name. */
  query?: string
  /** Exact rarity match ("common", "rare", "legendary"); empty means every rarity. */
  rarity?: string
  /** Empty keeps the order the vault returned. */
  sort?: StorageSortKey | ''
}

const RARITY_RANK: Record<string, number> = { common: 0, rare: 1, legendary: 2 }

const damageOf = (item: FilterableStorageItem): number => {
  if (typeof item.damage_max === 'number') return item.damage_max
  if (typeof item.damage_min === 'number') return item.damage_min
  return 0
}

const rarityRank = (item: FilterableStorageItem): number =>
  RARITY_RANK[(item.rarity ?? '').trim().toLowerCase()] ?? -1

/** Filters and sorts storage rows by the fields the cards display; never mutates the input. */
export function filterStorageItems<T>(
  entries: T[],
  options: StorageFilterOptions & { getItem?: (entry: T) => FilterableStorageItem }
): T[] {
  // Plain callers pass the item itself, which already satisfies this shape.
  // eslint-disable-next-line typescript/no-unsafe-type-assertion -- no accessor means T extends FilterableStorageItem
  const getItem = options.getItem ?? ((entry: T) => entry as unknown as FilterableStorageItem)
  const query = (options.query ?? '').trim().toLowerCase()
  const rarity = (options.rarity ?? '').trim().toLowerCase()

  const filtered = entries.filter((entry) => {
    const item = getItem(entry)
    if (query && !(item.name ?? '').toLowerCase().includes(query)) return false
    if (rarity && (item.rarity ?? '').trim().toLowerCase() !== rarity) return false
    return true
  })

  if (!options.sort) return filtered

  const sort = options.sort
  return [...filtered].sort((a, b) => {
    const left = getItem(a)
    const right = getItem(b)
    switch (sort) {
      case 'name':
        return (left.name ?? '').localeCompare(right.name ?? '')
      case 'value':
        return (right.value ?? 0) - (left.value ?? 0)
      case 'damage':
        return damageOf(right) - damageOf(left)
      case 'rarity':
        return rarityRank(right) - rarityRank(left)
      default:
        return 0
    }
  })
}
