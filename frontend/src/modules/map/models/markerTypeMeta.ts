import { NEUTRAL_PLACE_ICON, serverIconName } from '@/core/icons/server-icons'
import type { WastelandLocationWithDwellers } from './map'

export { NEUTRAL_PLACE_ICON }

export type MarkerType =
  | WastelandLocationWithDwellers['type']
  | 'vault'
  | 'expedition_site'
  | 'combat_zone'
  | 'explorer'

export interface MarkerTypeMeta {
  type: MarkerType
  icon: string
  label: string
}

// Single shared icon for expedition sites: the map, legend and list panel all
// render the same star marker regardless of the site's name.
export const EXPEDITION_SITE_ICON = 'mdi:map-marker-star'

/** Base glyph size in marker user units, before the body scale is applied. At
 *  the default body radius of 4.2 this fills about 64% of the body's width — big
 *  enough for the archetype silhouettes to read at map scale, while the 3.1-radius
 *  selection ring still clears the artwork. */
export const MARKER_GLYPH_SIZE = 5.4

/**
 * Place markers draw on a 72% body: the backing disc, selection rings, badges
 * and label shrink together, while the glyph keeps its size so the archetype
 * icon stays legible inside a smaller footprint. The invisible hit area does
 * not shrink — smaller visuals must not cost easier clicking.
 */
export const PLACE_MARKER_BODY_SCALE = 0.72

export const MARKER_TYPES: readonly MarkerTypeMeta[] = [
  { type: 'home_vault', icon: 'mdi:home-city', label: 'Home Vault' },
  { type: 'origin', icon: 'mdi:flag', label: 'Origin' },
  { type: 'visited', icon: 'mdi:eye', label: 'Visited' },
  { type: 'discovery', icon: 'mdi:map-marker-question', label: 'Discovery' },
  { type: 'vault', icon: 'mdi:radioactive', label: 'Vault Signal' },
  { type: 'expedition_site', icon: EXPEDITION_SITE_ICON, label: 'Expedition Sites' },
  { type: 'combat_zone', icon: 'mdi:sword-cross', label: 'Combat Zone' },
]

const BY_TYPE = new Map<string, MarkerTypeMeta>(MARKER_TYPES.map((meta) => [meta.type, meta]))

export function markerTypeMeta(type: string): MarkerTypeMeta {
  return BY_TYPE.get(type) ?? { type: type as MarkerType, icon: 'mdi:map-marker', label: type }
}

/**
 * Marker icon for a wasteland location: its site-type archetype icon when the
 * catalog has one, else the generic type icon. Keeps map markers consistent with
 * the legend and list panel, which already render archetype icons.
 */
export function locationMarkerIcon(
  type: string,
  groupKey: string | null | undefined,
  groupIconByKey: ReadonlyMap<string, string>
): string {
  if (groupKey) {
    const groupIcon = groupIconByKey.get(groupKey)
    // Guarded: the name comes from the server, and an unbundled glyph renders blank.
    if (groupIcon) return serverIconName(groupIcon)
  }
  // `origin`/`visited`/`discovery` are discovery states, not identities: a place
  // without an archetype must not borrow a flag, an eye or a question mark.
  if (type === 'origin' || type === 'visited' || type === 'discovery') {
    return NEUTRAL_PLACE_ICON
  }
  return markerTypeMeta(type).icon
}
