import { decodeBase64Bytes } from '@/modules/map/terrain/contract'
import { describe, expect, it } from 'vite-plus/test'
import {
  HAZARD_ZONES,
  PARTY_ID,
  SITE_FILTERS,
  TERRAIN_SCENARIOS,
  TRAVEL_PLAYTEST_SCENARIOS,
  biomeBytes,
  biomeCounts,
  contaminationAt,
  environmentalHazardAt,
  elevationBytes,
  partyPosition,
  placeById,
  placeThreat,
  pointAlongPolyline,
  revealedRoutes,
  roadClassOf,
  roadRouteBetween,
  routeDanger,
  routeDistancesFrom,
  routeTravelCost,
  scenarioById,
  terrainAtlas,
  waterBytes,
  type TerrainRoute,
} from '@/modules/map/dev/terrainFixture'

function syntheticRoute(id: string, from: string, to: string): TerrainRoute {
  return {
    id,
    kind: 'road',
    from,
    to,
    length: 1,
    points: [
      [0, 0],
      [1, 0],
    ],
    bridges: [],
    tunnels: [],
  }
}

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

  it('populates 48 places with regional quotas and a clean placement report', () => {
    expect(terrainAtlas.places).toHaveLength(48)
    expect(terrainAtlas.placementChecksum.length).toBeGreaterThan(0)
    expect(terrainAtlas.population.totalPlaces).toBe(48)
    expect(terrainAtlas.population.generatedPlaces).toBe(37)
    expect(terrainAtlas.population.quotasMet).toBe(true)
    expect(terrainAtlas.population.deficits).toEqual([])
    expect(terrainAtlas.population.spacingViolations).toBe(0)
    expect(terrainAtlas.population.invalidPlacements).toBe(0)
    expect(terrainAtlas.population.inhabitedConnected).toBe(terrainAtlas.population.inhabitedTotal)
    expect(terrainAtlas.population.byRole).toEqual({
      vault: 6,
      'major-town': 3,
      'minor-settlement': 9,
      industry: 5,
      signal: 4,
      ruin: 13,
      cache: 8,
    })
    expect(terrainAtlas.population.byRegion).toEqual({
      juniper: 7,
      rust: 9,
      saltmarsh: 5,
      ashen: 7,
      divide: 10,
      stackyards: 10,
    })
    expect(terrainAtlas.population.earlyDiscoveries).toBeGreaterThanOrEqual(3)
    expect(terrainAtlas.population.rivalCount).toBeGreaterThanOrEqual(2)
    expect(terrainAtlas.population.nearestRivalDistance).toBeGreaterThan(15)
  })

  it('keeps every place in its declared region and every route endpoint on a graph node', () => {
    const regionIds = new Set(terrainAtlas.regions.map((region) => region.id))
    const placeIds = new Set(terrainAtlas.places.map((place) => place.id))
    const junctionIds = new Set(terrainAtlas.junctions.map((junction) => junction.id))
    const nodeIds = new Set([...placeIds, ...junctionIds])
    expect(terrainAtlas.network.segments).toBe(terrainAtlas.roads.length)
    expect(terrainAtlas.network.junctions).toBe(terrainAtlas.junctions.length)
    expect(terrainAtlas.network.logicalLinks).toBeGreaterThanOrEqual(35)
    expect(terrainAtlas.network.logicalLinks).toBeLessThanOrEqual(39)
    expect(terrainAtlas.network.corridorLinks).toBe(9)
    expect(terrainAtlas.network.requiredCorridorsConnected).toBe(true)
    expect(terrainAtlas.network.corridorDistances['H-3']).toBeLessThanOrEqual(65)
    expect(terrainAtlas.network.roadClasses.highway).toBeGreaterThanOrEqual(6)
    expect(terrainAtlas.network.roadClasses.highway).toBeLessThanOrEqual(8)
    expect(terrainAtlas.network.roadClasses.regional).toBeGreaterThanOrEqual(14)
    expect(terrainAtlas.network.roadClasses.regional).toBeLessThanOrEqual(17)
    expect(terrainAtlas.network.roadClasses.local).toBeGreaterThanOrEqual(14)
    expect(terrainAtlas.network.roadClasses.local).toBeLessThanOrEqual(18)
    expect(terrainAtlas.network.secondaryConnectorCount).toBeGreaterThanOrEqual(3)
    expect(terrainAtlas.network.secondaryConnectorCount).toBeLessThanOrEqual(5)
    expect(terrainAtlas.network.uniqueRoadLength).toBeGreaterThanOrEqual(465)
    expect(terrainAtlas.network.uniqueRoadLength).toBeLessThanOrEqual(510)
    expect(terrainAtlas.network.shortJunctionEdgeCount).toBeLessThanOrEqual(5)
    expect(terrainAtlas.network.maximumSettlementDetour).toBeLessThanOrEqual(2.5)
    expect(terrainAtlas.network.backboneLinks).toBeGreaterThanOrEqual(2)
    expect(terrainAtlas.network.loopLinks).toBeGreaterThanOrEqual(2)
    expect(terrainAtlas.network.loopLinks).toBeLessThanOrEqual(4)
    expect(terrainAtlas.network.segments).toBeGreaterThan(terrainAtlas.network.logicalLinks)
    expect(terrainAtlas.junctions.length).toBeGreaterThan(0)
    for (const place of terrainAtlas.places) {
      expect(regionIds.has(place.regionId)).toBe(true)
      expect(place.role.length).toBeGreaterThan(0)
      expect(place.elevation).toBeGreaterThan(terrainAtlas.seaLevel)
    }
    for (const route of [...terrainAtlas.roads, ...terrainAtlas.rails]) {
      expect(nodeIds.has(route.from)).toBe(true)
      expect(nodeIds.has(route.to)).toBe(true)
      expect(route.points.length).toBeGreaterThanOrEqual(2)
      expect(Array.isArray(route.bridges)).toBe(true)
      expect(Array.isArray(route.tunnels)).toBe(true)
      for (const bridge of route.bridges) expect(bridge.length).toBeGreaterThanOrEqual(2)
      for (const tunnel of route.tunnels) expect(tunnel.length).toBeGreaterThanOrEqual(2)
    }
    expect(terrainAtlas.roads.some((route) => route.bridges.length > 0)).toBe(true)
    expect(terrainAtlas.roads.some((route) => route.tunnels.length > 0)).toBe(true)
    expect(terrainAtlas.roads.some((route) => route.kind === 'trail')).toBe(true)
    expect(terrainAtlas.network.trailLinks).toBeGreaterThan(0)
    const corridorRoutes = terrainAtlas.roads.filter(
      (route) => (route.corridorIds?.length ?? 0) > 0
    )
    expect(corridorRoutes.length).toBeGreaterThan(0)
    for (const route of terrainAtlas.roads) {
      expect(['highway', 'regional', 'local', 'trail']).toContain(route.roadClass)
    }
    const highwayCorridorRoutes = corridorRoutes.filter((route) =>
      route.corridorIds?.some((id) => id === 'H-1' || id === 'H-3')
    )
    expect(highwayCorridorRoutes.length).toBeGreaterThan(0)
    expect(highwayCorridorRoutes.every((route) => route.roadClass === 'highway')).toBe(true)
    const regionalCorridorRoutes = corridorRoutes.filter(
      (route) =>
        route.corridorIds?.includes('R-5') &&
        !route.corridorIds.includes('H-1') &&
        !route.corridorIds.includes('H-3')
    )
    expect(regionalCorridorRoutes.length).toBeGreaterThan(0)
    expect(regionalCorridorRoutes.every((route) => route.roadClass === 'regional')).toBe(true)
    const trailRoutes = terrainAtlas.roads.filter((route) => route.kind === 'trail')
    expect(trailRoutes.length).toBeGreaterThan(0)
    for (const route of trailRoutes) expect(route.tunnels).toHaveLength(0)
  })

  it('climbs to Tirefire Yard in bends rather than straight up the slope', () => {
    const climb = roadRouteBetween(
      terrainAtlas.roads,
      'saltmarsh-industry-01',
      'stackyards-industry-02'
    )!
    const [from, to] = ['saltmarsh-industry-01', 'stackyards-industry-02'].map((id) =>
      placeById(id)!
    )
    expect(climb.length).toBeGreaterThan(1.3 * Math.hypot(to.x - from.x, to.y - from.y))
    const road = terrainAtlas.roads.find(({ id }) => id === climb.segments[0]!.routeId)!
    expect(road.bridges).toHaveLength(0)
    expect(road.tunnels).toHaveLength(0)
  })

  it('gives Vault 42 one access road and a straight paved run from Coyote Wash to Bazaar', () => {
    const roads = terrainAtlas.roads
    expect(roads.filter((r) => r.from === 'home' || r.to === 'home')).toHaveLength(1)
    const run = roadRouteBetween(roads, 'coyote-wash', 'bazaar')!
    const [wash, bazaar] = ['coyote-wash', 'bazaar'].map((id) => placeById(id)!)
    expect(run.length).toBeLessThan(1.1 * Math.hypot(bazaar.x - wash.x, bazaar.y - wash.y))
    expect(run.segments.every(({ roadClass }) => roadClass === 'highway')).toBe(true)
  })

  it('connects major towns without Vault 42 and keeps the eastern corridor short', () => {
    const routesWithoutHome = terrainAtlas.roads.filter(
      (route) => route.kind === 'road' && route.from !== 'home' && route.to !== 'home'
    )
    const majors = terrainAtlas.places
      .filter((place) => place.role === 'major-town')
      .map((place) => place.id)
    expect(majors).toHaveLength(3)
    for (let left = 0; left < majors.length; left++) {
      for (let right = left + 1; right < majors.length; right++) {
        expect(roadRouteBetween(routesWithoutHome, majors[left]!, majors[right]!)).not.toBeNull()
      }
    }
    expect(roadRouteBetween(terrainAtlas.roads, 'tidewater', 'bazaar')!.length).toBeLessThanOrEqual(
      65
    )
    expect(terrainAtlas.population.majorTownsWithoutHome).toBe(true)
    expect(terrainAtlas.population.tidewaterToBazaar).toBeLessThanOrEqual(65)
    expect(terrainAtlas.roads.some((route) => route.corridorIds?.includes('H-1'))).toBe(true)
    expect(terrainAtlas.roads.some((route) => route.corridorIds?.includes('H-3'))).toBe(true)
    expect(terrainAtlas.roads.some((route) => route.corridorIds?.includes('R-5'))).toBe(true)
  })

  it('keeps the western and southern regional journeys within the M7a targets', () => {
    const journey = (from: string, to: string) =>
      roadRouteBetween(terrainAtlas.roads, from, to)?.length ?? Number.POSITIVE_INFINITY
    expect(journey('clinic', 'ashen-minor-settlement-01')).toBeLessThanOrEqual(55)
    expect(journey('divide-minor-settlement-01', 'coyote-wash')).toBeLessThanOrEqual(20)
    expect(journey('divide-minor-settlement-01', 'divide-minor-settlement-02')).toBeLessThanOrEqual(
      15
    )
  })

  it('connects every inhabited place to home by road', () => {
    const inhabited = terrainAtlas.places.filter((place) => {
      if (place.role === 'vault') return !place.status.includes('abandoned')
      return ['major-town', 'minor-settlement', 'industry', 'signal'].includes(place.role)
    })
    expect(inhabited).toHaveLength(terrainAtlas.population.inhabitedTotal)
    for (const place of inhabited) {
      expect(roadRouteBetween(terrainAtlas.roads, 'home', place.id)).not.toBeNull()
    }
  })

  it('escalates known places from early survey to fully charted', () => {
    const counts = TERRAIN_SCENARIOS.map((scenario) => scenario.knownPlaceIds.length)
    expect(counts[0]).toBeGreaterThanOrEqual(5)
    expect(counts[1]).toBeGreaterThan(12)
    expect(counts[0]).toBeLessThan(counts[1]!)
    expect(counts[1]).toBeLessThan(counts[2]!)
    expect(scenarioById('unveiled').clearAll).toBe(true)
    const knownIds = new Set(terrainAtlas.places.map((place) => place.id))
    for (const scenario of TERRAIN_SCENARIOS) {
      for (const id of scenario.knownPlaceIds) expect(knownIds.has(id)).toBe(true)
    }
    const home = placeById('home')!
    const distances = routeDistancesFrom(terrainAtlas.roads, 'home')
    const earlyNearby = scenarioById('early').knownPlaceIds.filter((id) => {
      if (id === 'home') return false
      const place = placeById(id)
      if (!place) return false
      const distance = distances.get(id) ?? Math.hypot(place.x - home.x, place.y - home.y)
      return distance <= 15
    })
    expect(earlyNearby.length).toBeGreaterThanOrEqual(3)
    const progressKnown = new Set(scenarioById('progress').knownPlaceIds)
    for (const region of terrainAtlas.regions) {
      expect(
        terrainAtlas.places.some(
          (place) => place.regionId === region.id && progressKnown.has(place.id)
        )
      ).toBe(true)
    }
  })

  it('computes graph route distances and reveals only corridors between known places', () => {
    const distances = routeDistancesFrom(terrainAtlas.roads, 'home')
    expect(distances.get('home')).toBe(0)
    expect(distances.get('vault-12')).toBeGreaterThan(0)
    expect(distances.get('cache-03')).toBeUndefined()
    const allRoutes = revealedRoutes(
      terrainAtlas.roads,
      terrainAtlas.places.map((place) => place.id)
    )
    expect(allRoutes).toHaveLength(terrainAtlas.roads.length)
    const homeRoutes = revealedRoutes(terrainAtlas.roads, ['home'])
    expect(homeRoutes).toHaveLength(0)
    const homeClinic = revealedRoutes(terrainAtlas.roads, ['home', 'clinic'])
    expect(homeClinic.length).toBeGreaterThan(0)
    expect(homeClinic.length).toBeLessThan(terrainAtlas.roads.length)
    const placeIds = new Set(terrainAtlas.places.map((place) => place.id))
    const placeEndpoints = homeClinic
      .flatMap((route) => [route.from, route.to])
      .filter((id) => placeIds.has(id))
    expect(placeEndpoints.every((id) => id === 'home' || id === 'clinic')).toBe(true)
  })

  it('keeps junction-only loops hidden when revealing corridors between known places', () => {
    const routes = [
      syntheticRoute('home-j', 'home', 'j'),
      syntheticRoute('j-clinic', 'j', 'clinic'),
      syntheticRoute('j-k', 'j', 'k'),
      syntheticRoute('k-l', 'k', 'l'),
      syntheticRoute('l-j', 'l', 'j'),
    ]
    expect(revealedRoutes(routes, ['home'])).toHaveLength(0)
    expect(
      revealedRoutes(routes, ['home', 'clinic'])
        .map((route) => route.id)
        .sort()
    ).toEqual(['home-j', 'j-clinic'])
  })

  it('reveals independent routes between known places and blocks unknown settlements', () => {
    const independent = [
      syntheticRoute('h-a', 'home', 'j1'),
      syntheticRoute('a-c', 'j1', 'clinic'),
      syntheticRoute('h-b', 'home', 'j2'),
      syntheticRoute('b-c', 'j2', 'clinic'),
    ]
    expect(
      revealedRoutes(independent, ['home', 'clinic'])
        .map((route) => route.id)
        .sort()
    ).toEqual(['a-c', 'b-c', 'h-a', 'h-b'])

    const viaUnknownSettlement = [
      syntheticRoute('h-s', 'home', 'sawmill'),
      syntheticRoute('s-c', 'sawmill', 'clinic'),
    ]
    expect(revealedRoutes(viaUnknownSettlement, ['home', 'clinic'])).toHaveLength(0)
  })

  it('weights travel cost by road class and summarizes route danger and infrastructure', () => {
    const highway = terrainAtlas.roads.find((route) => route.roadClass === 'highway')!
    const local = terrainAtlas.roads.find((route) => route.roadClass === 'local')!
    expect(roadClassOf(highway)).toBe('highway')
    expect(routeTravelCost(highway)).toBeCloseTo(highway.length * 0.75, 5)
    expect(routeTravelCost(local)).toBeCloseTo(local.length * 1.25, 5)
    expect(routeDanger(highway)).toBeGreaterThanOrEqual(0)
    expect(routeDanger(highway)).toBeLessThanOrEqual(1)

    const plan = roadRouteBetween(terrainAtlas.roads, 'home', 'vault-12')!
    expect(plan.segments.length).toBeGreaterThan(0)
    expect(plan.travelCost).toBeCloseTo(
      plan.segments.reduce((sum, segment) => sum + segment.travelCost, 0),
      5
    )
    expect(plan.etaHours).toBeCloseTo(plan.travelCost / 13, 5)
    expect(plan.exposure).toBeGreaterThan(0)
    expect(plan.danger).toBeCloseTo(plan.exposure / plan.travelCost, 5)
    expect(['low', 'moderate', 'high']).toContain(plan.dangerLabel)
    expect(plan.length).toBeGreaterThan(0)
    expect(plan.segments[0]!.from).toBe('home')
    expect(plan.segments.at(-1)!.to).toBe('vault-12')
    for (let index = 1; index < plan.segments.length; index++) {
      expect(plan.segments[index]!.from).toBe(plan.segments[index - 1]!.to)
    }
    const reverse = roadRouteBetween(terrainAtlas.roads, 'vault-12', 'home')!
    expect(reverse.segments[0]!.from).toBe('vault-12')
    expect(reverse.segments.at(-1)!.to).toBe('home')
    for (let index = 1; index < reverse.segments.length; index++) {
      expect(reverse.segments[index]!.from).toBe(reverse.segments[index - 1]!.to)
    }
    const sawmill = roadRouteBetween(terrainAtlas.roads, 'home', 'sawmill')!
    expect(sawmill.tunnelCount).toBeGreaterThan(0)
  })

  it('supports the three travel playtest scenarios and a safer alternative', () => {
    expect(TRAVEL_PLAYTEST_SCENARIOS.map((entry) => entry.id)).toEqual([
      'first-expedition',
      'dangerous-crossing',
      'rival-territory',
    ])
    const first = TRAVEL_PLAYTEST_SCENARIOS[0]!
    const expedition = roadRouteBetween(terrainAtlas.roads, first.from, first.to)!
    expect(expedition.length).toBeGreaterThan(0)
    const cache = placeById(first.waypoint!)!
    const chalkwater = placeById(first.to)!
    expect(Math.hypot(cache.x - chalkwater.x, cache.y - chalkwater.y)).toBeLessThan(20)
    expect(roadRouteBetween(terrainAtlas.roads, first.to, first.from)).not.toBeNull()

    const dangerous = TRAVEL_PLAYTEST_SCENARIOS[1]!
    const fastest = roadRouteBetween(terrainAtlas.roads, dangerous.from, dangerous.to)!
    const safer = roadRouteBetween(terrainAtlas.roads, dangerous.from, dangerous.to, {
      dangerWeight: 3,
    })!
    expect(safer.segments.map((segment) => segment.routeId)).not.toEqual(
      fastest.segments.map((segment) => segment.routeId)
    )
    expect(safer.length).toBeGreaterThan(fastest.length)
    expect(safer.danger).toBeLessThan(fastest.danger - 0.05)
    expect(safer.exposure).toBeLessThan(fastest.exposure)
    expect(fastest.dangerLabel).toBe('high')
    expect(safer.dangerLabel).not.toBe('high')
    expect(safer.travelCost).toBeLessThanOrEqual(fastest.travelCost * 1.6)

    const rival = TRAVEL_PLAYTEST_SCENARIOS[2]!
    const rivalPlan = roadRouteBetween(terrainAtlas.roads, rival.from, rival.to)!
    expect(rivalPlan.length).toBeGreaterThan(0)
    expect(placeById(rival.to)?.raidable).toBe(true)
    expect(placeThreat(placeById(rival.to)!)).toMatchObject({ label: 'hostile' })
    expect(placeThreat(placeById(dangerous.to)!)).toMatchObject({ label: 'friendly' })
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
    expect(roadRouteBetween(terrainAtlas.roads, 'home', 'home')).toMatchObject({
      points: [],
      length: 0,
    })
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

  it('shares deterministic hazard zones between contamination visuals and travel danger', () => {
    expect(HAZARD_ZONES.filter((zone) => zone.kind === 'blast')).toHaveLength(1)
    expect(HAZARD_ZONES.filter((zone) => zone.kind === 'industry').length).toBeGreaterThanOrEqual(4)
    expect(HAZARD_ZONES.filter((zone) => zone.kind === 'rival')).toHaveLength(2)
    const crater = HAZARD_ZONES.find((zone) => zone.kind === 'blast')!
    expect(environmentalHazardAt(crater.x, crater.y)).toBeGreaterThanOrEqual(0.9)
    expect(contaminationAt(crater.x, crater.y)).toBe(environmentalHazardAt(crater.x, crater.y))
    const industry = terrainAtlas.places.find((place) => place.role === 'industry')!
    expect(contaminationAt(industry.x, industry.y)).toBeGreaterThanOrEqual(0.4)
    const clinic = placeById('clinic')!
    expect(environmentalHazardAt(clinic.x, clinic.y)).toBeLessThan(0.05)
    // Snowy highest peak stays clean for contrast.
    let peakIndex = 0
    for (let index = 0; index < elevationBytes.length; index++) {
      if (elevationBytes[index] > elevationBytes[peakIndex]) peakIndex = index
    }
    const peakX = ((peakIndex % terrainAtlas.width) / terrainAtlas.width) * 100
    const peakY = (Math.floor(peakIndex / terrainAtlas.width) / terrainAtlas.height) * 100
    expect(environmentalHazardAt(peakX, peakY)).toBeLessThan(0.15)
    const hazardRoute = (id: string, x: number, y: number): TerrainRoute => ({
      id,
      kind: 'road',
      roadClass: 'local',
      from: 'test-from',
      to: 'test-to',
      length: 2,
      points: [
        [x - 1, y],
        [x + 1, y],
      ],
      bridges: [],
      tunnels: [],
    })
    expect(routeDanger(hazardRoute('test-crater-route', crater.x, crater.y))).toBeGreaterThan(
      routeDanger(hazardRoute('test-clinic-route', clinic.x, clinic.y)) + 0.3
    )
  })

  it('exposes one filter entry for every site category used by places', () => {
    const filters = new Set(SITE_FILTERS.map((entry) => entry.id))
    for (const place of terrainAtlas.places) {
      expect(filters.has(place.category)).toBe(true)
    }
  })
})
