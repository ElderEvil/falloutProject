import * as THREE from 'three'
import { landmarks } from '../terrain/assets/landmarks'
import type { DetailKind } from '../terrain/assets'
import type { TerrainDataset } from '../terrain/contract'
import {
  biomeBytes,
  contaminationAt,
  elevationBytes,
  HAZARD_ZONES,
  roadRouteBetween,
  ruinTerritories,
  terrainAtlas,
  territories,
  themedAreas,
  voidBytes,
  waterBytes,
  worldOrigin,
  worldSize,
  type TerrainRoute,
} from './terrainFixture'

const runs = [
  ['divide-major-town-01', 'bazaar'],
  ['foundry', 'divide-major-town-01'],
  ['tidewater', 'bazaar'],
  ['foundry', 'rust-industry-01'],
] as const

// Follow the actual paved ribbon in both directions, rounding the end of each run.
export function tradeLoops(roads: readonly TerrainRoute[], tracks: Map<string, THREE.Vector3[]>) {
  const paved = roads.filter((r) => tracks.has(r.id) && !r.tunnels.length)
  return runs.flatMap(([from, to]) => {
    const plan = roadRouteBetween(paved, from, to)
    if (!plan?.segments.length) return []
    const center: THREE.Vector3[] = []
    for (const segment of plan.segments) {
      const road = paved.find((r) => r.id === segment.routeId)!
      const points = tracks.get(road.id)!
      for (const point of road.from === segment.from ? points : [...points].reverse()) {
        if (!center.length || center[center.length - 1].distanceToSquared(point) > 0.0001)
          center.push(point)
      }
    }
    if (center.length < 3) return []
    const loop: THREE.Vector3[] = []
    for (let side = 0; side < 2; side++) {
      for (let i = 0; i < center.length; i++) {
        const p = center[i]
        const tangent = center[Math.min(i + 1, center.length - 1)]
          .clone()
          .sub(center[Math.max(i - 1, 0)])
        tangent.y = 0
        tangent.normalize()
        if (i === 0) loop.push(p.clone().addScaledVector(tangent, -0.21))
        loop.push(p.clone().add(new THREE.Vector3(-tangent.z, 0, tangent.x).multiplyScalar(0.2)))
      }
      center.reverse()
    }
    const curve = new THREE.CatmullRomCurve3(loop, true)
    curve.arcLengthDivisions = loop.length * 4
    return [curve]
  })
}

/** The bundled sample world shown by the viewer and the standalone editor. */
export const sampleDataset: TerrainDataset = {
  size: worldSize,
  voidBytes,
  themedAreas,
  terrainAtlas,
  elevationBytes,
  waterBytes,
  biomeBytes,
  tunnelLevel: 0.7,
  hazardZones: HAZARD_ZONES,
  contaminationAt,
  territories,
  siteLandmarks: new Map<string, DetailKind>([
    ...ruinTerritories.map(({ id, kind }) => [id, kind] as const),
    ...landmarks,
  ]),
  // Saltmarsh Coast's inland basin, north of Tidewater Camp.
  swampCenter: { x: 82.3 - worldOrigin[0], y: 23 - worldOrigin[1] },
  caravanLoops: (tracks) => tradeLoops(terrainAtlas.roads, tracks),
}
