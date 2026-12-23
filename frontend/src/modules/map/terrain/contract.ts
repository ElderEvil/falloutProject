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
