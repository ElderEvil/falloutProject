import type { CollectibleSetProgressRead, WastelandLocationWithDwellers } from '../models/map'

/**
 * Discovery-only visibility contract for the production map.
 *
 * Production has no explored-cell fog: a place is "known" once discovery/unlock
 * records it. Unknown places stay visible only as anonymous hints (position shown,
 * identity and actions withheld). This is the single rule for rendering, selection,
 * routing, ETA, and the index — do not re-derive it at call sites.
 */
export interface VisibilityInput {
  type: string
  is_unlocked?: boolean
}

/** Known identity: the home vault (always) or any unlocked location. */
export function isKnownLocation(loc: VisibilityInput): boolean {
  return loc.type === 'home_vault' || loc.is_unlocked !== false
}

/** Shown as an anonymous hint: a place that is not known and not already a signal. */
export function isHintLocation(loc: VisibilityInput): boolean {
  return loc.type !== 'home_vault' && loc.type !== 'vault' && !loc.is_unlocked
}

/** Known, clearable place whose clearing cooldown has ended. */
export function isReadyToClear(loc: WastelandLocationWithDwellers): boolean {
  const state = loc.clear_state
  return (
    loc.type !== 'home_vault' &&
    isKnownLocation(loc) &&
    !loc.dispatch_in_progress &&
    !!state?.clearable &&
    (!state.cleared || state.time_remaining_seconds <= 0)
  )
}

/** One site can roll the same material more than once. Count destinations, not rolls. */
export function lootDestinations(
  locations: WastelandLocationWithDwellers[],
  sets: CollectibleSetProgressRead[]
) {
  const sites = locations.filter((loc) => loc.type !== 'home_vault' && isKnownLocation(loc))
  const known = new Set(sites.map((loc) => loc.id))
  const options = new Map<string, Set<string>>()
  function add(label: string, id: string) {
    const ids = options.get(label) ?? new Set<string>()
    ids.add(id)
    options.set(label, ids)
  }
  for (const set of sets) {
    for (const item of set.items ?? []) {
      if (!item.found && item.location_id && known.has(item.location_id)) {
        add(`Missing ${set.set.replaceAll('_', ' ')}`, item.location_id)
      }
    }
  }
  for (const site of sites) {
    for (const roll of site.clear_state?.loot_preview ?? []) {
      for (const raw of [roll.item_type, ...roll.junk_types, ...roll.weapon_types]) {
        const label = raw.replaceAll('_', ' ')
        add(label.charAt(0).toUpperCase() + label.slice(1), site.id)
      }
    }
  }
  return options
}
