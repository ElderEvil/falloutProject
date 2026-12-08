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
 */

/** `place_groups.json` in the backend catalogue, one glyph per place archetype. */
export const PLACE_GROUP_ICONS = [
  'mdi:home-group',
  'mdi:city',
  'mdi:gas-station',
  'mdi:cart',
  'mdi:factory',
  'mdi:subway-variant',
  'mdi:shield-sword',
  'mdi:shield',
  'mdi:flask',
  'mdi:lightning-bolt',
  'mdi:ferris-wheel',
  'mdi:bank',
  'mdi:radioactive',
  'mdi:wall',
  'mdi:map',
  'mdi:fence',
  'mdi:sign-direction',
  'mdi:monitor-eye',
  'mdi:office-building',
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
