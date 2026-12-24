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
  /** Server centerlines already include rounded bends. */
  preserveCenterline?: boolean
  from: string
  to: string
  length: number
  points: [number, number][]
  bridges: [number, number][][]
  tunnels: [number, number][][]
}

export interface TerrainRiver {
  widths?: number[]
  width: number
  points: [number, number][]
}

export interface TerrainAtlas {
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

export function decodeBase64Bytes(encoded: string): Uint8Array {
  const binary = atob(encoded)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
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

export type TerrainSite = Pick<
  TerrainPlace,
  'id' | 'x' | 'y' | 'home' | 'role' | 'regionId' | 'family'
>

// The renderer consumes decoded layers and geometry, never generator diagnostics.
export interface TerrainDataset {
  tunnelLevel?: number
  terrainAtlas: Pick<
    TerrainAtlas,
    'width' | 'height' | 'seed' | 'biomes' | 'regions' | 'junctions' | 'rivers' | 'roads' | 'rails'
  > & { places: TerrainSite[] }
  elevationBytes: Uint8Array
  waterBytes: Uint8Array
  biomeBytes: Uint8Array
  hazardZones: readonly HazardZone[]
  contaminationAt: (x: number, y: number) => number
}

export function decodeTerrain(atlas: TerrainAtlas) {
  const elevationBytes = decodeBase64Bytes(atlas.elevation)
  const waterBytes = decodeBase64Bytes(atlas.water)
  const biomeBytes = decodeBase64Bytes(atlas.biome)
  if (
    [elevationBytes, waterBytes, biomeBytes].some(
      (layer) => layer.length !== atlas.width * atlas.height
    )
  ) {
    throw new Error('Terrain layers must match the atlas grid')
  }
  return { elevationBytes, waterBytes, biomeBytes }
}
