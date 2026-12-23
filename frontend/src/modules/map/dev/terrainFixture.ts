import raw from './terrainAtlasFixture.json'
import {
  decodeBase64Bytes,
  emptyCells,
  type HazardZone,
  type TerrainAtlas,
  type TerrainPlace,
  type TerrainRoute,
} from '../terrain/contract'

export type {
  TerrainAtlas,
  TerrainJunction,
  TerrainNetwork,
  TerrainPlace,
  TerrainPopulation,
  TerrainRegion,
  TerrainRiver,
  TerrainRoute,
} from '../terrain/contract'

export const terrainAtlas = raw as unknown as TerrainAtlas
export const elevationBytes = decodeBase64Bytes(terrainAtlas.elevation)
export const waterBytes = decodeBase64Bytes(terrainAtlas.water)
export const biomeBytes = decodeBase64Bytes(terrainAtlas.biome)
export const worldSize = terrainAtlas.size ?? 100
export const worldOrigin = terrainAtlas.origin ?? [0, 0]
export const voidBytes = emptyCells(terrainAtlas)
export const themedAreas = (terrainAtlas.chunks ?? []).flatMap(({ x, y, theme }) => {
  const size = 100 / 3
  return theme ? [{ theme, x: x * size - worldOrigin[0], y: y * size - worldOrigin[1], size }] : []
})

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

export type TerrainCategory = TerrainPlace['category']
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

export type RoadClass = 'highway' | 'regional' | 'local' | 'trail'
export type RouteDangerLabel = 'low' | 'moderate' | 'high'

export const ROAD_TRAVEL_MULTIPLIERS: Record<RoadClass, number> = {
  highway: 0.75,
  regional: 1.0,
  local: 1.25,
  trail: 1.65,
}

export const TRAVEL_UNITS_PER_HOUR = 13

export interface RouteOptions {
  dangerWeight?: number
}

export interface RoutePlanSegment {
  routeId: string
  from: string
  to: string
  kind: string
  roadClass: RoadClass
  length: number
  travelCost: number
  bridges: number
  tunnels: number
}

export interface RoutePlan {
  points: [number, number][]
  length: number
  travelCost: number
  etaHours: number
  /** Cumulative hazard rate × travel cost across every segment. */
  exposure: number
  /** Travel-time-weighted average hazard rate across the whole journey. */
  danger: number
  dangerLabel: RouteDangerLabel
  segments: RoutePlanSegment[]
  roadClassLengths: Partial<Record<RoadClass, number>>
  bridgeCount: number
  tunnelCount: number
}

export type DestinationThreat = 'home' | 'friendly' | 'contested' | 'hostile'

export interface PlaceThreat {
  label: DestinationThreat
  note: string
}

/** Road danger stays separate from destination difficulty so a safe approach never implies an easy raid. */
export function placeThreat(place: TerrainPlace): PlaceThreat {
  if (place.home) {
    return { label: 'home', note: 'Vault 42 home; no hostile holdout.' }
  }
  if (place.raidable) {
    return {
      label: 'hostile',
      note: 'road danger is separate from raid defense.',
    }
  }
  if (place.status.toLowerCase().includes('abandoned')) {
    return {
      label: 'contested',
      note: 'Unclaimed site; expect scavengers regardless of the road approach.',
    }
  }
  return { label: 'friendly', note: 'No known hostile holdout.' }
}

function isRoadClass(value: string): value is RoadClass {
  return value === 'highway' || value === 'regional' || value === 'local' || value === 'trail'
}

export function roadClassOf(route: TerrainRoute): RoadClass {
  const name = route.roadClass ?? (route.kind === 'trail' ? 'trail' : 'local')
  return isRoadClass(name) ? name : 'local'
}

export function routeTravelCost(route: TerrainRoute): number {
  return route.length * ROAD_TRAVEL_MULTIPLIERS[roadClassOf(route)]
}

const ROUTE_CLASS_DANGER: Record<RoadClass, number> = {
  highway: 0.18,
  regional: 0.24,
  local: 0.55,
  trail: 0.8,
}

