/**
 * Glyphs the API can name.
 *
 * `scripts/icon-subset.mjs` builds the offline subset from `prefix:name` literals in `src/`,
 * which works because every icon the app renders itself is written out. Map markers are the
 * exception: their glyph arrives as data — a place group's `icon` field, seeded from
 * `backend/app/data/places/place_groups.json`. A name that never appears in `src/` is never
 * bundled, and `<Icon>` then renders nothing: ten place archetypes (city, gas station, supermarket,
 * metro, landmark, ruin, exclusion zone, wasteland site, observation facility, entertainment) drew
 * blank markers in production for exactly that reason.
 *
 * So every server-named glyph is declared here. `server-icons.test.ts` keeps this list honest in
 * both directions: each name must be in the shipped subset, and every icon the backend seeds must
 * be in this list.
 *
 * Archetype glyphs come from the `fallout` collection (`core/icons/fallout-map.json`), which the
 * map route registers; that keeps marker art in the map chunk. The guard still applies: a name
 * outside this list degrades to the neutral pin instead of a blank marker.
 */

/** `place_groups.json` in the backend catalogue, one glyph per place archetype. */
export const PLACE_GROUP_ICONS = [
  'fallout:map_settlement',
  'fallout:map_city',
  'fallout:map_redrocket',
  'fallout:map_goodneighbor',
  'fallout:map_factory',
  'fallout:map_mta',
  'fallout:map_military',
  'fallout:map_bos',
  'fallout:map_institute',
  'fallout:map_electricaltower',
  'fallout:map_drivein',
  'fallout:map_monument',
  'fallout:map_vault',
  'fallout:map_ruinedbuilding',
  'fallout:map_mountains',
  'fallout:map_radiation',
  'fallout:map_junkyard',
  'fallout:map_observatory',
  'fallout:map_tower',
] as const

/** A place the catalogue has no glyph for: a pin still carries the marker's meaning. */
export const NEUTRAL_PLACE_ICON = 'mdi:map-marker-outline'

const SERVER_ICONS: ReadonlySet<string> = new Set(PLACE_GROUP_ICONS)

/**
 * A server-named glyph, or a neutral pin when the name is not in the shipped subset.
 *
 * The fallback is the point: an unbundled name must degrade to a legible marker, never to an
 * empty one. A blank marker reads as broken data, which is worse than a generic pin.
 */
export function serverIconName(
  name: string | null | undefined,
  fallback: string = NEUTRAL_PLACE_ICON
): string {
  return name && SERVER_ICONS.has(name) ? name : fallback
}
