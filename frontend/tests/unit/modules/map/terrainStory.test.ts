import { landmarks, landmarkKinds } from '@/modules/map/terrain/assets/landmarks'
import { describe, expect, it } from 'vite-plus/test'
import * as THREE from 'three'
import {
  STORY_DETAIL_KINDS,
  STORY_GEOMETRY_BUILDERS,
  type StoryDetailKind,
} from '@/modules/map/terrain/assets/story'
import { DETAIL_FOOTPRINTS } from '@/modules/map/terrain/assets'
import {
  buildDetailRouteFootprintData,
  countryRoadProfile,
  riverProfile,
  buildWaterGeometry,
  buildRiverFootprintCorridors,
  buildRouteFootprintCorridors,
  collectDetailScatterData,
  footprintClearOfRoutes,
  type RouteFootprintCorridor,
  type RouteFootprintZone,
} from '@/modules/map/dev/TerrainScene'
import { sampleDataset } from '@/modules/map/dev/sampleDataset'
import {
  contaminationAt,
  waterBytes,
  terrainAtlas,
  surveyedTerritories,
  ruinTerritories,
} from '@/modules/map/dev/terrainFixture'

const EXPECTED_MIN_SIZE: Record<StoryDetailKind, { x: number; y: number; z: number }> = {
  diner: { x: 2.0, y: 1.1, z: 1.1 },
  billboard: { x: 1.4, y: 1.2, z: 0.1 },
  bubbleCar: { x: 1.0, y: 0.5, z: 0.5 },
  suburbBlock: { x: 2.6, y: 0.55, z: 1.8 },
  redRocket: { x: 2.5, y: 1.65, z: 1.5 },
}

describe('M9a atomic-age roadside story geometry', () => {
  for (const kind of STORY_DETAIL_KINDS) {
    it(`builds a non-degenerate painted ${kind} silhouette`, () => {
      const geometry = STORY_GEOMETRY_BUILDERS[kind]()
      const position = geometry.getAttribute('position')
      const color = geometry.getAttribute('color')
      expect(position.count).toBeGreaterThan(60)
      expect(color.count).toBe(position.count)
      geometry.computeBoundingBox()
      const box = geometry.boundingBox
      expect(box).not.toBeNull()
      const size = new THREE.Vector3()
      box!.getSize(size)
      const minimum = EXPECTED_MIN_SIZE[kind]
      expect(size.x).toBeGreaterThan(minimum.x)
      expect(size.y).toBeGreaterThan(minimum.y)
      expect(size.z).toBeGreaterThan(minimum.z)
      expect(box!.min.z).toBeLessThan(-0.07)
      expect(box!.max.z).toBeGreaterThan(0.07)
      for (let index = 0; index < position.count; index++) {
        expect(Number.isFinite(position.getX(index))).toBe(true)
        expect(Number.isFinite(position.getY(index))).toBe(true)
        expect(Number.isFinite(position.getZ(index))).toBe(true)
        expect(Math.abs(position.getX(index))).toBeLessThan(5)
        expect(Math.abs(position.getY(index))).toBeLessThan(5)
        expect(Math.abs(position.getZ(index))).toBeLessThan(5)
      }
      for (let index = 0; index < color.count; index++) {
        expect(color.getX(index)).toBeGreaterThanOrEqual(0)
        expect(color.getX(index)).toBeLessThanOrEqual(1)
        expect(color.getY(index)).toBeGreaterThanOrEqual(0)
        expect(color.getY(index)).toBeLessThanOrEqual(1)
        expect(color.getZ(index)).toBeGreaterThanOrEqual(0)
        expect(color.getZ(index)).toBeLessThanOrEqual(1)
      }
      geometry.dispose()
    })
  }
})