/** Deterministic fixture hazard sites shared by terrain/water visuals and travel danger. */
export const HAZARD_ZONES: readonly HazardZone[] = [
  ...terrainAtlas.places.flatMap((place): HazardZone[] => {
    if (place.id === 'glass-crater') {
      return [
        {
          id: 'blast-glass-crater',
          kind: 'blast',
          x: place.x,
          y: place.y,
          radius: 18,
          strength: 0.9,
        },
      ]
    }
    if (place.role === 'industry') {
      return [
        {
          id: `industry-${place.id}`,
          kind: 'industry',
          x: place.x,
          y: place.y,
          radius: 9,
          strength: 0.5,
        },
      ]
    }
    if (place.raidable && !place.home) {
      return [
        {
          id: `rival-${place.id}`,
          kind: 'rival',
          x: place.x,
          y: place.y,
          radius: 7,
          strength: 0.35,
        },
      ]
    }
    return []
  }),
  ...(terrainAtlas.hazards ?? []).map((zone): HazardZone => ({ ...zone, kind: 'blast' })),
]

// Survey reports describe the sample atlas. Only the blast zone affects radiation exposure.
export const ruinTerritories = [
  {
    id: 'glass-crater',
    kind: 'atomShrine',
    inspect: 'Inspect Atom shrine',
    title: 'The Glowing Sea',
    faction: 'Children of Atom',
    icon: 'mdi:atom',
    color: 0xd4fa54,
    radius: HAZARD_ZONES.find((zone) => zone.kind === 'blast')?.radius,
    report:
      'The Geiger counter starts ticking miles before the crater. Pilgrims follow strings of yellow lamps through the green dust to a shrine built around an unexploded bomb.',
  },
  {
    id: 'rust-ruin-02',
    kind: 'smelterFort',
    inspect: 'Inspect stronghold',
    title: 'Smelter Wreck',
    faction: 'Super mutants · Rust Valley',
    icon: 'mdi:factory',
    color: 0xff6536,
    radius: 9,
    report:
      'The mutants here hammer furnace doors into armor. Look for red pennants between the stacks. Their patrols follow the slag road west toward the foundry.',
  },
  {
    id: 'stackyards-ruin-01',
    kind: 'overpassFort',
    inspect: 'Inspect stronghold',
    title: 'Collapsed Overpass',
    faction: 'Super mutants · Stackyards',
    icon: 'mdi:skull',
    color: 0x62c9ff,
    radius: 11,
    report:
      'A second tribe has stacked wrecked cars across the old interchange. Blue cloth marks the lookout platforms. Spotters bang on the guardrails when a caravan comes into view.',
  },
] as const

export const territories = [
  ...ruinTerritories,
  {
    id: 'sawmill',
    kind: 'citadel',
    title: 'Citadel Redoubt',
    faction: 'Brotherhood of Steel',
    icon: 'mdi:shield',
    color: 0xb1c5de,
    radius: 7,
    report:
      'Red banners hang from a ring of reinforced concrete. A winged sword marks the blast doors to the archive under the old sawmill.',
  },
  {
    id: 'relay',
    kind: 'enclave',
    title: 'Black Ridge Station',
    faction: 'Enclave · Abandoned',
    icon: 'mdi:radio-tower',
    color: 0xa69b8a,
    radius: 3,
    report:
      'Boards seal the blast door. A faded E surrounded by stars survives under the rust. The receiver points into the trees. Nothing comes through on the emergency band.',
  },
  {
    id: 'divide-ruin-01',
    kind: 'railroad',
    title: 'Old North Safehouse',
    faction: 'The Railroad',
    icon: 'mdi:church',
    color: 0xe8d9b1,
    radius: 3,
    report:
      'A chalk lantern marks the door below the church steeple. The crypt hides a switchboard, a supply locker and a second way out.',
  },
  {
    id: 'bazaar',
    kind: 'goodneighbor',
    title: 'Goodneighbor',
    faction: 'Ghouls · Independent',
    icon: 'mdi:city',
    color: 0xff82b4,
    radius: 5,
    report:
      'The red glow of the Third Rail spills across a narrow street behind the bazaar. A patched brick wall shelters this haven for ghouls and other outcasts.',
  },
] as const

export function surveyedTerritories(known: readonly TerrainPlace[]) {
  return territories.flatMap((entry) => {
    const place = known.find((site) => site.id === entry.id)
    return place && entry.radius
      ? [{ inspect: 'Inspect in 3D', ...entry, place, radius: entry.radius }]
      : []
  })
}

