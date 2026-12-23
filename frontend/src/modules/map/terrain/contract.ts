import type { CatmullRomCurve3, Vector3 } from 'three'
import type { DetailKind } from './assets'

export interface TerrainRegion {
  id: string
  name: string
  subtitle: string
  lore: string
  label: [number, number]
  polygon: [number, number][]
  meanElevation: number
  biomeShares: Record<string, number>
}

export interface TerrainPlace {
  id: string
  name: string
  regionId: string
  x: number
  y: number
  elevation: number
  biome: string
  category: 'settlements' | 'industry' | 'signals' | 'ruins' | 'vaults' | 'caches'
  family: string
  icon: string
  status: string
  description: string
  home?: boolean
  raidable?: boolean
  collectible?: { label: string; found: number; total: number }
  role: string
}

export interface TerrainJunction {
  id: string
  x: number
  y: number
}

export interface TerrainNetwork {
  logicalLinks: number
  authoredLinks: number
  backboneLinks: number
  loopLinks: number
  connectorLinks: number
  corridorLinks: number
  secondaryConnectorCount: number
  trailLinks: number
  roadClasses: Record<string, number>
  roadLengthByClass: Record<string, number>
  uniqueRoadLength: number
  shortSegmentCount: number
  shortJunctionEdgeCount: number
  requiredCorridorsConnected: boolean
  corridorDistances: Record<string, number>
  maximumSettlementDetour: number
  majorTowns: string[]
  loopPairs: string[]
  segments: number
  junctions: number
}

export interface TerrainPopulation {
  totalPlaces: number
  byRole: Record<string, number>
  byRegion: Record<string, number>
  quotasMet: boolean
  deficits: string[]
  spacingViolations: number
  minSpacing: number
  invalidPlacements: number
  inhabitedTotal: number
  inhabitedConnected: number
  generatedPlaces: number
  relaxedPlacements: number
  earlyDiscoveries: number
  rivalCount: number
  nearestRivalDistance: number
  majorTownsWithoutHome: boolean
  tidewaterToBazaar: number
}

export interface TerrainRoute {
  id: string
  kind?: string
  roadClass?: string
  corridorIds?: string[]
  from: string
  to: string
  length: number
  points: [number, number][]
  bridges: [number, number][][]
  tunnels: [number, number][][]
}

export interface TerrainRiver {
  width: number
  points: [number, number][]
}

export interface TerrainAtlas {
  scenery?: import('./assets').Prop[]
  /** Only on worlds grown past the atlas. Map units along each side; the atlas is 100. */
  size?: number
  /** World position of the map's top-left corner; negative once chunks were added west or north. */
  origin?: [number, number]
  /** Generated chunks by grid position. Everything else inside the square is still empty. */
  chunks?: { x: number; y: number; theme: string | null }[]
  /** Chunks added after the atlas, in order, as `x,y` or `x,y:theme`. Replays the world. */
  expansions?: string[]
  hazards?: { id: string; x: number; y: number; radius: number; strength: number }[]
  version: number
  seed: string
  title: string
  width: number
  height: number
  seaLevel: number
  checksum: string
  placementChecksum: string
  population: TerrainPopulation
  network: TerrainNetwork
  biomes: string[]
  elevation: string
  water: string
  biome: string
  regions: TerrainRegion[]
  places: TerrainPlace[]
  junctions: TerrainJunction[]
  rivers: TerrainRiver[]
  roads: TerrainRoute[]
  rails: TerrainRoute[]
  stats: { landCells: number; waterCells: number; riverLines: number; riverPoints: number }
}

export type HazardZoneKind = 'blast' | 'industry' | 'rival'

export interface HazardZone {
  id: string
  kind: HazardZoneKind
  x: number
  y: number
  radius: number
  strength: number
}

export interface TerrainTerritory {
  /** Place the territory is centred on. */
  id: string
  kind: DetailKind
  color: number
  radius?: number
}

/** Everything the 3D scene draws. The scene must not read a specific world on its own. */
export interface TerrainDataset {
  /** Map units along each side. The world is always square. */
  size: number
  /** One byte per cell, 1 = land not generated yet. Absent = none. */
  voidBytes?: Uint8Array
  terrainAtlas: Pick<
    TerrainAtlas,
    | 'width'
    | 'height'
    | 'seed'
    | 'biomes'
    | 'scenery'
    | 'regions'
    | 'places'
    | 'junctions'
    | 'rivers'
    | 'roads'
    | 'rails'
  >
  elevationBytes: Uint8Array
  waterBytes: Uint8Array
  biomeBytes: Uint8Array
  /** Elevation (0..1) above which routes tunnel instead of climbing. */
  tunnelLevel: number
  hazardZones: readonly HazardZone[]
  contaminationAt: (x: number, y: number) => number
  territories: readonly TerrainTerritory[]
  /** Ruins drawn as a named landmark instead of generic rubble, by place id. */
  siteLandmarks: ReadonlyMap<string, DetailKind>
  swampCenter?: { x: number; y: number }
  /** Square areas with their own scenery, measured from their top-left corner. */
  themedAreas?: readonly { theme: string; x: number; y: number; size: number }[]
  /** Closed walking paths for trade caravans, from the drawn road centrelines. */
  caravanLoops?: (tracks: Map<string, Vector3[]>) => CatmullRomCurve3[]
}

export function decodeBase64Bytes(encoded: string): Uint8Array {
  const binary = atob(encoded)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

/** Marks the cells of a grown world that no chunk covers yet. */
export function emptyCells({ width, height, chunks }: TerrainAtlas): Uint8Array | undefined {
  if (!chunks) return undefined
  const left = Math.min(...chunks.map(({ x }) => x))
  const top = Math.min(...chunks.map(({ y }) => y))
  const span = 1 + Math.max(...chunks.flatMap(({ x, y }) => [x - left, y - top]))
  const cells = width / span
  const empty = new Uint8Array(width * height).fill(1)
  for (const { x, y } of chunks) {
    for (let row = (y - top) * cells; row < (y - top + 1) * cells; row++) {
      empty.fill(0, row * width + (x - left) * cells, row * width + (x - left + 1) * cells)
    }
  }
  return empty
}
