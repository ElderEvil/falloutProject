import { describe, expect, it } from 'vite-plus/test'
import {
  applyLegendaryArtPreference,
  CLASSIC_LEGENDARY_PORTRAIT_PREFIX,
} from '@/modules/dwellers/utils/legendaryPortraitArt'

const LEGENDARY = '/static/legendary_dweller_images/FOS_Dw_Butch.png'
const CLASSIC = '/static/legendary_dweller_images/classic/FOS_Dw_Butch.png'

describe('applyLegendaryArtPreference', () => {
  it('rewrites a legendary portrait to classic art when enabled', () => {
    expect(applyLegendaryArtPreference(LEGENDARY, true)).toBe(CLASSIC)
    expect(CLASSIC_LEGENDARY_PORTRAIT_PREFIX).toBe('/static/legendary_dweller_images/classic/')
  })

  it('leaves an already-classic portrait unchanged', () => {
    expect(applyLegendaryArtPreference(CLASSIC, true)).toBe(CLASSIC)
  })

  it('keeps the new art when classic is off', () => {
    expect(applyLegendaryArtPreference(LEGENDARY, false)).toBe(LEGENDARY)
  })

  it.each([
    '/static/dweller_images/base/FOS_Dw_Default_Human_Male.webp',
    '/static/dweller_thumbnails/base/lucy.webp',
    'https://example.com/upload.png',
    'data:image/png;base64,abc',
    'blob:http://localhost/abc',
    'example.com/lucy.png',
  ])('leaves non-legendary source %s untouched', (url) => {
    expect(applyLegendaryArtPreference(url, true)).toBe(url)
  })

  it('passes null and undefined through unchanged', () => {
    expect(applyLegendaryArtPreference(null, true)).toBeNull()
    expect(applyLegendaryArtPreference(undefined, true)).toBeUndefined()
  })
})

it('preserves a saved barbershop cut when classic portraits are enabled', () => {
  const url = '/static/legendary_dweller_images/spikes/FOS_Dw_Bittercup.webp'
  expect(applyLegendaryArtPreference(url, true)).toBe(url)
})