/** Geographic hazard exposure (0..1) sampled by visuals and route danger alike. */
export function environmentalHazardAt(x: number, y: number): number {
  let hazard = 0
  for (const zone of HAZARD_ZONES) {
    const distance = Math.hypot(x - zone.x, y - zone.y)
    if (distance < zone.radius) {
      hazard += zone.strength * (1 - distance / zone.radius)
    }
  }
  const ix = Math.min(
    terrainAtlas.width - 1,
    Math.max(0, Math.floor((x / worldSize) * terrainAtlas.width))
  )
  const iy = Math.min(
    terrainAtlas.height - 1,
    Math.max(0, Math.floor((y / worldSize) * terrainAtlas.height))
  )
  const biome = terrainAtlas.biomes[biomeBytes[iy * terrainAtlas.width + ix]]
  if (biome === 'badlands' || biome === 'marsh') hazard += 0.1
  return Math.min(1, hazard)
}

export function contaminationAt(x: number, y: number): number {
  return environmentalHazardAt(x, y)
}

const routeDangerCache = new Map<string, number>()

export function routeDanger(route: TerrainRoute): number {
  const cached = routeDangerCache.get(route.id)
  if (cached !== undefined) return cached
  const base = ROUTE_CLASS_DANGER[roadClassOf(route)]
  let weighted = 0
  let total = 0
  for (let index = 1; index < route.points.length; index++) {
    const a = route.points[index - 1]
    const b = route.points[index]
    const segmentLength = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (segmentLength <= 0) continue
    const steps = Math.max(1, Math.ceil(segmentLength))
    const stepLength = segmentLength / steps
    for (let step = 0; step < steps; step++) {
      const t = (step + 0.5) / steps
      const x = a[0] + (b[0] - a[0]) * t
      const y = a[1] + (b[1] - a[1]) * t
      weighted += Math.min(1, base + environmentalHazardAt(x, y)) * stepLength
      total += stepLength
    }
  }
  const result = total > 0 ? Math.min(1, weighted / total) : base
  routeDangerCache.set(route.id, result)
  return result
}

export function routeDangerLabel(danger: number): RouteDangerLabel {
  if (danger >= 0.4) return 'high'
  if (danger >= 0.27) return 'moderate'
  return 'low'
}

interface RouteEdge {
  next: string
  route: TerrainRoute
  reverse: boolean
}

function routeEdgeWeight(route: TerrainRoute, options: RouteOptions): number {
  const base = routeTravelCost(route)
  const weight = options.dangerWeight ?? 0
  if (weight <= 0) return base
  // Minimize travelCost + dangerWeight × exposure, where exposure = danger rate × travelCost.
  return base * (1 + weight * routeDanger(route))
}

function buildRouteAdjacency(routes: readonly TerrainRoute[]): Map<string, RouteEdge[]> {
  const adjacency = new Map<string, RouteEdge[]>()
  const connect = (node: string, edge: RouteEdge) => {
    const list = adjacency.get(node)
    if (list) list.push(edge)
    else adjacency.set(node, [edge])
  }
  for (const route of routes) {
    connect(route.from, { next: route.to, route, reverse: false })
    connect(route.to, { next: route.from, route, reverse: true })
  }
  return adjacency
}

function shortestRouteTree(
  routes: readonly TerrainRoute[],
  fromId: string,
  options: RouteOptions = {}
): {
  distances: Map<string, number>
  previous: Map<string, { at: string; route: TerrainRoute; reverse: boolean }>
} {
  const adjacency = buildRouteAdjacency(routes)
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
    visited.add(current)
    for (const edge of adjacency.get(current) ?? []) {
      if (visited.has(edge.next)) continue
      const nextDistance = best + routeEdgeWeight(edge.route, options)
      if (nextDistance >= (distances.get(edge.next) ?? Number.POSITIVE_INFINITY)) continue
      distances.set(edge.next, nextDistance)
      previous.set(edge.next, { at: current, route: edge.route, reverse: edge.reverse })
    }
  }
  return { distances, previous }
}

