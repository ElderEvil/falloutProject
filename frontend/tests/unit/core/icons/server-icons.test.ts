import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { PLACE_GROUP_ICONS, serverIconName } from '@/core/icons/server-icons'
import subset from '@/core/icons/offline-icons.json'
import mapIcons from '@/core/icons/fallout-map.json'

type Collection = Record<string, { icons?: object; aliases?: object }>

/**
 * Shipped glyph names per prefix. The boot subset nests collections by prefix; the map's
 * collection is a single collection at the root.
 */
const glyphNames = (prefix: 'mdi' | 'fallout'): Set<string> => {
  const collection = (prefix === 'mdi' ? subset : mapIcons) as unknown as Collection
  const shipped = (collection[prefix] ?? collection) as NonNullable<Collection[string]>
  return new Set([...Object.keys(shipped.icons ?? {}), ...Object.keys(shipped.aliases ?? {})])
}

/** The backend catalogue the map's place-group icons are seeded from. */
const CATALOGUE = resolve(__dirname, '../../../../../backend/app/data/places/place_groups.json')

describe('server-named icons', () => {
  it('ships every glyph the API can name', () => {
    // A server name missing from its collection renders an empty marker, not a fallback.
    const missing = PLACE_GROUP_ICONS.filter((icon) => {
      const [prefix, name] = icon.split(':', 2)
      return !glyphNames(prefix as 'mdi' | 'fallout').has(name!)
    })
    expect(missing).toEqual([])
  })

  it.skipIf(!existsSync(CATALOGUE))('covers every place group the backend seeds', () => {
    const groups = JSON.parse(readFileSync(CATALOGUE, 'utf8')) as Array<{ icon?: string }>
    const declared = new Set<string>(PLACE_GROUP_ICONS)
    const seeded = groups.map((group) => group.icon).filter((icon): icon is string => !!icon)

    // Adding an archetype to the catalogue without declaring its glyph is the same bug again.
    expect(seeded.filter((icon) => !declared.has(icon))).toEqual([])
  })

  it('falls back to a pin rather than an empty glyph', () => {
    expect(serverIconName('fallout:map_city')).toBe('fallout:map_city')
    expect(serverIconName('mdi:city')).toBe('mdi:map-marker-outline')
    expect(serverIconName('fallout:map_nobody_drew')).toBe('mdi:map-marker-outline')
    expect(serverIconName(null)).toBe('mdi:map-marker-outline')
  })
})
