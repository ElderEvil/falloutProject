import raw from '../dev/terrainAtlasFixture.json'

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

export const terrainAtlas = raw as unknown as TerrainAtlas

export function decodeBase64Bytes(encoded: string): Uint8Array {
  const binary = atob(encoded)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

export const elevationBytes = decodeBase64Bytes(terrainAtlas.elevation)
export const waterBytes = decodeBase64Bytes(terrainAtlas.water)
export const biomeBytes = decodeBase64Bytes(terrainAtlas.biome)

export const biomeCounts = (() => {
  const counts = Object.fromEntries(terrainAtlas.biomes.map((name) => [name, 0])) as Record<
    string,
    number
  >
  for (const index of biomeBytes) {
    const name = terrainAtlas.biomes[index]
    if (name) counts[name] = (counts[name] ?? 0) + 1
  }
  return counts
})()

export function currentTerrain(ref: TerrainAtlas = terrainAtlas) {
  return {
    width: ref.width,
    height: ref.height,
    seaLevel: ref.seaLevel,
    elevation: elevationBytes,
    water: waterBytes,
    biome: biomeBytes,
    biomes: ref.biomes,
  }
}