export function routeDistancesFrom(
  routes: readonly TerrainRoute[],
  fromId: string
): Map<string, number> {
  return shortestRouteTree(routes, fromId).distances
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

const progressKnownIds = (() => {
  const distances = routeDistancesFrom(terrainAtlas.roads, 'home')
  const known = new Set<string>(CORE_KNOWN_IDS)
  for (const place of terrainAtlas.places) {
    const distance = distances.get(place.id)
    if (distance !== undefined && distance <= 60) known.add(place.id)
  }
  for (const region of terrainAtlas.regions) {
    if (terrainAtlas.places.some((place) => place.regionId === region.id && known.has(place.id))) {
      continue
    }
    const candidate = terrainAtlas.places
      .filter((place) => place.regionId === region.id && distances.has(place.id))
      .sort(
        (left, right) =>
          (distances.get(left.id) ?? Number.POSITIVE_INFINITY) -
            (distances.get(right.id) ?? Number.POSITIVE_INFINITY) || left.id.localeCompare(right.id)
      )[0]
    if (candidate) known.add(candidate.id)
  }
  return terrainAtlas.places.filter((place) => known.has(place.id)).map((place) => place.id)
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
    knownPlaceIds: progressKnownIds,
  },
  {
    id: 'unveiled',
    label: 'Fully charted',
    knownPlaceIds: terrainAtlas.places.map((place) => place.id),
    clearAll: true,
  },
]

export interface TravelPlaytestScenario {
  id: 'first-expedition' | 'dangerous-crossing' | 'rival-territory'
  label: string
  from: string
  to: string
  waypoint?: string
  objective: string
}

export const TRAVEL_PLAYTEST_SCENARIOS: readonly TravelPlaytestScenario[] = [
  {
    id: 'first-expedition',
    label: 'First expedition',
    from: 'home',
    to: 'divide-major-town-01',
    waypoint: 'divide-cache-01',
    objective:
      'Outbound: Vault 42 → Chalkwater, then an off-road detour to Survey Cache 08 before returning.',
  },
  {
    id: 'dangerous-crossing',
    label: 'Dangerous crossing',
    from: 'home',
    to: 'clinic',
    objective: 'Choose the short hazardous crossing or the longer highway and regional detour.',
  },
  {
    id: 'rival-territory',
    label: 'Rival territory',
    from: 'home',
    to: 'vault-12',
    objective:
      "Scout Vault 12's highway approach; road danger is separate from the hostile vault's raid difficulty.",
  },
]

export const FOCUS_IDS = [
  ...terrainAtlas.places.map((place) => place.id),
  PARTY_ID,
  ...terrainAtlas.regions.map((region) => `${REGION_FOCUS_PREFIX}${region.id}`),
]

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
  toId: string,
  options: RouteOptions = {}
): RoutePlan | null {
  if (fromId === toId) {
    return {
      points: [],
      length: 0,
      travelCost: 0,
      etaHours: 0,
      exposure: 0,
      danger: 0,
      dangerLabel: 'low',
      segments: [],
      roadClassLengths: {},
      bridgeCount: 0,
      tunnelCount: 0,
    }
  }
  const { previous } = shortestRouteTree(routes, fromId, options)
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
  let travelCost = 0
  let exposure = 0
  let bridgeCount = 0
  let tunnelCount = 0
  const roadClassLengths: Partial<Record<RoadClass, number>> = {}
  const segments: RoutePlanSegment[] = []
  for (const step of steps) {
    const route = step.route
    const roadClass = roadClassOf(route)
    const segment = step.reverse ? [...route.points].reverse() : route.points
    for (const point of points.length === 0 ? segment : segment.slice(1)) {
      points.push([point[0], point[1]])
    }
    const cost = routeTravelCost(route)
    length += route.length
    travelCost += cost
    exposure += routeDanger(route) * cost
    bridgeCount += route.bridges.length
    tunnelCount += route.tunnels.length
    roadClassLengths[roadClass] = (roadClassLengths[roadClass] ?? 0) + route.length
    segments.push({
      routeId: route.id,
      from: step.reverse ? route.to : route.from,
      to: step.reverse ? route.from : route.to,
      kind: route.kind ?? 'road',
      roadClass,
      length: route.length,
      travelCost: cost,
      bridges: route.bridges.length,
      tunnels: route.tunnels.length,
    })
  }
  const danger = travelCost > 0 ? exposure / travelCost : 0
  return {
    points,
    length,
    travelCost,
    etaHours: travelCost / TRAVEL_UNITS_PER_HOUR,
    exposure,
    danger,
    dangerLabel: routeDangerLabel(danger),
    segments,
    roadClassLengths,
    bridgeCount,
    tunnelCount,
  }
}

/**
 * Reveal corridors belonging to simple paths between distinct known places,
 * with unknown place nodes blocked. Biconnected blocks are revealed only when
 * they connect at least two vertices that reach distinct known places, so an
 * attached junction-only loop never leaks fog.
 */
