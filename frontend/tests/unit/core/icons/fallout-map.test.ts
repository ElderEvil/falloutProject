import { describe, expect, it } from 'vite-plus/test'
import collection from '@/core/icons/fallout-map.json'
import { PLACE_GROUP_ICONS } from '@/core/icons/server-icons'

const icons = (collection as { icons: Record<string, { body: string }> }).icons

describe('map marker collection', () => {
  it('carries artwork for every archetype the map can draw', () => {
    const shipped = new Set(Object.keys(icons))
    const wanted = PLACE_GROUP_ICONS.map((icon) => icon.split(':')[1]!)
    expect(wanted.filter((name) => !shipped.has(name))).toEqual([])
  })

  it('holds inline path markup only', () => {
    // Iconify inlines each body into the marker's <svg>: an image, external reference or
    // nested <style> would duplicate ids, and ids must stay unique across every marker.
    const forbidden = /<(?:image|text|use|script|style|foreignObject)\b|\bid=|\bhref=|url\(/i
    const bodies = Object.entries(icons).map(([name, icon]) => [name, icon.body] as const)
    expect(bodies.filter(([, body]) => forbidden.test(body))).toEqual([])
    expect(bodies.filter(([, body]) => !body.trim())).toEqual([])
  })

  it('is square and registers under its own prefix', () => {
    const { prefix, width, height } = collection as {
      prefix: string
      width: number
      height: number
    }
    expect(prefix).toBe('fallout')
    expect(width).toBe(height)
  })
})
