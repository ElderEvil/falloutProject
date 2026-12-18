import { describe, it, expect } from 'vite-plus/test'
import {
  EXPEDITION_SITE_ICON,
  MARKER_TYPES,
  locationMarkerIcon,
  markerTypeMeta,
} from '@/modules/map/models/markerTypeMeta'

describe('markerTypeMeta', () => {
  it('exposes the seven marker types in display order', () => {
    expect(MARKER_TYPES.map((meta) => meta.type)).toEqual([
      'home_vault',
      'origin',
      'visited',
      'discovery',
      'vault',
      'expedition_site',
      'combat_zone',
    ])
  })

  it.each([
    ['discovery', 'mdi:map-marker-question', 'Discovery'],
    ['expedition_site', EXPEDITION_SITE_ICON, 'Expedition Sites'],
  ])('returns the registry icon and label for %s', (type, icon, label) => {
    expect(markerTypeMeta(type)).toEqual({ type, icon, label })
  })

  it('shares the expedition-site icon constant with the registry', () => {
    expect(EXPEDITION_SITE_ICON).toBe('mdi:map-marker-star')
    expect(markerTypeMeta('expedition_site').icon).toBe(EXPEDITION_SITE_ICON)
  })

  it('falls back to a generic marker for an unknown type', () => {
    const meta = markerTypeMeta('mystery')
    expect(meta.icon).toBe('mdi:map-marker')
    expect(meta.label).toBe('mystery')
  })

  it('prefers the site-type archetype icon when the location has one', () => {
    const icons = new Map([['gas_station', 'mdi:gas-station']])
    expect(locationMarkerIcon('discovery', 'gas_station', icons)).toBe('mdi:gas-station')
  })

  it.each([
    ['Abandoned Campsite', 'mdi:tent'],
    ['Roadside Supply Truck', 'mdi:truck'],
    ['Forgotten Shack', 'mdi:cabin-a-frame'],
    ['Collapsed Subway', 'mdi:subway-variant'],
    ['Old Relay Hill', 'mdi:radio-tower'],
    ['Saw-Mill', 'mdi:wind-turbine'],
  ])("picks an ungrouped place's icon from the words of its name: %s", (name, icon) => {
    const icons = new Map([['wasteland_site', 'mdi:barrel']])
    expect(locationMarkerIcon('origin', null, icons, name)).toBe(icon)
    expect(locationMarkerIcon('visited', 'wasteland_site', icons, name)).toBe(icon)
  })

  it('gives an ungrouped place with no telling word a stable fallback, and a nameless one a pin', () => {
    const icons = new Map<string, string>()
    const icon = locationMarkerIcon('origin', null, icons, 'Campbell Quietude')
    expect(['mdi:barrel', 'mdi:sign-caution', 'mdi:traffic-cone']).toContain(icon)
    expect(locationMarkerIcon('origin', null, icons, 'Campbell Quietude')).toBe(icon)
    expect(locationMarkerIcon('discovery', null, icons)).toBe('mdi:map-marker-outline')
  })

  it('keeps the semantic icon for vaults and home vaults', () => {
    const icons = new Map<string, string>()
    expect(locationMarkerIcon('home_vault', 'vault_tec', icons)).toBe('mdi:safe-square')
    expect(locationMarkerIcon('vault', null, icons)).toBe('mdi:safe-square')
  })
})