describe('M9a deterministic scatter placement', () => {
  it('rejects rotated, scaled footprints and portal zones that clip structures', () => {
    const sideRoad: RouteFootprintCorridor[] = [{ ax: -4, ay: 0.6, bx: 4, by: 0.6, clearance: 0.2 }]
    expect(footprintClearOfRoutes(0, 0, 0, 'house', 1, sideRoad)).toBe(true)
    expect(footprintClearOfRoutes(0, 0, Math.PI / 2, 'house', 1, sideRoad)).toBe(false)
    expect(footprintClearOfRoutes(0, 0, Math.PI / 2, 'house', 1.4, sideRoad)).toBe(false)
    expect(footprintClearOfRoutes(0, 0.5, 0, 'house', 1, sideRoad)).toBe(false)

    const portalZone: RouteFootprintZone[] = [{ x: 0.52, y: 0, radius: 0.2 }]
    expect(footprintClearOfRoutes(0, 0, 0, 'house', 1, [], portalZone)).toBe(false)
    expect(footprintClearOfRoutes(0, 0, 0, 'house', 1, [], [{ x: 0.9, y: 0, radius: 0.2 }])).toBe(
      true
    )
  })

  it('maps horizontal vault hatches to quieter vault sites and keeps vertical portals for threats', () => {
    const items = collectDetailScatterData(sampleDataset)
    const vaults = terrainAtlas.places.filter((place) => place.role === 'vault')
    const expectedHatches = vaults.filter((place) => !place.home && place.family !== 'threat')
    const expectedPortals = vaults.filter((place) => place.home || place.family === 'threat')
    const riverCorridors = buildRiverFootprintCorridors(terrainAtlas)
    for (const place of expectedHatches) {
      const hatch = items.vaultHatch?.find(
        (item) => Math.hypot(item.x - place.x, item.y - place.y) <= 3.5
      )
      expect(hatch, `${place.id} should use a horizontal hatch`).toBeDefined()
      expect(items.vaultdoor?.some((item) => item.x === place.x && item.y === place.y)).toBe(false)
      expect(
        footprintClearOfRoutes(
          hatch!.x,
          hatch!.y,
          hatch!.rotation,
          'vaultHatch',
          hatch!.scale,
          riverCorridors
        ),
        `${place.id} hatch overlaps a river corridor`
      ).toBe(true)
      const route = terrainAtlas.roads.find(
        (entry) => entry.from === place.id || entry.to === place.id
      )
      expect(route, `${place.id} needs an approach route`).toBeDefined()
      const adjacent =
        route!.from === place.id ? route!.points[1] : route!.points[route!.points.length - 2]
      expect(hatch!.rotation).toBeCloseTo(
        Math.atan2(place.x - adjacent[0], place.y - adjacent[1]),
        6
      )
    }
    const { corridors, zones } = buildDetailRouteFootprintData(sampleDataset)
    for (const place of expectedPortals) {
      const door = items.vaultdoor.find(
        (item) => Math.hypot(item.x - place.x, item.y - place.y) < 3
      )!
      expect(door.accessSpur?.[0]).toEqual([place.x, place.y])
      expect(
        footprintClearOfRoutes(
          door.x,
          door.y,
          door.rotation,
          'vaultdoor',
          door.scale,
          corridors,
          zones
        )
      ).toBe(true)
      expect(
        Math.hypot(door.x - place.x, door.y - place.y) > 1,
        `${place.id} should keep its upright portal`
      ).toBe(true)
      expect(items.vaultHatch?.some((item) => item.x === place.x && item.y === place.y)).toBe(false)
    }
  })

  it('connects only the isolated Buried Silo apron to its trail on dry ground', () => {
    const connected = collectDetailScatterData(sampleDataset).vaultHatch.filter(
      (item) => item.accessSpur
    )
    expect(connected).toHaveLength(1)
    const hatch = connected[0]
    const path = hatch.accessSpur!
    const trail = terrainAtlas.roads.find((road) =>
      [road.from, road.to].includes('ashen-vault-01')
    )!
    const { corridors } = buildRouteFootprintCorridors([trail], [], () => [])
    const start = new THREE.Vector3(...path[0], 0)
    expect(
      corridors.some(({ ax, ay }) => start.distanceTo(new THREE.Vector3(ax, ay, 0)) < 0.001)
    ).toBe(true)
    for (let i = 1; i < path.length; i++) {
      expect(Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1])).toBeLessThan(0.2)
    }
    const [endX, endY] = path.at(-1)!
    expect(Math.hypot(endX - hatch.x, endY - hatch.y)).toBeLessThan(0.96 * hatch.scale)
    const point = new THREE.Vector3()
    const nearest = new THREE.Vector3()
    for (const { ax, ay, bx, by, clearance } of buildRiverFootprintCorridors(terrainAtlas)) {
      const river = new THREE.Line3(new THREE.Vector3(ax, ay, 0), new THREE.Vector3(bx, by, 0))
      for (const [x, y] of path) {
        point.set(x, y, 0)
        if (river.closestPointToPoint(point, true, nearest).distanceTo(point) < clearance) {
          throw new Error(`Spur enters river corridor at ${x}, ${y}`)
        }
      }
    }
  })

  it('spawns seeded structures, signal masts and story assets clear of roads', () => {
    const items = collectDetailScatterData(sampleDataset)
    for (const [id, kind] of landmarks) {
      const place = terrainAtlas.places.find((p) => p.id === id)!
      expect(items[kind]).toHaveLength(1)
      const [item] = items[kind]
      expect(Math.hypot(item.x - place.x, item.y - place.y)).toBeLessThanOrEqual(3.2)
    }
    const reports = surveyedTerritories(terrainAtlas.places)
    expect(reports).toHaveLength(7)
    expect(surveyedTerritories([])).toEqual([])
    for (const { place, kind } of reports) {
      expect(surveyedTerritories([place]).map((t) => t.kind)).toEqual([kind])
      expect(items[kind]).toHaveLength(1)
      const [location] = items[kind]
      const limit = ruinTerritories.some((t) => t.kind === kind) ? 3.2 : 6
      expect(Math.hypot(location.x - place.x, location.y - place.y)).toBeLessThanOrEqual(limit)
    }
    expect(items.militiaPost).toHaveLength(2)
    expect(items.cypress.length).toBeGreaterThan(12)
    expect(items.reeds.length).toBeGreaterThan(40)
    expect(items.lilies.length).toBeGreaterThan(5)
    for (const pad of items.lilies) {
      const ix = Math.floor((pad.x * terrainAtlas.width) / 100)
      const iy = Math.floor((pad.y * terrainAtlas.height) / 100)
      expect(waterBytes[iy * terrainAtlas.width + ix]).toBeGreaterThan(0)
    }
    expect(items.mast?.length).toBe(4)
    expect(items.vaultdoor?.length).toBe(3)
    expect(items.vaultHatch?.length).toBe(3)
    expect(items.serviceStation?.length).toBe(3)
    expect(items.redRocket?.length).toBe(1)
    expect(items.pylon?.length).toBe(4)
    expect(items.diner?.length).toBe(3)
    expect(items.billboard?.length).toBe(6)
    expect(items.bubbleCar?.length).toBe(12)
    expect(items.suburbBlock?.length).toBe(3)
    expect(items.scrapWall?.length ?? 0).toBeGreaterThanOrEqual(30)
    expect(items.brahminPen?.length ?? 0).toBeGreaterThanOrEqual(5)
    expect(items.farmPlot?.length ?? 0).toBeGreaterThanOrEqual(3)
    expect(items.salvageYard?.length ?? 0).toBeGreaterThanOrEqual(4)
    expect(items.freightDepot?.length ?? 0).toBeGreaterThanOrEqual(3)
    expect(items.ashPile?.length ?? 0).toBeGreaterThanOrEqual(35)
    expect(items.toxicPool?.length ?? 0).toBeGreaterThanOrEqual(10)
    for (const tree of items.tree ?? []) {
      expect(contaminationAt(tree.x, tree.y)).toBeLessThanOrEqual(0.241)
    }
    for (const bush of items.bush ?? []) {
      expect(contaminationAt(bush.x, bush.y)).toBeLessThanOrEqual(0.341)
    }
    for (const kind of [
      'house',
      'shack',
      'watertower',
      'warehouse',
      'chimney',
      'tank',
      'ruin',
      'fence',
    ] as const) {
      expect(items[kind]?.length ?? 0).toBeGreaterThan(0)
    }

    const { corridors, zones } = buildDetailRouteFootprintData(sampleDataset)
    expect(zones.length).toBeGreaterThan(0)
    const riverCorridors = buildRiverFootprintCorridors(terrainAtlas)
    expect(riverCorridors.length).toBeGreaterThan(0)
    const placedKinds = [
      ...landmarkKinds,
      'house',
      'shack',
      'watertower',
      'warehouse',
      'chimney',
      'tank',
      'mast',
      'tower',
      'ruin',
      'fence',
      'stash',
      'diner',
      'billboard',
      'bubbleCar',
      'suburbBlock',
      'redRocket',
      'serviceStation',
      'pylon',
      'scrapWall',
      'brahminPen',
      'farmPlot',
      'salvageYard',
      'freightDepot',
      'militiaPost',
      ...reports.map(({ kind }) => kind),
      'ashPile',
      'toxicPool',
    ] as const
    for (const kind of placedKinds) {
      expect(DETAIL_FOOTPRINTS[kind]).toBeDefined()
      for (const item of items[kind] ?? []) {
        expect(
          footprintClearOfRoutes(item.x, item.y, item.rotation, kind, item.scale, corridors, zones),
          `${kind} at ${item.x.toFixed(2)}, ${item.y.toFixed(2)} overlaps a road corridor or portal`
        ).toBe(true)
        expect(
          footprintClearOfRoutes(item.x, item.y, item.rotation, kind, item.scale, riverCorridors),
          `${kind} at ${item.x.toFixed(2)}, ${item.y.toFixed(2)} overlaps a river corridor`
        ).toBe(true)
      }
    }

    for (const farm of items.farmPlot ?? []) {
      const nearestRiver = Math.min(
        ...riverCorridors.map((river) => {
          const dx = river.bx - river.ax
          const dy = river.by - river.ay
          const lengthSquared = dx * dx + dy * dy
          const t =
            lengthSquared <= 0
              ? 0
              : Math.min(
                  1,
                  Math.max(0, ((farm.x - river.ax) * dx + (farm.y - river.ay) * dy) / lengthSquared)
                )
          return Math.hypot(farm.x - (river.ax + dx * t), farm.y - (river.ay + dy * t))
        })
      )
      expect(nearestRiver).toBeLessThan(3)
    }

    const naturalKinds = ['tree', 'bush', 'rock', 'deadTree', 'cypress', 'reeds', 'lilies'] as const
    for (const kind of placedKinds) {
      const footprint = DETAIL_FOOTPRINTS[kind]!
      for (const placed of items[kind] ?? []) {
        const cos = Math.cos(placed.rotation)
        const sin = Math.sin(placed.rotation)
        const halfWidth = footprint.halfWidth * placed.scale
        const halfDepth = footprint.halfDepth * placed.scale
        for (const naturalKind of naturalKinds) {
          for (const natural of items[naturalKind] ?? []) {
            const dx = natural.x - placed.x
            const dy = natural.y - placed.y
            if (Math.hypot(dx, dy) > Math.hypot(halfWidth, halfDepth) + 0.2) continue
            const localX = dx * cos - dy * sin
            const localZ = dx * sin + dy * cos
            expect(
              Math.abs(localX) <= halfWidth + 0.08 && Math.abs(localZ) <= halfDepth + 0.08,
              `${naturalKind} inside ${kind} at ${placed.x.toFixed(2)}, ${placed.y.toFixed(2)}`
            ).toBe(false)
          }
        }
      }
    }

    const coveragePlan: Record<string, Record<string, number>> = {
      'major-town': { house: 4, shack: 2, watertower: 1 },
      'minor-settlement': { shack: 3, house: 1, watertower: 1, tank: 1 },
      industry: { warehouse: 2, chimney: 2, tank: 2 },
      signal: { mast: 1, house: 1 },
      ruin: { ruin: 2, wreck: 1 },
      cache: { stash: 1 },
    }
    for (const place of terrainAtlas.places) {
      const landmark = landmarks.get(place.id)
      const plan = landmark ? { [landmark]: 1 } : coveragePlan[place.role]
      if (!plan) continue
      for (const [kind, want] of Object.entries(plan)) {
        const have = (items[kind] ?? []).filter(
          (item) => Math.hypot(item.x - place.x, item.y - place.y) < 5.2
        ).length
        expect(have, `${place.id} lacks ${kind}`).toBeGreaterThanOrEqual(want)
      }
    }
  })
})

