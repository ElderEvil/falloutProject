import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { PLACE_GROUP_ICONS, serverIconName } from '@/core/icons/server-icons'
import subset from '@/core/icons/offline-icons.json'

const glyphNames = (prefix: 'mdi'): Set<string> => {
  const collection = (subset as Record<string, { icons?: object; aliases?: object }>)[prefix]
  return new Set([...Object.keys(collection.icons ?? {}), ...Object.keys(collection.aliases ?? {})])
}

/** The backend catalogue the map's place-group icons are seeded from. */
const CATALOGUE = resolve(__dirname, '../../../../../backend/app/data/places/place_groups.json')

describe('server-named icons', () => {
  it('ships every glyph the API can name', () => {
    const shipped = glyphNames('mdi')

    // A server name missing from the subset renders an empty marker, not a fallback.
    expect(PLACE_GROUP_ICONS.filter((icon) => !shipped.has(icon.split(':', 2)[1]!))).toEqual([])
  })

  it.skipIf(!existsSync(CATALOGUE))('covers every place group the backend seeds', () => {
    const groups = JSON.parse(readFileSync(CATALOGUE, 'utf8')) as Array<{ icon?: string }>
    const declared = new Set<string>(PLACE_GROUP_ICONS)
    const seeded = groups.map((group) => group.icon).filter((icon): icon is string => !!icon)

    // Adding an archetype to the catalogue without declaring its glyph is the same bug again.
    expect(seeded.filter((icon) => !declared.has(icon))).toEqual([])
  })

  it('falls back to a pin rather than an empty glyph', () => {
    expect(serverIconName('mdi:city')).toBe('mdi:city')
    expect(serverIconName('mdi:glyph-nobody-bundled')).toBe('mdi:map-marker-outline')
    expect(serverIconName(null)).toBe('mdi:map-marker-outline')
  })
})
