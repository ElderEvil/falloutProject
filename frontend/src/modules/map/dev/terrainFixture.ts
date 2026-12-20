import raw from './terrainAtlasFixture.json'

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
  category: TerrainCategory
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
  trailLinks: number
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
}

export interface TerrainRoute {
  id: string
  kind?: string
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

export type TerrainCategory = 'settlements' | 'industry' | 'signals' | 'ruins' | 'vaults' | 'caches'
export type FilterId = 'all' | TerrainCategory
export type ScenarioId = 'early' | 'progress' | 'unveiled'
export type FocusId = string

export const PARTY_ID = 'party-1'
export const REGION_FOCUS_PREFIX = 'region-'

export const SITE_FILTERS: readonly { id: FilterId; label: string }[] = [
  { id: 'all', label: 'All sites' },
  { id: 'settlements', label: 'Settlements' },
  { id: 'industry', label: 'Industry' },
  { id: 'signals', label: 'Signals' },
  { id: 'ruins', label: 'Ruins' },
  { id: 'vaults', label: 'Vaults' },
  { id: 'caches', label: 'Caches' },
]

export interface TerrainScenario {
  id: ScenarioId
  label: string
  knownPlaceIds: readonly string[]
  /** Clears the entire sheet; used by the fully charted dev scenario. */
  clearAll?: boolean
}

const CORE_KNOWN_IDS = [
  'home',
  'clinic',
  'sawmill',
  'foundry',
  'coyote-wash',
  'cache-03',
  'vault-12',
]

const generatedNearHome = (() => {
  const home = terrainAtlas.places.find((place) => place.home)
  if (!home) return []
  const known = new Set(CORE_KNOWN_IDS)
  return terrainAtlas.places
    .filter((place) => !known.has(place.id))
    .map((place) => ({
      id: place.id,
      distance: Math.hypot(place.x - home.x, place.y - home.y),
    }))
    .sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id))
    .map((entry) => entry.id)
})()

export const TERRAIN_SCENARIOS: readonly TerrainScenario[] = [
  {
    id: 'early',
    label: 'Early survey',
    knownPlaceIds: ['home', 'coyote-wash', ...generatedNearHome.slice(0, 3)],
  },
  {
    id: 'progress',
    label: 'Partly charted',
    knownPlaceIds: [
      'home',
      'clinic',
      'sawmill',
      'foundry',
      'coyote-wash',
      'cache-03',
      'vault-12',
      ...generatedNearHome.slice(0, 10),
    ],
  },
  {
    id: 'unveiled',
    label: 'Fully charted',
    knownPlaceIds: terrainAtlas.places.map((place) => place.id),
    clearAll: true,
  },
]

export const FOCUS_IDS = [
  ...terrainAtlas.places.map((place) => place.id),
  PARTY_ID,
  ...terrainAtlas.regions.map((region) => `${REGION_FOCUS_PREFIX}${region.id}`),
]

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

export function scenarioById(id: ScenarioId): TerrainScenario {
  return TERRAIN_SCENARIOS.find((scenario) => scenario.id === id) ?? TERRAIN_SCENARIOS[1]
}

export function regionFocusId(regionId: string): FocusId {
  return `${REGION_FOCUS_PREFIX}${regionId}`
}

export function placeById(id: string): TerrainPlace | undefined {
  return terrainAtlas.places.find((place) => place.id === id)
}

/** Chapter point at `fraction` along a route's polyline (used by the moving party). */
export function pointAlongPolyline(
  points: readonly [number, number][],
  fraction: number
): [number, number] | null {
  if (points.length === 0) return null
  const clamped = Math.min(1, Math.max(0, fraction))
  let total = 0
  const lengths: number[] = []
  for (let index = 1; index < points.length; index++) {
    const length = Math.hypot(
      points[index][0] - points[index - 1][0],
      points[index][1] - points[index - 1][1]
    )
    lengths.push(length)
    total += length
  }
  if (total <= 0) return [points[0][0], points[0][1]]
  let remaining = clamped * total
  for (let index = 1; index < points.length; index++) {
    const length = lengths[index - 1] ?? 0
    if (remaining <= length || index === points.length - 1) {
      const start = points[index - 1]
      const end = points[index]
      const ratio = length <= 0 ? 0 : Math.min(1, remaining / length)
      return [start[0] + (end[0] - start[0]) * ratio, start[1] + (end[1] - start[1]) * ratio]
    }
    remaining -= length
  }
  return null
}

/**
 * Shortest path over the generated road network's endpoint graph. Used for the
 * selected-place preview; geometry follows the actual road point lists.
 */
export function roadRouteBetween(
  routes: readonly TerrainRoute[],
  fromId: string,
  toId: string
): { points: [number, number][]; length: number } | null {
  if (fromId === toId) return { points: [], length: 0 }
  interface Edge {
    next: string
    route: TerrainRoute
    reverse: boolean
  }
  const adjacency = new Map<string, Edge[]>()
  const connect = (node: string, edge: Edge) => {
    const list = adjacency.get(node)
    if (list) list.push(edge)
    else adjacency.set(node, [edge])
  }
  for (const route of routes) {
    connect(route.from, { next: route.to, route, reverse: false })
    connect(route.to, { next: route.from, route, reverse: true })
  }
  const distances = new Map<string, number>([[fromId, 0]])
  const previous = new Map<string, { at: string; route: TerrainRoute; reverse: boolean }>()
  const visited = new Set<string>()
  while (true) {
    let current: string | null = null
    let best = Number.POSITIVE_INFINITY
    for (const [node, distance] of distances) {
      if (visited.has(node) || distance >= best) continue
      current = node
      best = distance
    }
    if (current === null) break
    if (current === toId) break
    visited.add(current)
    for (const edge of adjacency.get(current) ?? []) {
      if (visited.has(edge.next)) continue
      const nextDistance = best + edge.route.length
      if (nextDistance >= (distances.get(edge.next) ?? Number.POSITIVE_INFINITY)) continue
      distances.set(edge.next, nextDistance)
      previous.set(edge.next, { at: current, route: edge.route, reverse: edge.reverse })
    }
  }
  const steps: { route: TerrainRoute; reverse: boolean }[] = []
  let cursor = toId
  while (cursor !== fromId) {
    const step = previous.get(cursor)
    if (!step) return null
    steps.push({ route: step.route, reverse: step.reverse })
    cursor = step.at
  }
  steps.reverse()
  const points: [number, number][] = []
  let length = 0
  for (const step of steps) {
    const segment = step.reverse ? [...step.route.points].reverse() : step.route.points
    for (const point of points.length === 0 ? segment : segment.slice(1)) {
      points.push([point[0], point[1]])
    }
    length += step.route.length
  }
  return { points, length }
}

export function partyPosition(knownPlaceIds: readonly string[]): [number, number] | null {
  if (!knownPlaceIds.includes('home') || !knownPlaceIds.includes('coyote-wash')) return null
  const route = roadRouteBetween(terrainAtlas.roads, 'home', 'coyote-wash')
  if (!route || route.points.length < 2) return null
  return pointAlongPolyline(route.points, 0.58)
}
