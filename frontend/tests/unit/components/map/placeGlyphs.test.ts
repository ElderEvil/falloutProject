import { describe, expect, it } from 'vite-plus/test'
import { placeGlyphKey, placeGlyphSrc } from '@/modules/map/models/placeGlyphs'

describe('placeGlyphs', () => {
  it('prints a grouped place with its group drawing, and the home as a house', () => {
    expect(placeGlyphKey('visited', 'settlement', 'Hope Springs')).toBe('settlement')
    expect(placeGlyphKey('home_vault', 'vault_tec', 'Vault 101')).toBe('home_vault')
    expect(placeGlyphKey('visited', 'no_such_group', 'Somewhere')).toBeNull()
  })

  it.each([
    ['Rusty Bridge', 'span'],
    ['Camp Bridge', 'span'],
    ['Old Relay Hill', 'mast'],
    ['Saw-Mill', 'rotor'],
    ['Raider Camp', 'tent'],
  ])('reads %s as a %s by its whole words, in priority order', (name, glyph) => {
    expect(placeGlyphKey('origin', null, name)).toBe(glyph)
    expect(placeGlyphKey('visited', 'wasteland_site', name)).toBe(glyph)
  })

  it('gives other bio places one of three stones, the same one every time', () => {
    const stone = placeGlyphKey('origin', null, 'Campbell Crossing')
    expect(['cairn', 'slab', 'rubble']).toContain(stone)
    expect(placeGlyphKey('origin', null, 'Campbell Crossing')).toBe(stone)
  })

  it('tints only the accent and leaves the ink alone', () => {
    const src = decodeURIComponent(placeGlyphSrc('settlement', '#123456')!)
    expect(src).toContain('fill="#123456"')
    expect(src).not.toContain('currentColor')
    expect(src).toContain('#2a1d12')
    expect(placeGlyphSrc(null, '#123456')).toBeNull()
  })
})
