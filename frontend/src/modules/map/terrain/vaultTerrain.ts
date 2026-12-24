import type { VaultMapResponse, WorldSnapshotRead } from '../models/map'
import type { TerrainType } from '../models/terrain'
import { wireToRegistry } from '../utils/atlasProjection'
import { decodeExploredMask } from '../utils/fog'
import { isKnownLocation } from '../utils/visibility'
import type { TerrainDataset, TerrainRoute, TerrainSite } from './contract'
import type { RevealState } from './TerrainScene'

// Only the rendering palette changes. The gameplay map retains its original terrain types.
const palette = {
  wasteland: 'scrub',
  forest: 'forest',
  ruins: 'badlands',
  hills: 'rock',
  mountains: 'alpine',
  water: 'shore',
} satisfies Record<TerrainType, string>
const terrainTypes = Object.keys(palette)

function transport(snapshot: WorldSnapshotRead) {
  const roads: TerrainRoute[] = []
  const rails: TerrainRoute[] = []
  const layer = snapshot.roads
  if (layer && layer.base_checksum === snapshot.snapshot_checksum) {
    for (const { id, kind, points, location_id } of layer.segments) {
      if (points.length < 2) continue
      const rail = kind === 'railroad'
      const routes = rail ? rails : roads
      let length = 0
      for (let i = 1; i < points.length; i++) {
        length += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1])
      }
      // Only access roads have a server-owned place at their origin.
      // These are drawing endpoints, never a replacement routing graph.
      routes.push({
        id,
        points,
        length,
        preserveCenterline: true,
        kind: rail ? 'rail' : 'road',
        roadClass: kind === 'highway' ? 'highway' : 'local',
        from: location_id ?? `node:${points[0].join(',')}`,
        to: `node:${points[points.length - 1].join(',')}`,
        bridges: [],
        tunnels: [],
      })
    }
  }
  return { roads, rails }
}

export function vaultTerrain(
  snapshot: WorldSnapshotRead,
  map: Pick<VaultMapResponse, 'locations'> & { explored: string | Uint8Array }
): { dataset: TerrainDataset; reveal: RevealState } {
  const { width, height, terrain, elevation } = snapshot
  const cells = width * height
  if (
    width !== height ||
    width < 2 ||
    terrain.length !== cells ||
    (elevation && elevation.length !== cells)
  ) {
    throw new Error('Invalid world snapshot grid')
  }
  // V1 has no relief. V2 supplies heights but only labels wet cells, so use
  // one surface just above the highest wet cell without flooding dry land.
  const elevationBytes = elevation ? Uint8Array.from(elevation) : new Uint8Array(cells)
  let level = 1
  const biomes = Object.values(palette)
  const biomeBytes = Uint8Array.from(terrain, (type, index) => {
    if (type === 'water') level = Math.max(level, elevationBytes[index] + 1)
    const biome = terrainTypes.indexOf(type)
    if (biome < 0) throw new Error(`Unknown snapshot terrain: ${type}`)
    return biome
  })
  const waterBytes = Uint8Array.from(terrain, (type) =>
    type === 'water' ? Math.min(255, level) : 0
  )
  const places = map.locations.filter(isKnownLocation).map((location): TerrainSite => {
    const home = location.type === 'home_vault'
    return {
      id: location.id,
      x: wireToRegistry(location.coord_x),
      y: wireToRegistry(location.coord_y),
      home,
      role: home ? 'vault' : location.purpose === 'trade' ? 'minor-settlement' : 'location',
      regionId: '',
      family: location.group_key ?? '',
    }
  })
  const rivers =
    snapshot.river_courses?.map(({ points, widths }) => ({
      points,
      widths,
      width: 0.3,
    })) ??
    snapshot.rivers?.map((points) => ({ points, width: 0.3 })) ??
    []
  const dataset: TerrainDataset = {
    terrainAtlas: {
      width,
      height,
      seed: snapshot.snapshot_checksum,
      biomes,
      places,
      regions: [],
      junctions: [],
      rivers,
      ...transport(snapshot),
    },
    elevationBytes,
    waterBytes,
    biomeBytes,
    hazardZones: [],
    contaminationAt: () => 0,
  }
  // Never infer fog corridors from discovery trails or public roads.
  const explored =
    map.explored.length !== cells
      ? new Uint8Array(cells)
      : typeof map.explored === 'string'
        ? decodeExploredMask(map.explored)
        : map.explored
  return { dataset, reveal: { knownPlaces: places, revealedRoads: [], explored } }
}