it('keeps winding country roads inside their clearance and aligned at crossings', () => {
  const line = Array.from({ length: 49 }, (_, i): [number, number] => [i / 4, 0])
  const { points, scales } = countryRoadProfile(line, (x) => x === 6)
  for (const i of [0, 1, 24, 47, 48]) expect(points[i]).toEqual(line[i])
  const offsets = points.map(([, y]) => y)
  expect(Math.min(...offsets)).toBeLessThan(-0.08)
  expect(Math.max(...offsets)).toBeGreaterThan(0.08)
  expect(Math.max(...scales)).toBeLessThan(0.85)
  expect(Math.max(...scales) - Math.min(...scales)).toBeGreaterThan(0.1)
  offsets.forEach((y, i) => expect(Math.abs(y) + 0.29 * scales[i]).toBeLessThan(0.47))
})

it('rounds channel bends within the existing corridor and advances both banks downstream', () => {
  const { points, flow, scales } = riverProfile([
    [0, 0],
    [1, 0],
    [1, 1],
  ])
  expect(points[0]).toEqual([0, 0])
  expect(points[2]).toEqual([1, 1])
  const offset = Math.hypot(points[1][0] - 1, points[1][1])
  expect(offset).toBeGreaterThan(0)
  expect(offset).toBeLessThanOrEqual(0.080001)
  expect(scales.every((width) => width > 0 && width <= 1)).toBe(true)
  expect(flow.slice(0, 4)).toEqual([-1, 0, 1, 0])
  expect(flow[5]).toBeCloseTo(flow[7])
  expect(flow[9]).toBeGreaterThan(flow[5])
})

it('keeps every wet cell inside one grid square, including the eastern coast', () => {
  const geometry = buildWaterGeometry(sampleDataset)
  const index = geometry.getIndex()!
  const vertices = geometry.getAttribute('position')
  expect(index.count).toBe(waterBytes.filter(Boolean).length * 6)
  let maxSpan = 0
  for (let i = 0; i < index.count; i += 6) {
    const start = index.getX(i)
    const end = index.getX(i + 5)
    maxSpan = Math.max(
      maxSpan,
      Math.abs(vertices.getX(end) - vertices.getX(start)),
      Math.abs(vertices.getZ(end) - vertices.getZ(start))
    )
  }
  expect(maxSpan).toBeLessThanOrEqual(
    100 / (Math.min(terrainAtlas.width, terrainAtlas.height) - 1) + 1e-5
  )
  geometry.dispose()
})