export function revealedRoutes(
  routes: readonly TerrainRoute[],
  knownPlaceIds: readonly string[]
): TerrainRoute[] {
  const known = new Set(knownPlaceIds)
  const placeIds = new Set(terrainAtlas.places.map((place) => place.id))
  const allowed = (node: string) => !placeIds.has(node) || known.has(node)
  const adjacency = new Map<string, { next: string; index: number }[]>()
  const connect = (node: string, next: string, index: number) => {
    const list = adjacency.get(node)
    if (list) list.push({ next, index })
    else adjacency.set(node, [{ next, index }])
  }
  const eligible: number[] = []
  routes.forEach((route, index) => {
    if (route.from === route.to) return
    if (!allowed(route.from) || !allowed(route.to)) return
    eligible.push(index)
    connect(route.from, route.to, index)
    connect(route.to, route.from, index)
  })
  if (eligible.length === 0) return []

  const disc = new Map<string, number>()
  const low = new Map<string, number>()
  const edgeStack: number[] = []
  const components: number[][] = []
  let clock = 0
  const visit = (node: string, parentEdge: number | null) => {
    disc.set(node, clock)
    low.set(node, clock)
    clock += 1
    for (const edge of adjacency.get(node) ?? []) {
      if (edge.index === parentEdge) continue
      const next = edge.next
      if (!disc.has(next)) {
        edgeStack.push(edge.index)
        visit(next, edge.index)
        low.set(node, Math.min(low.get(node)!, low.get(next)!))
        if (low.get(next)! >= disc.get(node)!) {
          const component: number[] = []
          while (edgeStack.length > 0) {
            const edgeIndex = edgeStack.pop()!
            component.push(edgeIndex)
            if (edgeIndex === edge.index) break
          }
          components.push(component)
        }
      } else if ((disc.get(next) ?? 0) < (disc.get(node) ?? 0)) {
        edgeStack.push(edge.index)
        low.set(node, Math.min(low.get(node)!, disc.get(next)!))
      }
    }
  }
  for (const node of adjacency.keys()) {
    if (!disc.has(node)) visit(node, null)
  }

  const blockVertices = components.map((edges) => {
    const vertices = new Set<string>()
    for (const edgeIndex of edges) {
      const route = routes[edgeIndex]
      if (!route) continue
      vertices.add(route.from)
      vertices.add(route.to)
    }
    return [...vertices]
  })
  const vertexBlocks = new Map<string, number[]>()
  blockVertices.forEach((vertices, blockIndex) => {
    for (const vertex of vertices) {
      const list = vertexBlocks.get(vertex)
      if (list) list.push(blockIndex)
      else vertexBlocks.set(vertex, [blockIndex])
    }
  })

  const sideHasKnown = (blockIndex: number, startVertex: string): boolean => {
    const stack: ({ kind: 'block'; block: number } | { kind: 'vertex'; vertex: string })[] = [
      { kind: 'vertex', vertex: startVertex },
    ]
    const seenBlocks = new Set<number>()
    const seenVertices = new Set<string>()
    while (stack.length > 0) {
      const current = stack.pop()!
      if (current.kind === 'block') {
        const block = current.block
        if (block === blockIndex || seenBlocks.has(block)) continue
        seenBlocks.add(block)
        for (const vertex of blockVertices[block] ?? []) {
          if (!seenVertices.has(vertex)) stack.push({ kind: 'vertex', vertex })
        }
        continue
      }
      const vertex = current.vertex
      if (seenVertices.has(vertex)) continue
      seenVertices.add(vertex)
      if (known.has(vertex)) return true
      for (const block of vertexBlocks.get(vertex) ?? []) {
        if (block !== blockIndex && !seenBlocks.has(block)) {
          stack.push({ kind: 'block', block })
        }
      }
    }
    return false
  }

  const revealed = new Set<number>()
  blockVertices.forEach((vertices, blockIndex) => {
    let accessCount = 0
    for (const vertex of vertices) {
      if (sideHasKnown(blockIndex, vertex)) accessCount += 1
      if (accessCount >= 2) break
    }
    if (accessCount < 2) return
    for (const edgeIndex of components[blockIndex] ?? []) revealed.add(edgeIndex)
  })
  return routes.filter((_route, index) => revealed.has(index))
}

export function partyPosition(knownPlaceIds: readonly string[]): [number, number] | null {
  if (!knownPlaceIds.includes('home') || !knownPlaceIds.includes('coyote-wash')) return null
  const route = roadRouteBetween(terrainAtlas.roads, 'home', 'coyote-wash')
  if (!route || route.points.length < 2) return null
  return pointAlongPolyline(route.points, 0.58)
}
