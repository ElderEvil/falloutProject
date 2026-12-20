import { describe, expect, it } from 'vite-plus/test'
import {
  PARTY_ID,
  SITE_FILTERS,
  TERRAIN_SCENARIOS,
  biomeBytes,
  biomeCounts,
  decodeBase64Bytes,
  elevationBytes,
  partyPosition,
  placeById,
  pointAlongPolyline,
  roadRouteBetween,
  scenarioById,
  terrainAtlas,
  waterBytes,
} from '@/modules/map/dev/terrainFixture'

describe('blueprint terrain fixture', () => {
  it('decodes one byte per cell for elevation, water and biome layers', () => {
    const cells = terrainAtlas.width * terrainAtlas.height
    expect(cells).toBe(384 * 384)
    expect(elevationBytes).toHaveLength(cells)
    expect(waterBytes).toHaveLength(cells)
    expect(biomeBytes).toHaveLength(cells)
    expect(decodeBase64Bytes(terrainAtlas.elevation)).toEqual(elevationBytes)
  })

  it('covers the whole grid in biome counts and terrain stats', () => {
    const total = Object.values(biomeCounts).reduce((sum, count) => sum + count, 0)
    expect(total).toBe(elevationBytes.length)
    expect(terrainAtlas.stats.landCells + terrainAtlas.stats.waterCells).toBe(elevationBytes.length)
    expect(terrainAtlas.stats.riverLines).toBe(terrainAtlas.rivers.length)
  })

  it('keeps every place in its declared region and every route endpoint on a place', () => {
    const regionIds = new Set(terrainAtlas.regions.map((region) => region.id))
    const placeIds = new Set(terrainAtlas.places.map((place) => place.id))
    for (const place of terrainAtlas.places) {
      expect(regionIds.has(place.regionId)).toBe(true)
    }
    for (const route of [...terrainAtlas.roads, ...terrainAtlas.rails]) {
      expect(placeIds.has(route.from)).toBe(true)
      expect(placeIds.has(route.to)).toBe(true)
      expect(route.points.length).toBeGreaterThanOrEqual(2)
      expect(Array.isArray(route.bridges)).toBe(true)
      expect(Array.isArray(route.tunnels)).toBe(true)
      for (const bridge of route.bridges) expect(bridge.length).toBeGreaterThanOrEqual(2)
      for (const tunnel of route.tunnels) expect(tunnel.length).toBeGreaterThanOrEqual(2)
    }
    expect(terrainAtlas.roads.some((route) => route.bridges.length > 0)).toBe(true)
    expect(terrainAtlas.roads.some((route) => route.tunnels.length > 0)).toBe(true)
  })

  it('escalates known places from early survey to fully charted', () => {
    const counts = TERRAIN_SCENARIOS.map((scenario) => scenario.knownPlaceIds.length)
    expect(counts[0]).toBeLessThan(counts[1]!)
    expect(counts[1]).toBeLessThan(counts[2]!)
    expect(scenarioById('unveiled').clearAll).toBe(true)
  })

  it('finds the road route from home to Vault 12 through the Bazaar', () => {
    const route = roadRouteBetween(terrainAtlas.roads, 'home', 'vault-12')
    expect(route).not.toBeNull()
    const vault12 = placeById('vault-12')!
    const bazaar = placeById('bazaar')!
    const last = route!.points[route!.points.length - 1]!
    expect(last[0]).toBeCloseTo(vault12.x, 0)
    expect(last[1]).toBeCloseTo(vault12.y, 0)
    expect(route!.points.some(([x, y]) => Math.hypot(x - bazaar.x, y - bazaar.y) < 0.2)).toBe(true)
    expect(route!.length).toBeGreaterThan(0)
    expect(roadRouteBetween(terrainAtlas.roads, 'home', 'not-a-place')).toBeNull()
    expect(roadRouteBetween(terrainAtlas.roads, 'home', 'home')).toEqual({ points: [], length: 0 })
  })

  it('interpolates a point along a polyline and places the party on the Coyote Wash road', () => {
    expect(
      pointAlongPolyline(
        [
          [0, 0],
          [10, 0],
        ],
        0.5
      )
    ).toEqual([5, 0])
    expect(pointAlongPolyline([], 0.5)).toBeNull()
    const party = partyPosition(['home', 'coyote-wash'])
    expect(party).not.toBeNull()
    const coyote = placeById('coyote-wash')!
    const home = placeById('home')!
    expect(Math.hypot(party![0] - home.x, party![1] - home.y)).toBeGreaterThan(1)
    expect(Math.hypot(party![0] - coyote.x, party![1] - coyote.y)).toBeGreaterThan(1)
    expect(partyPosition(['home'])).toBeNull()
    expect(PARTY_ID).toBe('party-1')
  })

  it('exposes one filter entry for every site category used by places', () => {
    const filters = new Set(SITE_FILTERS.map((entry) => entry.id))
    for (const place of terrainAtlas.places) {
      expect(filters.has(place.category)).toBe(true)
    }
  })
})
