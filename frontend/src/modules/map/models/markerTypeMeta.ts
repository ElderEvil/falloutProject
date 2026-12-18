import { NEUTRAL_PLACE_ICON, serverIconName } from '@/core/icons/server-icons'
import type { WastelandLocationWithDwellers } from './map'

export { NEUTRAL_PLACE_ICON }

export type MarkerType =
  | WastelandLocationWithDwellers['type']
  | 'vault'
  | 'expedition_site'
  | 'combat_zone'
  | 'explorer'
  | 'tollbooth'

export interface MarkerTypeMeta {
  type: MarkerType
  icon: string
  label: string
}

/** Every real vault, yours or another overseer's: a vault door, never a house or swords. */
export const VAULT_ICON = 'mdi:safe-square'

// Single shared icon for expedition sites: the map, legend and list panel all
// render the same star marker regardless of the site's name.
export const EXPEDITION_SITE_ICON = 'mdi:map-marker-star'

/** Base glyph size in marker user units, before the body scale is applied. At
 *  the default body radius of 4.2 this fills about 52% of the body's width, and
 *  it keeps that share wherever the body is scaled down. */
export const MARKER_GLYPH_SIZE = 4.4

/**
 * Place markers draw on a 72% body: the backing disc, selection rings, badges
 * and label shrink together, while the glyph keeps its size so the archetype
 * icon stays legible inside a smaller footprint. The invisible hit area does
 * not shrink — smaller visuals must not cost easier clicking.
 */
export const PLACE_MARKER_BODY_SCALE = 0.72

export const MARKER_TYPES: readonly MarkerTypeMeta[] = [
  { type: 'home_vault', icon: VAULT_ICON, label: 'Home Vault' },
  { type: 'origin', icon: 'mdi:flag', label: 'Origin' },
  { type: 'visited', icon: 'mdi:eye', label: 'Visited' },
  { type: 'discovery', icon: 'mdi:map-marker-question', label: 'Discovery' },
  { type: 'vault', icon: VAULT_ICON, label: 'Vault Signal' },
  { type: 'expedition_site', icon: EXPEDITION_SITE_ICON, label: 'Expedition Sites' },
  { type: 'combat_zone', icon: 'mdi:sword-cross', label: 'Combat Zone' },
]

const BY_TYPE = new Map<string, MarkerTypeMeta>(MARKER_TYPES.map((meta) => [meta.type, meta]))

export function markerTypeMeta(type: string): MarkerTypeMeta {
  return BY_TYPE.get(type) ?? { type: type as MarkerType, icon: 'mdi:map-marker', label: type }
}

/** Whole words in an ungrouped place's name that pick its icon, first hit wins. */
const NAME_ICONS: readonly [readonly string[], string][] = [
  [['camp', 'campsite', 'tent', 'tents'], 'mdi:tent'],
  [['truck', 'convoy', 'trucks'], 'mdi:truck'],
  [['car', 'wreck', 'wreckage', 'junkyard'], 'mdi:car-side'],
  [['bus'], 'mdi:bus-side'],
  [['train', 'rail', 'railway', 'depot', 'yard'], 'mdi:train'],
  [['subway', 'metro', 'tunnel'], 'mdi:subway-variant'],
  [['bridge', 'overpass', 'interchange', 'crossing'], 'mdi:bridge'],
  [['relay', 'radio', 'antenna', 'mast', 'tower', 'beacon', 'signal'], 'mdi:radio-tower'],
  [['mill', 'windmill', 'turbine'], 'mdi:wind-turbine'],
  [['farm', 'barn', 'ranch', 'homestead'], 'mdi:barn'],
  [['silo', 'silos'], 'mdi:silo'],
  [['shack', 'cabin', 'hut', 'house', 'cottage', 'lodge'], 'mdi:cabin-a-frame'],
  [['church', 'chapel', 'shrine', 'cathedral'], 'mdi:church'],
  [['grave', 'graves', 'cemetery', 'graveyard', 'tomb', 'crypt'], 'mdi:grave-stone'],
  [['hospital', 'clinic', 'infirmary'], 'mdi:hospital-building'],
  [['school', 'academy'], 'mdi:school'],
  [['library', 'archive', 'archives'], 'mdi:library'],
  [['diner', 'cafe', 'bar', 'saloon', 'restaurant', 'kitchen'], 'mdi:silverware-fork-knife'],
  [['motel', 'hotel', 'inn'], 'mdi:bed'],
  [['shop', 'store', 'mart', 'market', 'stall', 'trading'], 'mdi:storefront'],
  [['well', 'pump', 'waterworks', 'reservoir', 'dam'], 'mdi:water-well'],
  [['lake', 'river', 'pond', 'creek', 'bog', 'swamp', 'marsh', 'shore', 'beach'], 'mdi:waves'],
  [['dock', 'pier', 'harbor', 'harbour', 'marina', 'boat', 'wharf'], 'mdi:sail-boat'],
  [['mine', 'quarry', 'pit'], 'mdi:pickaxe'],
  [
    ['cave', 'hill', 'hills', 'ridge', 'peak', 'mountain', 'cliff', 'canyon', 'mesa'],
    'mdi:image-filter-hdr',
  ],
  [['forest', 'woods', 'grove', 'pines', 'orchard'], 'mdi:pine-tree'],
  [['desert', 'dunes', 'flats', 'badlands'], 'mdi:cactus'],
  [['crash', 'plane', 'airfield', 'airport', 'hangar'], 'mdi:airplane'],
  [['rocket', 'launch'], 'mdi:rocket'],
  [['bunker', 'shelter'], VAULT_ICON],
  [['lab', 'laboratory'], 'mdi:flask'],
]
/** Ungrouped places with no telling word still differ from each other, each always the same. */
const NAME_FALLBACKS = ['mdi:barrel', 'mdi:sign-caution', 'mdi:traffic-cone'] as const

/** FNV-1a over the name, so a place always draws the same fallback. */
function nameHash(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193)
  return h >>> 0
}

function iconFromName(name: string): string {
  const words = name
    .normalize('NFKC')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
  const hit = NAME_ICONS.find(([keys]) => keys.some((key) => words.includes(key)))
  if (hit) return hit[1]
  return words.length
    ? NAME_FALLBACKS[nameHash(words.join(' ')) % NAME_FALLBACKS.length]
    : NEUTRAL_PLACE_ICON
}

const UNGROUPED = 'wasteland_site'

/**
 * Marker icon for a wasteland location: its archetype icon from the catalog, or for an ungrouped place one
 * picked from the words of its name. Keeps map markers consistent with the legend and list panel.
 */
export function locationMarkerIcon(
  type: string,
  groupKey: string | null | undefined,
  groupIconByKey: ReadonlyMap<string, string>,
  name = ''
): string {
  if (type === 'home_vault') return VAULT_ICON
  if (groupKey && groupKey !== UNGROUPED) {
    const groupIcon = groupIconByKey.get(groupKey)
    // Guarded: the name comes from the server, and an unbundled glyph renders blank.
    if (groupIcon) return serverIconName(groupIcon)
  }
  if (type === 'origin' || type === 'visited' || type === 'discovery') return iconFromName(name)
  return markerTypeMeta(type).icon
}
