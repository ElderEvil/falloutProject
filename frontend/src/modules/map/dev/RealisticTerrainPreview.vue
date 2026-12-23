<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch, type ComponentPublicInstance } from 'vue'
import { landmarks } from '../terrain/assets/landmarks'
import { artwork } from './landmarks'
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'
import DevScenarioBar from '@/core/views/dev/DevScenarioBar.vue'
import { useDevQuery } from '@/core/views/dev/useDevQuery'
import {
  TerrainScene,
  type HoverInfo,
  type LayerVisibility,
  type OverlayAnchor,
} from './TerrainScene'
import { sampleDataset } from './sampleDataset'
import {
  FOCUS_IDS,
  PARTY_ID,
  REGION_FOCUS_PREFIX,
  SITE_FILTERS,
  TERRAIN_SCENARIOS,
  TRAVEL_PLAYTEST_SCENARIOS,
  biomeCounts,
  partyPosition,
  placeById,
  placeThreat,
  pointAlongPolyline,
  regionFocusId,
  revealedRoutes,
  roadRouteBetween,
  scenarioById,
  surveyedTerritories,
  terrainAtlas,
  type FilterId,
  type FocusId,
  type PlaceThreat,
  type RoutePlan,
  type ScenarioId,
  type TerrainPlace,
  type TravelPlaytestScenario,
} from './terrainFixture'

const SCENARIO_IDS = TERRAIN_SCENARIOS.map((entry) => entry.id) as readonly ScenarioId[]
const SCENARIO_OPTIONS = TERRAIN_SCENARIOS.map(({ id, label }) => ({ id, label }))
const FILTER_IDS = SITE_FILTERS.map((entry) => entry.id) as readonly FilterId[]

const scenario = useDevQuery<ScenarioId>('scenario', SCENARIO_IDS, 'progress')
const filter = useDevQuery<FilterId>('filter', FILTER_IDS, 'all')
const focus = useDevQuery<FocusId>('place', FOCUS_IDS, 'home')

const mobileTools = ['Sites', 'Layers', 'Legend'] as const
const openTool = ref<(typeof mobileTools)[number] | null>(null)
const hasCaravan = ref(false)
const following = ref(false)
const territoryMode = ref(false)
const showFog = ref(true)
const showRegions = ref(true)
const showRivers = ref(true)
const showRoads = ref(true)
const showRails = ref(true)
const showDetails = ref(true)
const showContours = ref(false)
const activePlaytestId = ref<TravelPlaytestScenario['id'] | null>(null)
const routeChoice = ref<'fastest' | 'safer'>('fastest')

const LAYER_TOGGLES: readonly { id: keyof LayerVisibility; label: string }[] = [
  { id: 'fog', label: 'Fog' },
  { id: 'regions', label: 'Regions' },
  { id: 'rivers', label: 'Rivers' },
  { id: 'roads', label: 'Roads' },
  { id: 'rails', label: 'Rails' },
  { id: 'details', label: 'Details' },
  { id: 'contours', label: 'Contours' },
]

const containerRef = ref<HTMLDivElement | null>(null)
const hover = ref<HoverInfo | null>(null)
const sceneError = ref<string | null>(null)
let scene: TerrainScene | null = null
const overlayEls = new Map<string, HTMLElement>()

type ZoomTier = 'overview' | 'regional' | 'local'

interface OverlayMarker {
  id: string
  name: string
  x: number
  y: number
  icon: string
  family: string
  status: string
  tier: number
  home?: boolean
  raidable?: boolean
  collectible?: boolean
  explorer?: boolean
  waypoint?: boolean
}

interface ClusterMarker {
  id: string
  count: number
  screenX: number
  screenY: number
  mapX: number
  mapY: number
}

const cameraDistance = ref(170)
const zoomTier = computed<ZoomTier>(() => {
  if (cameraDistance.value >= 125) return 'overview'
  if (cameraDistance.value >= 75) return 'regional'
  return 'local'
})
const zoomTierLabel = computed(() => {
  if (zoomTier.value === 'overview') return 'Country overview'
  if (zoomTier.value === 'regional') return 'Regional view'
  return 'Local view'
})
const clusterMarkers = ref<ClusterMarker[]>([])

function placeTier(place: TerrainPlace): number {
  if (place.home) return 0
  if (place.role === 'major-town') return 1
  if (place.role === 'vault') return place.status.includes('abandoned') ? 2 : 1
  if (place.role === 'ruin' && place.status.includes('Landmark')) return 1
  if (place.role === 'cache') return 3
  return 2
}

const scenarioEntry = computed(() => scenarioById(scenario.value))
const activePlaytest = computed(
  () => TRAVEL_PLAYTEST_SCENARIOS.find((entry) => entry.id === activePlaytestId.value) ?? null
)
const knownPlaceIds = computed(() => {
  const ids = new Set(scenarioEntry.value.knownPlaceIds)
  const playtest = activePlaytest.value
  if (playtest) {
    ids.add(playtest.from)
    ids.add(playtest.to)
    if (playtest.waypoint) ids.add(playtest.waypoint)
  }
  return ids
})
const knownPlaces = computed(() =>
  terrainAtlas.places.filter((place) => knownPlaceIds.value.has(place.id))
)
const reports = computed(() => surveyedTerritories(knownPlaces.value))
const selectedReport = computed(() => reports.value.find((entry) => entry.id === focus.value))
const territorySites = computed(() => {
  const report = selectedReport.value
  if (!report) return []
  return knownPlaces.value.filter(
    (site) =>
      site.id !== report.id &&
      Math.hypot(site.x - report.place.x, site.y - report.place.y) <= report.radius
  )
})
const knownCount = computed(() => knownPlaces.value.length)

const filterCounts = computed(() => {
  const counts = Object.fromEntries(SITE_FILTERS.map((entry) => [entry.id, 0])) as Record<
    FilterId,
    number
  >
  for (const place of knownPlaces.value) {
    counts.all += 1
    counts[place.category] += 1
  }
  return counts
})

const visiblePlaces = computed(() =>
  knownPlaces.value.filter(
    (place) => place.home || filter.value === 'all' || place.category === filter.value
  )
)

const partyPos = computed(() => partyPosition([...knownPlaceIds.value]))
const partyMarker = computed(() => {
  const position = partyPos.value
  if (!position) return null
  return {
    id: PARTY_ID,
    name: 'Ada & Max',
    x: position[0],
    y: position[1],
    icon: 'mdi:account-group',
    family: 'exploring',
    status: 'Outbound · Coyote Wash',
    description: 'Two explorers and a pack mule, 58% of the way down the Coyote Wash road.',
  }
})

const overlayMarkers = computed<OverlayMarker[]>(() => {
  if (territoryMode.value)
    return reports.value.map(({ place, title, icon, faction, kind }) => ({
      id: place.id,
      x: place.x,
      y: place.y,
      name: title,
      icon,
      status: faction,
      tier: 1,
      family: kind,
    }))
  const waypointId = activePlaytest.value?.waypoint
  const markers: OverlayMarker[] = visiblePlaces.value.map((place) => ({
    id: place.id,
    name: place.name,
    x: place.x,
    y: place.y,
    icon: place.icon,
    family: place.family,
    status: place.status,
    tier: place.id === waypointId ? 0 : placeTier(place),
    home: place.home,
    raidable: place.raidable,
    collectible: Boolean(place.collectible) || place.category === 'caches',
    waypoint: place.id === waypointId,
  }))
  if (partyMarker.value) {
    markers.push({
      id: PARTY_ID,
      name: partyMarker.value.name,
      x: partyMarker.value.x,
      y: partyMarker.value.y,
      icon: partyMarker.value.icon,
      family: partyMarker.value.family,
      status: partyMarker.value.status,
      tier: 0,
      explorer: true,
    })
  }
  return markers
})

const rawFocusedPlace = computed(() => {
  if (focus.value.startsWith(REGION_FOCUS_PREFIX) || focus.value === PARTY_ID) return null
  const place = placeById(focus.value)
  return place && knownPlaceIds.value.has(place.id) ? place : null
})
const selectedPlace = computed(
  () => visiblePlaces.value.find((place) => place.id === focus.value) ?? null
)
const selectedLandmark = computed(
  () => selectedPlace.value && landmarks.get(selectedPlace.value.id)
)
const selectedParty = computed(() => (focus.value === PARTY_ID ? partyMarker.value : null))

const focusedRegion = computed(() => {
  if (focus.value.startsWith(REGION_FOCUS_PREFIX)) {
    const regionId = focus.value.slice(REGION_FOCUS_PREFIX.length)
    return terrainAtlas.regions.find((region) => region.id === regionId) ?? null
  }
  const place = rawFocusedPlace.value ?? selectedPlace.value
  if (place) return terrainAtlas.regions.find((region) => region.id === place.regionId) ?? null
  if (focus.value === PARTY_ID) {
    return terrainAtlas.regions.find((region) => region.id === 'divide') ?? null
  }
  return null
})

const previewPlan = computed(() => {
  const place = selectedPlace.value
  if (!place || place.id === 'home') return null
  return roadRouteBetween(terrainAtlas.roads, 'home', place.id)
})

const previewSaferPlan = computed(() => {
  const fastest = previewPlan.value
  const place = selectedPlace.value
  if (!fastest || !place || place.id === 'home') return null
  const safer = roadRouteBetween(terrainAtlas.roads, 'home', place.id, { dangerWeight: 3 })
  if (!safer) return null
  const samePath =
    safer.segments.length === fastest.segments.length &&
    safer.segments.every((segment, index) => segment.routeId === fastest.segments[index]?.routeId)
  if (samePath) return null
  if (safer.danger >= fastest.danger - 0.05) return null
  if (safer.travelCost > fastest.travelCost * 1.6) return null
  return safer
})

const activePreviewPlan = computed(() => {
  if (routeChoice.value === 'safer' && previewSaferPlan.value) return previewSaferPlan.value
  return previewPlan.value
})

const previewRoute = computed(() => activePreviewPlan.value?.points ?? null)
const playtestWaypoint = computed(() => {
  const waypointId = activePlaytest.value?.waypoint
  return waypointId ? placeById(waypointId) : undefined
})
const playtestWaypointOffset = computed(() => {
  const playtest = activePlaytest.value
  const waypoint = playtestWaypoint.value
  if (!playtest || !waypoint) return null
  const destination = placeById(playtest.to)
  if (!destination) return null
  return Math.hypot(waypoint.x - destination.x, waypoint.y - destination.y)
})
const playtestReturnPlan = computed(() => {
  const playtest = activePlaytest.value
  const place = selectedPlace.value
  if (!playtest || !place || place.id !== playtest.to) return null
  return roadRouteBetween(terrainAtlas.roads, playtest.to, playtest.from)
})
const selectedPlaceThreat = computed<PlaceThreat | null>(() =>
  selectedPlace.value ? placeThreat(selectedPlace.value) : null
)

const raidVisible = computed(
  () => knownPlaceIds.value.has('vault-12') && knownPlaceIds.value.has('home')
)

const revealedRoads = computed(() => revealedRoutes(terrainAtlas.roads, [...knownPlaceIds.value]))

const corridorShields = computed(() => {
  if (!showRoads.value || territoryMode.value) return []
  const fogMasking = showFog.value && !scenarioEntry.value.clearAll
  const visibleRouteIds = fogMasking ? new Set(revealedRoads.value.map((route) => route.id)) : null
  const groups = new Map<
    string,
    { length: number; roadClass: string; points: [number, number][] }
  >()
  for (const route of terrainAtlas.roads) {
    if (visibleRouteIds && !visibleRouteIds.has(route.id)) continue
    for (const corridorId of route.corridorIds ?? []) {
      const existing = groups.get(corridorId)
      if (!existing || route.length > existing.length) {
        groups.set(corridorId, {
          length: route.length,
          roadClass: route.roadClass ?? 'regional',
          points: route.points,
        })
      }
    }
  }
  return [...groups.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([id, data]) => {
      const point = pointAlongPolyline(data.points, 0.5) ?? [50, 50]
      return { id, x: point[0], y: point[1], roadClass: data.roadClass }
    })
})

const overlayItems = computed<OverlayAnchor[]>(() => {
  const items: OverlayAnchor[] = overlayMarkers.value.map((marker) => ({
    id: `marker-${marker.id}`,
    x: marker.x,
    y: marker.y,
    lift: marker.explorer ? 1.5 : 1.2,
  }))
  for (const shield of corridorShields.value) {
    items.push({
      id: `corridor-${shield.id}`,
      x: shield.x,
      y: shield.y,
      lift: 0.75,
    })
  }
  if (showRegions.value && !territoryMode.value) {
    for (const region of terrainAtlas.regions) {
      items.push({
        id: `label-region-${region.id}`,
        x: region.label[0],
        y: region.label[1],
        lift: 0.9,
      })
    }
  }
  return items
})

const regionRowData = computed(() =>
  terrainAtlas.regions.map((region) => {
    const sites = terrainAtlas.places.filter((place) => place.regionId === region.id)
    const known = sites.filter((place) => knownPlaceIds.value.has(place.id))
    return {
      region,
      total: sites.length,
      known: known.length,
      biomes: Object.entries(region.biomeShares).slice(0, 2),
    }
  })
)

const regionSites = computed(() => {
  const region = focusedRegion.value
  if (!region) return []
  return knownPlaces.value.filter((place) => place.regionId === region.id)
})

const collectiblePlace = computed(() => terrainAtlas.places.find((place) => place.collectible))
const collectibleKnown = computed(
  () => collectiblePlace.value !== undefined && knownPlaceIds.value.has(collectiblePlace.value.id)
)
const collectibleHint = computed(() => {
  if (scenarioEntry.value.id === 'unveiled') {
    return 'Cache 03 sits on the Divide. The full survey is charted; seven more caches dot the routes.'
  }
  if (collectibleKnown.value) {
    return 'Cache 03 sits on the Divide. The rest are still beyond the fog.'
  }
  return 'Cache 03 is not charted yet. Follow the river valley north from Vault 42.'
})

const biomeTotal = computed(() => Object.values(biomeCounts).reduce((sum, count) => sum + count, 0))
const biomeRows = computed(() =>
  terrainAtlas.biomes
    .map((name) => ({
      name,
      count: biomeCounts[name] ?? 0,
      share: biomeTotal.value > 0 ? (biomeCounts[name] ?? 0) / biomeTotal.value : 0,
    }))
    .sort((a, b) => b.count - a.count)
)

const dryPlaces = computed(
  () => terrainAtlas.places.filter((place) => place.elevation > terrainAtlas.seaLevel).length
)
const roadLinkedPlaces = computed(() => {
  const linked = new Set<string>()
  for (const route of terrainAtlas.roads) {
    linked.add(route.from)
    linked.add(route.to)
  }
  return terrainAtlas.places.filter((place) => linked.has(place.id)).length
})

function setOverlayEl(key: string, el: Element | ComponentPublicInstance | null): void {
  if (el instanceof HTMLElement) overlayEls.set(key, el)
  else overlayEls.delete(key)
}

function overlayRef(key: string) {
  return (el: Element | ComponentPublicInstance | null) => setOverlayEl(key, el)
}

const projectedAnchors = new Map<string, { x: number; y: number; visible: boolean }>()

function projectAnchor(id: string, x: number, y: number, visible: boolean): void {
  if (id === '__frame__') {
    projectedAnchors.clear()
    return
  }
  if (id === '__frame_end__') {
    layoutOverlays()
    return
  }
  projectedAnchors.set(id, { x, y, visible })
}

function layoutOverlays(): void {
  const isProtected = (marker: OverlayMarker) =>
    Boolean(marker.home) ||
    Boolean(marker.explorer) ||
    Boolean(marker.waypoint) ||
    marker.id === focus.value
  const maxTier = zoomTier.value === 'overview' ? 1 : zoomTier.value === 'regional' ? 2 : 3
  const clusterRadius = zoomTier.value === 'overview' ? 38 : zoomTier.value === 'regional' ? 32 : 24
  const candidates: { marker: OverlayMarker; x: number; y: number }[] = []
  for (const marker of overlayMarkers.value) {
    const projection = projectedAnchors.get(`marker-${marker.id}`)
    if (!projection?.visible) continue
    if (
      cameraDistance.value < 12 &&
      marker.id === focus.value &&
      (selectedLandmark.value || selectedReport.value)
    )
      continue
    if (marker.tier > maxTier && !isProtected(marker)) continue
    candidates.push({ marker, x: projection.x, y: projection.y })
  }
  candidates.sort((left, right) => {
    const leftKey = isProtected(left.marker) ? -1 : left.marker.tier
    const rightKey = isProtected(right.marker) ? -1 : right.marker.tier
    return leftKey - rightKey || left.marker.id.localeCompare(right.marker.id)
  })
  interface Bucket {
    members: { marker: OverlayMarker; x: number; y: number }[]
    x: number
    y: number
  }
  const buckets: Bucket[] = []
  for (const item of candidates) {
    let best: Bucket | null = null
    let bestDistance = Number.POSITIVE_INFINITY
    for (const bucket of buckets) {
      const distance = Math.hypot(item.x - bucket.x, item.y - bucket.y)
      if (distance <= clusterRadius && distance < bestDistance) {
        best = bucket
        bestDistance = distance
      }
    }
    if (best) {
      best.members.push(item)
      best.x = best.members.reduce((sum, entry) => sum + entry.x, 0) / best.members.length
      best.y = best.members.reduce((sum, entry) => sum + entry.y, 0) / best.members.length
    } else {
      buckets.push({ members: [item], x: item.x, y: item.y })
    }
  }
  const visibleMarkers = new Map<string, { x: number; y: number }>()
  const nextClusters: ClusterMarker[] = []
  for (const bucket of buckets) {
    const protectedMembers = bucket.members.filter((item) => isProtected(item.marker))
    if (protectedMembers.length > 0) {
      for (const item of protectedMembers) {
        visibleMarkers.set(item.marker.id, { x: item.x, y: item.y })
      }
      continue
    }
    if (bucket.members.length >= 2) {
      const ids = bucket.members.map((item) => item.marker.id).sort()
      nextClusters.push({
        id: ids.join('+'),
        count: bucket.members.length,
        screenX: bucket.x,
        screenY: bucket.y,
        mapX: bucket.members.reduce((sum, item) => sum + item.marker.x, 0) / bucket.members.length,
        mapY: bucket.members.reduce((sum, item) => sum + item.marker.y, 0) / bucket.members.length,
      })
    } else {
      const item = bucket.members[0]
      visibleMarkers.set(item.marker.id, { x: item.x, y: item.y })
    }
  }
  for (const [key, element] of overlayEls) {
    if (!key.startsWith('marker-')) continue
    const markerId = key.slice('marker-'.length)
    const position = visibleMarkers.get(markerId)
    if (!position) {
      element.style.visibility = 'hidden'
      continue
    }
    element.classList.toggle('label-below', territoryMode.value && position.y < 90)
    element.style.transform = `translate3d(${position.x}px, ${position.y}px, 0)`
    element.style.visibility = 'visible'
  }
  clusterMarkers.value = nextClusters
  const obstacles = [
    ...visibleMarkers.values(),
    ...nextClusters.map((cluster) => ({ x: cluster.screenX, y: cluster.screenY })),
  ]
  const selectedProjection = projectedAnchors.get(`marker-${focus.value}`)
  const waypointId = activePlaytest.value?.waypoint
  const waypointProjection = waypointId ? projectedAnchors.get(`marker-${waypointId}`) : undefined
  const blocksRegion = (
    projection: { x: number; y: number; visible: boolean } | undefined,
    x: number,
    y: number
  ) =>
    Boolean(
      projection?.visible && Math.abs(projection.x - x) < 130 && Math.abs(projection.y - y) < 76
    )
  for (const region of terrainAtlas.regions) {
    const key = `label-region-${region.id}`
    const element = overlayEls.get(key)
    if (!element) continue
    const projection = projectedAnchors.get(key)
    if (!projection?.visible) {
      element.style.visibility = 'hidden'
      continue
    }
    let finalVisible = !(
      blocksRegion(selectedProjection, projection.x, projection.y) ||
      blocksRegion(waypointProjection, projection.x, projection.y)
    )
    if (finalVisible) {
      for (const position of obstacles) {
        if (Math.abs(position.x - projection.x) < 62 && Math.abs(position.y - projection.y) < 26) {
          finalVisible = false
          break
        }
      }
    }
    element.style.transform = `translate3d(${projection.x}px, ${projection.y}px, 0)`
    element.style.visibility = finalVisible ? 'visible' : 'hidden'
  }
  for (const shield of corridorShields.value) {
    const key = `corridor-${shield.id}`
    const element = overlayEls.get(key)
    if (!element) continue
    const projection = projectedAnchors.get(key)
    if (!projection?.visible || zoomTier.value === 'overview') {
      element.style.visibility = 'hidden'
      continue
    }
    const blocked = obstacles.some(
      (position) =>
        Math.abs(position.x - projection.x) < 44 && Math.abs(position.y - projection.y) < 20
    )
    element.style.transform = `translate3d(${projection.x}px, ${projection.y}px, 0)`
    element.style.visibility = blocked ? 'hidden' : 'visible'
  }
}

function focusCluster(cluster: ClusterMarker): void {
  scene?.focusOn(cluster.mapX, cluster.mapY)
}

function syncOverlay(): void {
  scene?.setOverlayItems(overlayItems.value)
}

function syncScene(): void {
  if (!scene) return
  scene.updateReveal({
    knownPlaces: knownPlaces.value,
    revealedRoads: revealedRoads.value,
    clearAll: scenarioEntry.value.clearAll,
  })
  syncOverlay()
  scene.setZoomTier(zoomTier.value)
  scene.setPreviewRoute(previewRoute.value)
  scene.setRaidVisible(raidVisible.value)
  scene.setLayerVisibility('fog', showFog.value)
  scene.setLayerVisibility('regions', showRegions.value)
  scene.setLayerVisibility('rivers', showRivers.value)
  scene.setLayerVisibility('roads', showRoads.value)
  scene.setLayerVisibility('rails', showRails.value)
  scene.setLayerVisibility('details', showDetails.value)
  scene.setLayerVisibility('contours', showContours.value)
}

function toggleTerritories() {
  territoryMode.value = !territoryMode.value
  if (territoryMode.value) {
    filter.value = 'all'
    resetCamera(true)
  }
  openTool.value = null
}

function selectFilter(id: FilterId): void {
  territoryMode.value = false
  filter.value = id
  const current = selectedPlace.value
  if (current && !current.home && id !== 'all' && current.category !== id) {
    focus.value = 'home'
  }
}

const canInspectSwamp = computed(
  () => selectedPlace.value?.id === 'tidewater' && scenarioEntry.value.clearAll
)
function inspectLandmark() {
  const kind = selectedReport.value?.kind ?? selectedLandmark.value
  showDetails.value = true
  if (canInspectSwamp.value) scene?.inspectSwamp()
  else if (kind) scene?.inspectLandmark(kind)
  containerRef.value?.scrollIntoView({ block: 'nearest' })
}

function visitTerritorySite(place: TerrainPlace) {
  territoryMode.value = false
  filter.value = 'all'
  selectPlace(place.id)
  scene?.focusOn(place.x, place.y, 32)
  containerRef.value?.scrollIntoView({ block: 'nearest' })
}

function selectPlace(id: string): void {
  const playtest = activePlaytest.value
  if (playtest && id !== playtest.from && id !== playtest.to && id !== playtest.waypoint) {
    activePlaytestId.value = null
  }
  focus.value = id
  const report = reports.value.find((entry) => entry.id === id)
  if (territoryMode.value && report) {
    const { place, radius } = report
    scene?.focusOn(place.x, place.y, radius * 3.5)
  }
}

function launchPlaytest(playtest: TravelPlaytestScenario): void {
  territoryMode.value = false
  filter.value = 'all'
  activePlaytestId.value = playtest.id
  routeChoice.value = 'fastest'
  focus.value = playtest.to
}

function selectRegion(regionId: string): void {
  focus.value = regionFocusId(regionId)
}

function setLayer(layer: keyof LayerVisibility, value: boolean): void {
  if (layer === 'fog') showFog.value = value
  else if (layer === 'regions') showRegions.value = value
  else if (layer === 'rivers') showRivers.value = value
  else if (layer === 'roads') showRoads.value = value
  else if (layer === 'rails') showRails.value = value
  else if (layer === 'details') showDetails.value = value
  else showContours.value = value
}

function resetCamera(topDown = false): void {
  scene?.resetView(topDown, territoryMode.value)
}

function layerActive(layer: keyof LayerVisibility): boolean {
  if (layer === 'fog') return showFog.value
  if (layer === 'regions') return showRegions.value
  if (layer === 'rivers') return showRivers.value
  if (layer === 'roads') return showRoads.value
  if (layer === 'rails') return showRails.value
  if (layer === 'details') return showDetails.value
  return showContours.value
}

function toggleLayer(layer: keyof LayerVisibility): void {
  setLayer(layer, !layerActive(layer))
}

function ensureFocus(): void {
  if (focus.value.startsWith(REGION_FOCUS_PREFIX) || focus.value === PARTY_ID) return
  const place = placeById(focus.value)
  if (!place || !knownPlaceIds.value.has(place.id)) focus.value = 'home'
}

function formatHours(hours: number): string {
  if (hours < 0.1) return '<0.1 h'
  return `${Math.round(hours * 10) / 10} h`
}

function formatDistance(units: number): string {
  return `${Math.round(units * 10) / 10} units`
}

function dangerText(label: string): string {
  return `${label.charAt(0).toUpperCase()}${label.slice(1)} danger`
}

function threatText(threat: PlaceThreat): string {
  return `${threat.label.charAt(0).toUpperCase()}${threat.label.slice(1)} · ${threat.note}`
}

function roadMix(plan: RoutePlan): string {
  return Object.entries(plan.roadClassLengths)
    .filter((entry): entry is [string, number] => typeof entry[1] === 'number')
    .sort((left, right) => right[1] - left[1])
    .map(([roadClass, length]) => `${roadClass} ${Math.round(length)}`)
    .join(' · ')
}

function biomeLabel(biome: string): string {
  return biome.replace(/^./, (first) => first.toUpperCase())
}

watch(territoryMode, (enabled) => scene?.showTerritories(enabled))
watch(scenario, () => {
  activePlaytestId.value = null
  routeChoice.value = 'fastest'
  ensureFocus()
  syncScene()
})
watch(focus, () => {
  routeChoice.value = 'fastest'
})
watch(knownPlaceIds, syncScene)
watch(overlayItems, syncOverlay)
watch(zoomTier, (tier) => scene?.setZoomTier(tier))
watch(previewRoute, (points) => scene?.setPreviewRoute(points))
watch(raidVisible, (visible) => scene?.setRaidVisible(visible))
watch(showFog, (value) => scene?.setLayerVisibility('fog', value))
watch(showRegions, (value) => {
  scene?.setLayerVisibility('regions', value)
  syncOverlay()
})
watch(showRivers, (value) => scene?.setLayerVisibility('rivers', value))
watch(showRoads, (value) => scene?.setLayerVisibility('roads', value))
watch(showRails, (value) => scene?.setLayerVisibility('rails', value))
watch(showDetails, (value) => scene?.setLayerVisibility('details', value))
watch(showContours, (value) => scene?.setLayerVisibility('contours', value))

onMounted(() => {
  if (!containerRef.value) return
  try {
    scene = new TerrainScene(containerRef.value, sampleDataset, {
      onProject: projectAnchor,
      onCaravan: (available, active) => {
        hasCaravan.value = available
        following.value = active
      },
      onCameraDistance: (distance) => {
        cameraDistance.value = distance
      },
      onHover: (info) => {
        hover.value = info
      },
    })
    syncScene()
  } catch (error) {
    sceneError.value =
      error instanceof Error
        ? `WebGL terrain view unavailable: ${error.message}`
        : 'WebGL terrain view unavailable in this browser.'
  }
})

onBeforeUnmount(() => {
  scene?.dispose()
  scene = null
  overlayEls.clear()
})
</script>

<template>
  <div class="terrain-preview">
    <section
      class="atlas-sheet"
      aria-label="3D terrain atlas"
      :class="openTool && `show-${openTool}`"
      @keydown.esc="openTool = null"
    >
      <header class="atlas-masthead">
        <div class="masthead-copy">
          <h2 class="masthead-title">3D Terrain Atlas</h2>
          <p class="masthead-sub">
            Explore six regions and plan routes on a sample map. Changes here won’t affect your
            vault.
          </p>
        </div>
        <dl class="sheet-stamp">
          <div>
            <dt>Seed</dt>
            <dd>{{ terrainAtlas.seed }}</dd>
          </div>
          <div>
            <dt>Grid</dt>
            <dd>{{ terrainAtlas.width }} × {{ terrainAtlas.height }}</dd>
          </div>
          <div>
            <dt>Checksum</dt>
            <dd>{{ terrainAtlas.checksum.slice(0, 12) }}</dd>
          </div>
          <div>
            <dt>Known</dt>
            <dd>{{ knownCount }} / {{ terrainAtlas.places.length }} places</dd>
          </div>
        </dl>
      </header>

      <div class="mobile-tools" role="group" aria-label="Map controls">
        <Button
          v-for="tool in mobileTools"
          :key="tool"
          type="button"
          size="sm"
          :variant="openTool === tool ? 'default' : 'outline'"
          :aria-expanded="openTool === tool"
          :aria-controls="tool === 'Layers' ? 'atlas-Layers atlas-fog' : `atlas-${tool}`"
          @click="openTool = openTool === tool ? null : tool"
        >
          {{ tool }}
          <span v-if="tool === 'Sites' && filter !== 'all'">{{ filterCounts[filter] }}</span>
          <Icon
            :icon="openTool === tool ? 'mdi:chevron-up' : 'mdi:chevron-down'"
            aria-hidden="true"
          />
        </Button>
      </div>
      <div class="atlas-toolbar">
        <div id="atlas-Sites" class="toolbar-group" role="group" aria-label="Filter sites">
          <span class="toolbar-label">Sites</span>
          <div class="filter-row">
            <Button
              type="button"
              size="xs"
              class="filter-chip"
              :variant="territoryMode ? 'default' : 'outline'"
              :aria-pressed="territoryMode"
              @click="toggleTerritories"
            >
              <Icon icon="mdi:atom" /> Territories
              <span class="filter-count">{{ reports.length }}</span>
            </Button>
            <Button
              v-for="entry in SITE_FILTERS"
              :key="entry.id"
              type="button"
              size="xs"
              :variant="!territoryMode && filter === entry.id ? 'default' : 'outline'"
              class="filter-chip"
              :class="{ 'is-active': !territoryMode && filter === entry.id }"
              :aria-pressed="!territoryMode && filter === entry.id"
              :disabled="filterCounts[entry.id] === 0 && entry.id !== 'all'"
              @click="selectFilter(entry.id)"
            >
              {{ entry.label }}
              <span class="filter-count">{{ filterCounts[entry.id] }}</span>
            </Button>
          </div>
        </div>
        <div id="atlas-Layers" class="toolbar-group" role="group" aria-label="Map layers">
          <span class="toolbar-label">Layers</span>
          <div class="filter-row">
            <Button
              v-for="layer in LAYER_TOGGLES"
              :key="layer.id"
              type="button"
              size="xs"
              :variant="layerActive(layer.id) ? 'default' : 'outline'"
              class="filter-chip"
              :aria-pressed="layerActive(layer.id)"
              @click="toggleLayer(layer.id)"
            >
              <span class="layer-mark" aria-hidden="true">{{
                layerActive(layer.id) ? '◉' : '○'
              }}</span>
              {{ layer.label }}
            </Button>
          </div>
        </div>
      </div>

      <div class="atlas-workspace">
        <div class="map-column">
          <div id="atlas-fog" class="scenario-controls">
            <DevScenarioBar v-model="scenario" label="Fog" :options="SCENARIO_OPTIONS" />
          </div>
          <div ref="containerRef" class="terrain-frame">
            <div v-show="!following" class="terrain-overlay">
              <div
                v-for="region in terrainAtlas.regions"
                v-show="showRegions && !territoryMode"
                :key="`label-${region.id}`"
                :ref="overlayRef(`label-region-${region.id}`)"
                class="overlay-anchor region-anchor"
              >
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  class="region-label"
                  :class="{ 'is-focused': focusedRegion?.id === region.id }"
                  :aria-pressed="focusedRegion?.id === region.id"
                  @click="selectRegion(region.id)"
                >
                  <span class="region-label__name">{{ region.name }}</span>
                  <span class="region-label__sub">{{ region.subtitle }}</span>
                </Button>
              </div>

              <div
                v-for="shield in corridorShields"
                :key="`corridor-${shield.id}`"
                :ref="overlayRef(`corridor-${shield.id}`)"
                class="overlay-anchor corridor-anchor"
              >
                <span class="corridor-shield" :class="`corridor-shield--${shield.roadClass}`">
                  {{ shield.id }}
                </span>
              </div>

              <div
                v-for="marker in overlayMarkers"
                :key="`marker-${marker.id}`"
                :ref="overlayRef(`marker-${marker.id}`)"
                class="overlay-anchor marker-anchor"
                :class="{
                  'is-raised': focus === marker.id,
                  'is-home-anchor': Boolean(marker.home),
                }"
              >
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  class="terrain-pin"
                  :class="[
                    `terrain-pin--${marker.family}`,
                    {
                      'is-selected': focus === marker.id,
                      'is-territory': territoryMode,
                      'is-home': marker.home,
                      'is-raid': marker.raidable,
                      'is-explorer': marker.explorer,
                      'is-waypoint': marker.waypoint,
                    },
                  ]"
                  :aria-label="`${marker.name}: ${marker.status}`"
                  :aria-pressed="focus === marker.id"
                  :title="`${marker.name} · ${marker.status}`"
                  @click="selectPlace(marker.id)"
                >
                  <Icon :icon="marker.icon" class="terrain-pin__icon" aria-hidden="true" />
                  <span v-if="marker.raidable" class="terrain-pin__alert" aria-hidden="true">
                    <Icon icon="mdi:sword-cross" />
                  </span>
                  <span v-if="marker.collectible" class="terrain-pin__cache" aria-hidden="true" />
                  <span class="terrain-pin__label" aria-hidden="true">{{ marker.name }}</span>
                </Button>
              </div>

              <Button
                v-for="cluster in clusterMarkers"
                :key="`cluster-${cluster.id}`"
                type="button"
                size="xs"
                variant="outline"
                class="terrain-cluster"
                :style="{
                  transform: `translate3d(${cluster.screenX}px, ${cluster.screenY}px, 0) translate(-50%, -50%)`,
                }"
                :aria-label="`${cluster.count} nearby sites. Zoom in to inspect.`"
                :title="`${cluster.count} nearby sites`"
                @click="focusCluster(cluster)"
              >
                <span class="terrain-cluster__count">{{ cluster.count }}</span>
              </Button>

              <p v-if="hover" class="hover-readout" aria-live="off">
                <span class="hover-coord"
                  >{{ Math.round(hover.x) }}, {{ Math.round(hover.y) }}</span
                >
                <span>{{
                  hover.biome === 'swamp'
                    ? 'Cypress Swamp'
                    : hover.water
                      ? 'Water'
                      : biomeLabel(hover.biome)
                }}</span>
                <span>{{ Math.round(hover.elevation * 100) }} elev</span>
                <span v-if="hover.regionId" class="hover-region">{{
                  terrainAtlas.regions.find((region) => region.id === hover?.regionId)?.name
                }}</span>
              </p>
              <p class="scene-hint" aria-hidden="true">
                Drag to orbit · right-drag to pan · wheel to zoom
              </p>
              <p v-if="sceneError" class="scene-error" role="alert">{{ sceneError }}</p>
            </div>
          </div>

          <div class="camera-controls" role="group" aria-label="Camera">
            <span class="zoom-tier" aria-live="polite">{{ zoomTierLabel }}</span>
            <Button
              v-if="hasCaravan"
              type="button"
              size="xs"
              variant="outline"
              class="filter-chip camera-button"
              :aria-pressed="following"
              @click="scene?.toggleCaravan()"
            >
              {{ following ? 'Stop following' : 'Follow caravan' }}
            </Button>
            <Button
              type="button"
              size="xs"
              variant="outline"
              class="filter-chip camera-button"
              @click="resetCamera(false)"
            >
              Reset view
            </Button>
            <Button
              type="button"
              size="xs"
              variant="outline"
              class="filter-chip camera-button"
              @click="resetCamera(true)"
            >
              Top view
            </Button>
          </div>
          <div id="atlas-Legend" class="map-legend">
            <div class="legend-block" aria-label="Biome legend">
              <span class="legend-title">Biomes</span>
              <span v-for="biome in terrainAtlas.biomes" :key="biome" class="legend-item">
                <span class="biome-swatch" :class="`biome-swatch--${biome}`" aria-hidden="true" />
                {{ biomeLabel(biome) }}
              </span>
            </div>
            <div class="legend-block" aria-label="Route legend">
              <span class="legend-title">Overlays</span>
              <span class="legend-item">
                <span class="legend-line legend-line--highway" aria-hidden="true" />
                Highway
              </span>
              <span class="legend-item">
                <span class="legend-line legend-line--regional" aria-hidden="true" />
                Regional
              </span>
              <span class="legend-item">
                <span class="legend-line legend-line--local" aria-hidden="true" />
                Local
              </span>
              <span class="legend-item">
                <span class="legend-line legend-line--trail" aria-hidden="true" />
                Trail
              </span>
              <span class="legend-item">
                <span class="legend-line legend-line--rail" aria-hidden="true" />
                Rail
              </span>
              <span class="legend-item">
                <span class="legend-line legend-line--preview" aria-hidden="true" />
                Route preview
              </span>
              <span class="legend-item">
                <span class="legend-region" aria-hidden="true" />
                Region blueprint
              </span>
            </div>
          </div>
        </div>

        <aside class="atlas-notes" aria-label="Atlas details">
          <section v-if="territoryMode" class="notes-section" aria-label="Territory reports">
            <h3 class="section-label">Territory reports</h3>
            <p class="playtest-objective">
              {{
                reports.length
                  ? 'Select a report to survey the area. Borders are approximate.'
                  : 'No reports yet. Switch to Fully charted to see all territories.'
              }}
            </p>
            <div class="mt-2 grid max-h-60 gap-1 overflow-y-auto">
              <Button
                v-for="entry in reports"
                :key="entry.id"
                variant="outline"
                type="button"
                class="h-auto justify-start gap-2 whitespace-normal px-2 py-2 text-left"
                :class="{ 'bg-theme-primary/15': entry.id === focus }"
                :aria-pressed="entry.id === focus"
                @click="selectPlace(entry.id)"
              >
                <Icon
                  :icon="entry.icon"
                  class="size-5 shrink-0 text-[var(--pin-color)]"
                  :class="`terrain-pin--${entry.kind}`"
                />
                <span class="grid gap-1"
                  ><strong>{{ entry.title }}</strong
                  ><span class="text-xs opacity-80">{{ entry.faction }}</span></span
                >
              </Button>
            </div>
          </section>
          <article v-if="selectedPlace" class="note-sheet">
            <header class="note-head">
              <span
                class="note-emblem"
                :class="`terrain-pin--${selectedPlace.family}`"
                aria-hidden="true"
              >
                <Icon :icon="selectedReport?.icon ?? selectedPlace.icon" />
              </span>
              <div class="note-heading">
                <h3 class="note-title">{{ selectedReport?.title ?? selectedPlace.name }}</h3>
                <p class="note-status">{{ selectedReport?.faction ?? selectedPlace.status }}</p>
              </div>
            </header>
            <Button
              variant="ghost"
              v-if="selectedLandmark"
              type="button"
              class="relative mt-4 block h-auto w-full cursor-zoom-in p-0"
              @click="inspectLandmark"
            >
              <img
                :src="artwork[selectedLandmark]"
                :alt="selectedPlace.name"
                width="1000"
                height="740"
                class="aspect-[50/37] w-full rounded-sm object-contain"
              />
              <span
                class="absolute bottom-2 right-2 rounded-sm bg-black/85 px-2 py-1 text-xs text-theme-primary"
                >Inspect in 3D</span
              >
            </Button>
            <p
              v-if="selectedReport && selectedReport.title !== selectedPlace.name"
              class="mt-3 text-xs text-theme-primary"
            >
              Near {{ selectedPlace.name }}
            </p>
            <p class="note-copy">{{ selectedReport?.report ?? selectedPlace.description }}</p>
            <Button
              v-if="selectedReport || canInspectSwamp"
              variant="outline"
              size="sm"
              type="button"
              class="mt-3 w-full"
              @click="inspectLandmark"
            >
              {{ selectedReport?.inspect ?? 'Inspect Cypress Swamp' }}
            </Button>
            <div v-if="territoryMode && territorySites.length" class="region-sites">
              <p class="section-label">Nearby known sites</p>
              <Button
                v-for="site in territorySites"
                :key="site.id"
                variant="ghost"
                size="xs"
                type="button"
                class="site-row"
                @click="visitTerritorySite(site)"
              >
                <Icon :icon="site.icon" aria-hidden="true" />
                <span class="site-row-name">{{ site.name }}</span>
                <span class="site-row-status">{{ site.category }}</span>
              </Button>
            </div>
            <div
              v-if="previewSaferPlan"
              class="route-choice"
              role="group"
              aria-label="Route alternative"
            >
              <Button
                type="button"
                size="xs"
                :variant="routeChoice === 'fastest' ? 'default' : 'outline'"
                class="filter-chip"
                :class="{ 'is-active': routeChoice === 'fastest' }"
                :aria-pressed="routeChoice === 'fastest'"
                @click="routeChoice = 'fastest'"
              >
                Fastest
              </Button>
              <Button
                type="button"
                size="xs"
                :variant="routeChoice === 'safer' ? 'default' : 'outline'"
                class="filter-chip"
                :class="{ 'is-active': routeChoice === 'safer' }"
                :aria-pressed="routeChoice === 'safer'"
                @click="routeChoice = 'safer'"
              >
                Safer
              </Button>
            </div>
            <dl class="note-facts">
              <div>
                <dt>Region</dt>
                <dd>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    class="note-link"
                    @click="selectRegion(selectedPlace.regionId)"
                  >
                    <Icon icon="mdi:map-marker" aria-hidden="true" />
                    {{ focusedRegion?.name }}
                  </Button>
                </dd>
              </div>
              <div>
                <dt>Terrain</dt>
                <dd>{{ biomeLabel(selectedPlace.biome) }}</dd>
              </div>
              <div>
                <dt>Elevation</dt>
                <dd>{{ Math.round(selectedPlace.elevation * 100) }} index</dd>
              </div>
              <div v-if="!selectedPlace.home && previewPlan">
                <dt>Route from Vault 42</dt>
                <dd :class="{ 'route-summary--active': routeChoice === 'fastest' }">
                  {{ formatDistance(previewPlan.length) }} ·
                  {{ formatHours(previewPlan.etaHours) }} ·
                  {{ dangerText(previewPlan.dangerLabel) }}
                </dd>
              </div>
              <div v-if="previewSaferPlan">
                <dt>Safer alternative</dt>
                <dd :class="{ 'route-summary--active': routeChoice === 'safer' }">
                  {{ formatDistance(previewSaferPlan.length) }} ·
                  {{ formatHours(previewSaferPlan.etaHours) }} ·
                  {{ dangerText(previewSaferPlan.dangerLabel) }}
                </dd>
              </div>
              <div v-if="!selectedPlace.home && !previewPlan">
                <dt>Route from Vault 42</dt>
                <dd>
                  Off-road approach
                  <template v-if="selectedPlace.id === activePlaytest?.waypoint">
                    · {{ formatDistance(playtestWaypointOffset ?? 0) }} from
                    {{ placeById(activePlaytest.to)?.name }}
                  </template>
                </dd>
              </div>
              <div v-if="activePreviewPlan && activePreviewPlan.segments.length">
                <dt>Road mix</dt>
                <dd>{{ roadMix(activePreviewPlan) }}</dd>
              </div>
              <div
                v-if="
                  activePreviewPlan &&
                  (activePreviewPlan.bridgeCount || activePreviewPlan.tunnelCount)
                "
              >
                <dt>Crossings</dt>
                <dd>
                  {{ activePreviewPlan.bridgeCount }} bridges ·
                  {{ activePreviewPlan.tunnelCount }} tunnels
                </dd>
              </div>
              <div
                v-if="
                  activePlaytest?.waypoint &&
                  playtestWaypoint &&
                  selectedPlace.id === activePlaytest.to
                "
              >
                <dt>Waypoint</dt>
                <dd>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    class="note-link"
                    @click="selectPlace(playtestWaypoint.id)"
                  >
                    <Icon icon="mdi:map-marker" aria-hidden="true" />
                    {{ playtestWaypoint.name }}
                  </Button>
                  · {{ formatDistance(playtestWaypointOffset ?? 0) }} off-road
                </dd>
              </div>
              <div v-if="activePlaytest?.id === 'first-expedition' && playtestReturnPlan">
                <dt>Return leg</dt>
                <dd>
                  {{ formatDistance(playtestReturnPlan.length) }} ·
                  {{ formatHours(playtestReturnPlan.etaHours) }} back to Vault 42
                </dd>
              </div>
              <div
                v-if="
                  selectedPlaceThreat &&
                  selectedPlaceThreat.label !== 'friendly' &&
                  selectedPlaceThreat.label !== 'home'
                "
              >
                <dt>Destination threat</dt>
                <dd>{{ threatText(selectedPlaceThreat) }}</dd>
              </div>
            </dl>
            <div v-if="selectedPlace.collectible" class="note-meter">
              <div class="meter-head">
                <span>{{ selectedPlace.collectible.label }}</span>
                <span
                  >{{ selectedPlace.collectible.found }} /
                  {{ selectedPlace.collectible.total }}</span
                >
              </div>
              <div
                class="meter-track"
                role="progressbar"
                :aria-label="selectedPlace.collectible.label"
                :aria-valuenow="selectedPlace.collectible.found"
                aria-valuemin="0"
                :aria-valuemax="selectedPlace.collectible.total"
              >
                <span
                  class="meter-fill"
                  :style="{
                    width: `${(selectedPlace.collectible.found / selectedPlace.collectible.total) * 100}%`,
                  }"
                />
              </div>
            </div>
            <div v-if="selectedPlace.raidable" class="raid-callout" role="status">
              <Icon icon="mdi:sword-cross" aria-hidden="true" />
              <div>
                <strong>Raid inbound</strong>
                <span>Party from {{ selectedPlace.name }} · 18 min out</span>
              </div>
            </div>
            <p v-if="selectedPlace.home" class="home-callout">
              <Icon icon="mdi:cog" aria-hidden="true" />
              38 dwellers safe below the Divide
            </p>
          </article>

          <article v-else-if="selectedParty" class="note-sheet">
            <header class="note-head">
              <span class="note-emblem terrain-pin--exploring" aria-hidden="true">
                <Icon icon="mdi:account-group" />
              </span>
              <div class="note-heading">
                <h3 class="note-title">{{ selectedParty.name }}</h3>
                <p class="note-status">{{ selectedParty.status }}</p>
              </div>
            </header>
            <p class="note-copy">{{ selectedParty.description }}</p>
            <dl class="note-facts">
              <div>
                <dt>Region</dt>
                <dd>{{ focusedRegion?.name }}</dd>
              </div>
              <div>
                <dt>Progress</dt>
                <dd>58% to Coyote Wash</dd>
              </div>
            </dl>
          </article>

          <article v-else-if="focusedRegion" class="note-sheet">
            <header class="note-head">
              <span
                class="region-emblem"
                :class="`region-swatch--${focusedRegion.id}`"
                aria-hidden="true"
              />
              <div class="note-heading">
                <h3 class="note-title">{{ focusedRegion.name }}</h3>
                <p class="note-status">{{ focusedRegion.subtitle }}</p>
              </div>
            </header>
            <p class="note-copy">{{ focusedRegion.lore }}</p>
            <div class="region-stats">
              <div class="stat-row">
                <span>Mean elevation</span>
                <span>{{ Math.round(focusedRegion.meanElevation * 100) }}</span>
              </div>
              <div
                v-for="[biome, share] in Object.entries(focusedRegion.biomeShares).slice(0, 4)"
                :key="biome"
                class="biome-share"
              >
                <span class="biome-share__label">
                  <span class="biome-swatch" :class="`biome-swatch--${biome}`" aria-hidden="true" />
                  {{ biomeLabel(biome) }}
                </span>
                <span class="biome-share__track">
                  <span
                    class="biome-share__fill"
                    :style="{ width: `${share * 100}%` }"
                    aria-hidden="true"
                  />
                </span>
                <span class="biome-share__value">{{ Math.round(share * 100) }}%</span>
              </div>
            </div>
            <div v-if="regionSites.length" class="region-sites">
              <p class="section-label">Known places</p>
              <Button
                v-for="site in regionSites"
                :key="site.id"
                type="button"
                variant="ghost"
                size="xs"
                class="site-row"
                @click="selectPlace(site.id)"
              >
                <Icon :icon="site.icon" aria-hidden="true" />
                <span class="site-row-name">{{ site.name }}</span>
                <span class="site-row-status">{{ site.status }}</span>
              </Button>
            </div>
          </article>

          <section class="notes-section" aria-label="Regions">
            <h3 class="section-label">Regions</h3>
            <div class="region-list">
              <Button
                v-for="entry in regionRowData"
                :key="entry.region.id"
                type="button"
                variant="ghost"
                size="xs"
                class="region-row"
                :class="{ 'is-active': focusedRegion?.id === entry.region.id }"
                :aria-pressed="focusedRegion?.id === entry.region.id"
                @click="selectRegion(entry.region.id)"
              >
                <span
                  class="region-pip"
                  :class="`region-swatch--${entry.region.id}`"
                  aria-hidden="true"
                />
                <span class="region-row-name">{{ entry.region.name }}</span>
                <span class="region-row-sites">{{ entry.known }} / {{ entry.total }} known</span>
              </Button>
            </div>
          </section>

          <section class="notes-section" aria-label="Sample journeys">
            <h3 class="section-label">Sample journeys</h3>
            <div class="playtest-list">
              <Button
                v-for="playtest in TRAVEL_PLAYTEST_SCENARIOS"
                :key="playtest.id"
                type="button"
                size="xs"
                variant="outline"
                class="filter-chip"
                :class="{ 'is-active': activePlaytest?.id === playtest.id }"
                :aria-pressed="activePlaytest?.id === playtest.id"
                @click="launchPlaytest(playtest)"
              >
                {{ playtest.label }}
              </Button>
            </div>
            <p class="playtest-objective">
              {{
                activePlaytest?.objective ??
                'Pick a scenario to inspect route distance, ETA, road mix, danger and safer alternatives.'
              }}
            </p>
          </section>

          <section v-if="collectiblePlace" class="notes-section" aria-label="Collectibles">
            <div class="meter-head">
              <h3 class="section-label">{{ collectiblePlace.collectible?.label }}</h3>
              <span class="meter-count">
                {{ collectibleKnown ? collectiblePlace.collectible?.found : '?' }} /
                {{ collectiblePlace.collectible?.total }}
              </span>
            </div>
            <div
              class="meter-track"
              role="progressbar"
              :aria-label="collectiblePlace.collectible?.label"
              :aria-valuenow="collectibleKnown ? (collectiblePlace.collectible?.found ?? 0) : 0"
              aria-valuemin="0"
              :aria-valuemax="collectiblePlace.collectible?.total ?? 4"
            >
              <span
                class="meter-fill"
                :style="{
                  width: `${((collectibleKnown ? (collectiblePlace.collectible?.found ?? 0) : 0) / (collectiblePlace.collectible?.total ?? 4)) * 100}%`,
                }"
              />
            </div>
            <p class="collectible-hint">{{ collectibleHint }}</p>
          </section>

          <section class="notes-section" aria-label="Terrain counts">
            <h3 class="section-label">Terrain counts</h3>
            <div class="count-list">
              <div v-for="row in biomeRows" :key="row.name" class="count-row">
                <span class="count-name">
                  <span
                    class="biome-swatch"
                    :class="`biome-swatch--${row.name}`"
                    aria-hidden="true"
                  />
                  {{ biomeLabel(row.name) }}
                </span>
                <span class="count-value">{{ row.count.toLocaleString() }}</span>
                <span class="count-share">{{ Math.round(row.share * 100) }}%</span>
              </div>
            </div>
          </section>

          <section class="notes-section" aria-label="Validation">
            <h3 class="section-label">Validation</h3>
            <dl class="validation-list">
              <div>
                <dt>Places on dry ground</dt>
                <dd>{{ dryPlaces }} / {{ terrainAtlas.places.length }}</dd>
              </div>
              <div>
                <dt>Road-linked places</dt>
                <dd>{{ roadLinkedPlaces }} / {{ terrainAtlas.places.length }}</dd>
              </div>
              <div>
                <dt>Water / land cells</dt>
                <dd>
                  {{ terrainAtlas.stats.waterCells.toLocaleString() }} /
                  {{ terrainAtlas.stats.landCells.toLocaleString() }}
                </dd>
              </div>
              <div>
                <dt>River network</dt>
                <dd>
                  {{ terrainAtlas.stats.riverLines }} lines ·
                  {{ terrainAtlas.stats.riverPoints }} pts
                </dd>
              </div>
              <div>
                <dt>Route network</dt>
                <dd>
                  {{ terrainAtlas.network.logicalLinks }} links ·
                  {{ terrainAtlas.network.corridorLinks }} corridor ·
                  {{ terrainAtlas.network.loopLinks }} loops ·
                  {{ terrainAtlas.network.trailLinks }} trails
                </dd>
              </div>
              <div>
                <dt>Road classes</dt>
                <dd>
                  {{ terrainAtlas.network.roadClasses.highway ?? 0 }} highway ·
                  {{ terrainAtlas.network.roadClasses.regional ?? 0 }} regional ·
                  {{ terrainAtlas.network.roadClasses.local ?? 0 }} local ·
                  {{ terrainAtlas.network.roadClasses.trail ?? 0 }} trail
                </dd>
              </div>
              <div>
                <dt>Junctions</dt>
                <dd>
                  {{ terrainAtlas.network.junctions }} junctions ·
                  {{ terrainAtlas.network.segments }} segments ·
                  {{ terrainAtlas.rails.length }} rail
                </dd>
              </div>
              <div>
                <dt>Road length</dt>
                <dd>
                  {{ Math.round(terrainAtlas.network.uniqueRoadLength) }} units ·
                  {{ terrainAtlas.network.shortJunctionEdgeCount }} short links ·
                  {{ terrainAtlas.network.secondaryConnectorCount }} secondary
                </dd>
              </div>
              <div>
                <dt>Eastern corridor</dt>
                <dd>
                  Tidewater → Bazaar
                  {{ Math.round(terrainAtlas.population.tidewaterToBazaar) }} units
                </dd>
              </div>
              <div>
                <dt>Population</dt>
                <dd>
                  {{ terrainAtlas.population.totalPlaces }} places ·
                  {{ terrainAtlas.population.generatedPlaces }} generated
                </dd>
              </div>
              <div>
                <dt>Region quotas</dt>
                <dd>
                  {{
                    terrainAtlas.population.quotasMet
                      ? 'all met'
                      : `${terrainAtlas.population.deficits.length} open`
                  }}
                </dd>
              </div>
              <div>
                <dt>Inhabited connected</dt>
                <dd>
                  {{ terrainAtlas.population.inhabitedConnected }} /
                  {{ terrainAtlas.population.inhabitedTotal }}
                </dd>
              </div>
              <div>
                <dt>Site constraints</dt>
                <dd>
                  {{ terrainAtlas.population.invalidPlacements }} invalid ·
                  {{ terrainAtlas.population.spacingViolations }} spacing
                </dd>
              </div>
              <div>
                <dt>Starting finds</dt>
                <dd>{{ terrainAtlas.population.earlyDiscoveries }} within 15 travel units</dd>
              </div>
              <div>
                <dt>Rival vaults</dt>
                <dd>
                  {{ terrainAtlas.population.rivalCount }} · nearest
                  {{ Math.round(terrainAtlas.population.nearestRivalDistance) }} units
                </dd>
              </div>
            </dl>
          </section>
        </aside>
      </div>
    </section>
  </div>
</template>

<style scoped>
.terrain-preview {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.atlas-sheet {
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--color-theme-primary) 28%, transparent);
  border-radius: 3px;
  background: var(--color-surface);
  box-shadow: 0 22px 60px color-mix(in srgb, var(--color-surface-canvas) 78%, transparent);
}

.atlas-masthead {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  justify-content: space-between;
  gap: 8px 20px;
  padding: 9px 18px 8px;
  background:
    radial-gradient(
      circle at 14% 0%,
      color-mix(in srgb, var(--color-theme-primary) 9%, transparent),
      transparent 58%
    ),
    var(--color-surface-sunken);
  border-bottom: 1px solid color-mix(in srgb, var(--color-theme-primary) 18%, transparent);
}

.masthead-copy {
  min-width: 0;
  max-width: 660px;
}

.masthead-title {
  margin: 0;
  font-family: var(--font-family-mono);
  font-size: 20px;
  font-weight: 800;
  letter-spacing: 0.06em;
  line-height: 1.05;
  text-transform: uppercase;
  color: var(--color-theme-primary);
  text-shadow:
    0 0 4px var(--color-theme-primary),
    0 0 14px var(--color-theme-glow);
}

.masthead-sub {
  margin: 3px 0 0;
  font-size: 10px;
  line-height: 1.45;
  color: color-mix(in srgb, var(--color-theme-primary) 68%, transparent);
}

.sheet-stamp {
  display: grid;
  grid-template-columns: repeat(2, minmax(150px, auto));
  column-gap: 18px;
  row-gap: 3px;
  margin: 0;
  padding: 6px 10px;
  border: 1px solid color-mix(in srgb, var(--color-theme-primary) 35%, transparent);
  border-radius: 2px;
  font-family: var(--font-family-mono);
  font-size: 10px;
  color: color-mix(in srgb, var(--color-theme-primary) 72%, transparent);
}

.sheet-stamp div {
  display: flex;
  gap: 14px;
  justify-content: space-between;
}

.sheet-stamp dt {
  margin: 0;
  text-transform: uppercase;
  letter-spacing: 0.12em;
  opacity: 0.62;
}

.sheet-stamp dd {
  margin: 0;
  color: var(--color-theme-primary);
}

.mobile-tools {
  display: none;
}

.atlas-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 6px 14px;
  padding: 6px 18px;
  border-bottom: 1px solid color-mix(in srgb, var(--color-theme-primary) 16%, transparent);
  background: var(--color-surface);
}

.toolbar-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.toolbar-label,
.section-label,
.legend-title {
  margin: 0;
  font-family: var(--font-family-mono);
  font-size: 10px;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: color-mix(in srgb, var(--color-theme-primary) 56%, transparent);
}

.filter-row {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.filter-chip {
  height: 24px;
  gap: 5px;
  border-radius: 2px;
  padding: 0 8px;
  font-family: var(--font-family-mono);
  font-size: 10px;
  font-weight: 500;
  letter-spacing: 0.03em;
}

.filter-chip.is-active {
  box-shadow: 0 0 10px var(--color-theme-glow);
}

.filter-count {
  padding-left: 5px;
  border-left: 1px solid color-mix(in srgb, currentColor 35%, transparent);
  font-size: 9px;
  opacity: 0.7;
}

.layer-mark {
  font-size: 10px;
  line-height: 1;
}

.atlas-workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 318px;
  align-items: start;
}

.map-column {
  position: relative;
  min-width: 0;
  padding: 12px 14px 10px;
  background: var(--color-surface-sunken);
}

.terrain-frame {
  position: relative;
  overflow: hidden;
  width: 100%;
  aspect-ratio: 16 / 10;
  max-height: calc(100vh - 410px);
  min-height: 240px;
  border: 1px solid color-mix(in srgb, var(--color-theme-primary) 34%, transparent);
  border-radius: 2px;
  background: var(--color-surface-canvas);
  box-shadow:
    inset 0 0 36px color-mix(in srgb, var(--color-surface-canvas) 70%, transparent),
    0 8px 24px color-mix(in srgb, var(--color-surface-canvas) 65%, transparent),
    0 0 18px color-mix(in srgb, var(--color-theme-glow) 45%, transparent);
}

.terrain-frame :deep(canvas.terrain-canvas) {
  position: absolute;
  inset: 0;
  display: block;
  width: 100% !important;
  height: 100% !important;
}

.terrain-overlay {
  position: absolute;
  inset: 0;
  z-index: 2;
  overflow: hidden;
  pointer-events: none;
}

.overlay-anchor {
  position: absolute;
  top: 0;
  left: 0;
  width: 0;
  height: 0;
  visibility: hidden;
  will-change: transform;
}

.scenario-controls {
  position: absolute;
  top: 22px;
  left: 24px;
  z-index: 8;
  max-width: calc(100% - 190px);
  padding: 4px 7px;
  border: 1px solid color-mix(in srgb, var(--color-theme-primary) 24%, transparent);
  border-radius: 2px;
  background: color-mix(in srgb, var(--color-surface-sunken) 84%, transparent);
  pointer-events: auto;
}

.scenario-controls :deep(nav) {
  gap: 4px;
}

.scenario-controls :deep(nav > span) {
  font-size: 9px;
  letter-spacing: 0.12em;
  text-transform: uppercase;
}

.scenario-controls :deep(button) {
  height: 23px;
  border-radius: 2px;
  padding: 0 7px;
  font-size: 10px;
}

.camera-controls {
  position: absolute;
  top: 22px;
  right: 24px;
  z-index: 8;
  display: flex;
  gap: 4px;
  pointer-events: auto;
}

.camera-button {
  background: color-mix(in srgb, var(--color-surface-sunken) 86%, transparent);
}

.zoom-tier {
  display: flex;
  align-items: center;
  padding: 0 5px;
  color: color-mix(in srgb, var(--color-theme-primary) 68%, transparent);
  font-family: var(--font-family-mono);
  font-size: 9px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  white-space: nowrap;
}

.corridor-anchor {
  z-index: 3;
}

.corridor-shield {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 26px;
  height: 16px;
  padding: 0 4px;
  border: 1px solid color-mix(in srgb, var(--color-theme-primary) 42%, transparent);
  border-radius: 2px;
  background: color-mix(in srgb, var(--color-surface-sunken) 88%, transparent);
  color: var(--color-theme-primary);
  font-family: var(--font-family-mono);
  font-size: 9px;
  font-weight: 700;
  letter-spacing: 0.08em;
  line-height: 1;
  transform: translate(-50%, -50%);
  white-space: nowrap;
}

.corridor-shield--highway {
  border-color: color-mix(in srgb, var(--color-caps) 74%, transparent);
  background: color-mix(in srgb, var(--color-surface-sunken) 80%, var(--color-caps));
}

.corridor-shield--regional {
  border-color: color-mix(in srgb, var(--color-theme-primary) 46%, transparent);
  background: color-mix(in srgb, var(--color-surface-sunken) 86%, var(--color-theme-primary));
}

.marker-anchor {
  z-index: 4;
}

.marker-anchor.is-home-anchor {
  z-index: 5;
}

.marker-anchor.is-raised {
  z-index: 6;
}

.region-anchor {
  z-index: 3;
}

.region-label {
  position: absolute;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1px;
  height: auto;
  min-height: 0;
  padding: 2px 5px;
  border: 1px solid transparent;
  border-radius: 2px;
  background: transparent;
  color: var(--color-theme-primary);
  font-family: var(--font-family-mono);
  font-weight: 600;
  pointer-events: auto;
  transform: translate(-50%, -50%);
  text-shadow:
    0 1px 2px var(--color-surface-canvas),
    0 0 6px var(--color-surface-canvas);
  white-space: nowrap;
}

.region-label:hover {
  border-color: color-mix(in srgb, var(--color-theme-primary) 35%, transparent);
  background: color-mix(in srgb, var(--color-surface-sunken) 74%, transparent);
}

.region-label:focus-visible {
  outline: 2px solid var(--color-theme-primary);
  outline-offset: 2px;
}

.region-label.is-focused {
  border-color: color-mix(in srgb, var(--color-theme-primary) 55%, transparent);
  background: color-mix(in srgb, var(--color-surface-sunken) 78%, transparent);
}

.region-label__name {
  font-size: 10px;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  opacity: 0.82;
}

.region-label__sub {
  font-size: 8px;
  letter-spacing: 0.06em;
  opacity: 0.44;
}

.terrain-pin {
  --pin-color: var(--color-theme-primary);
  position: absolute;
  width: 31px;
  height: 31px;
  min-height: 0;
  padding: 0;
  border: 1.7px solid var(--pin-color);
  border-radius: 999px;
  background: var(--color-surface-raised);
  color: var(--pin-color);
  pointer-events: auto;
  transform: translate(-50%, -50%);
  box-shadow:
    0 0 0 3px color-mix(in srgb, var(--pin-color) 16%, transparent),
    0 4px 12px color-mix(in srgb, var(--color-surface-canvas) 78%, transparent);
  transition:
    transform 150ms ease,
    box-shadow 150ms ease;
}

.terrain-pin:hover {
  transform: translate(-50%, -50%) scale(1.08);
}

.terrain-pin:focus-visible {
  outline: 2px solid var(--color-theme-primary);
  outline-offset: 4px;
}

.terrain-pin.is-selected {
  z-index: 6;
  transform: translate(-50%, -50%) scale(1.14);
  box-shadow:
    0 0 0 4px color-mix(in srgb, var(--pin-color) 26%, transparent),
    0 0 16px color-mix(in srgb, var(--pin-color) 48%, transparent);
}

.terrain-pin.is-home {
  z-index: 5;
  width: 38px;
  height: 38px;
  border-width: 2px;
}

.terrain-pin.is-explorer {
  width: 33px;
  height: 33px;
  border-radius: 8px;
  background: var(--color-surface);
}

.terrain-pin.is-waypoint {
  --pin-color: var(--color-caps);
  border-width: 2px;
}

.terrain-pin.is-waypoint .terrain-pin__label {
  top: calc(100% + 8px);
  bottom: auto;
  opacity: 1;
  transform: translateX(-50%) translateY(0);
}

.terrain-pin.is-explorer::before {
  position: absolute;
  inset: -5px;
  border: 1.5px solid var(--pin-color);
  border-radius: 11px;
  content: '';
  opacity: 0;
  animation: explorer-ping 2.6s ease-out infinite;
  pointer-events: none;
}

.terrain-pin.is-raid {
  border-color: var(--color-warning);
}

.terrain-pin--home {
  --pin-color: var(--color-theme-primary);
}

.terrain-pin--civil {
  --pin-color: var(--color-family-civil);
}

.terrain-pin--industry {
  --pin-color: var(--color-family-industry);
}

.terrain-pin--knowledge {
  --pin-color: var(--color-family-knowledge);
}

.terrain-pin--spectacle {
  --pin-color: var(--color-family-spectacle);
}

.terrain-pin--threat {
  --pin-color: var(--color-family-threat);
}

.terrain-pin--exploring {
  --pin-color: var(--color-status-exploring);
}

.terrain-cluster {
  position: absolute;
  top: 0;
  left: 0;
  z-index: 4;
  min-width: 30px;
  height: 30px;
  min-height: 0;
  padding: 0 7px;
  border: 1.5px solid color-mix(in srgb, var(--color-theme-primary) 72%, transparent);
  border-radius: 999px;
  background: color-mix(in srgb, var(--color-surface-raised) 92%, transparent);
  color: var(--color-theme-primary);
  pointer-events: auto;
  box-shadow:
    0 0 0 3px color-mix(in srgb, var(--color-theme-primary) 16%, transparent),
    0 4px 12px color-mix(in srgb, var(--color-surface-canvas) 78%, transparent);
  transition: none;
}

.terrain-cluster:hover {
  background: color-mix(in srgb, var(--color-surface-raised) 100%, var(--color-theme-primary) 10%);
}

.terrain-cluster__count {
  font-family: var(--font-family-mono);
  font-size: 11px;
  font-weight: 700;
  line-height: 1;
}

.terrain-pin__icon {
  width: 16px;
  height: 16px;
}

.terrain-pin.is-home .terrain-pin__icon {
  width: 20px;
  height: 20px;
}

.terrain-pin__alert {
  position: absolute;
  top: -7px;
  right: -7px;
  display: grid;
  place-items: center;
  width: 17px;
  height: 17px;
  border: 1px solid var(--color-warning);
  border-radius: 999px;
  background: var(--color-surface-sunken);
  color: var(--color-warning);
}

.terrain-pin__alert :deep(svg) {
  width: 10px;
  height: 10px;
}

.terrain-pin__cache {
  position: absolute;
  right: -4px;
  bottom: -4px;
  width: 9px;
  height: 9px;
  border: 1px solid var(--color-surface-sunken);
  border-radius: 2px;
  background: var(--color-caps);
  transform: rotate(45deg);
}

.terrain-pin__label {
  position: absolute;
  bottom: calc(100% + 8px);
  left: 50%;
  padding: 2px 6px;
  border: 1px solid color-mix(in srgb, var(--pin-color) 48%, transparent);
  border-radius: 2px;
  background: color-mix(in srgb, var(--color-surface-sunken) 94%, transparent);
  color: var(--color-theme-primary);
  font-family: var(--font-family-mono);
  font-size: 10px;
  letter-spacing: 0.03em;
  line-height: 1.4;
  white-space: nowrap;
  opacity: 0;
  pointer-events: none;
  transform: translateX(-50%) translateY(2px);
  transition:
    opacity 140ms ease,
    transform 140ms ease;
}

.terrain-pin--citadel {
  --pin-color: color-mix(in srgb, var(--color-family-industry), var(--color-gray-50));
}
.terrain-pin--enclave {
  --pin-color: var(--color-gray-300);
}
.terrain-pin--railroad {
  --pin-color: color-mix(in srgb, var(--color-family-spectacle) 35%, var(--color-gray-100));
}
.terrain-pin--goodneighbor {
  --pin-color: var(--color-status-resting);
}
.terrain-pin--atomShrine {
  --pin-color: color-mix(in srgb, var(--color-power) 70%, var(--color-status-working));
}
.terrain-pin--smelterFort {
  --pin-color: var(--color-warning);
}
.terrain-pin--overpassFort {
  --pin-color: color-mix(in srgb, var(--color-info) 60%, var(--color-gray-50));
}
.label-below .terrain-pin.is-territory .terrain-pin__label {
  top: calc(100% + 7px);
  bottom: auto;
}
.terrain-pin.is-territory .terrain-pin__label {
  color: var(--pin-color);
}
.terrain-pin.is-territory .terrain-pin__label,
.terrain-pin:hover .terrain-pin__label,
.terrain-pin:focus-visible .terrain-pin__label,
.terrain-pin.is-selected .terrain-pin__label,
.terrain-pin.is-home .terrain-pin__label {
  opacity: 1;
  transform: translateX(-50%) translateY(0);
}

@keyframes explorer-ping {
  0% {
    opacity: 0.65;
    transform: scale(0.92);
  }
  75%,
  100% {
    opacity: 0;
    transform: scale(1.36);
  }
}

.hover-readout {
  position: absolute;
  bottom: 10px;
  left: 10px;
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  max-width: calc(100% - 260px);
  margin: 0;
  padding: 4px 8px;
  border: 1px solid color-mix(in srgb, var(--color-theme-primary) 28%, transparent);
  border-radius: 2px;
  background: color-mix(in srgb, var(--color-surface-sunken) 88%, transparent);
  font-family: var(--font-family-mono);
  font-size: 10px;
  letter-spacing: 0.04em;
  color: var(--color-theme-primary);
  pointer-events: none;
}

.hover-coord {
  font-weight: 700;
}

.hover-region {
  opacity: 0.65;
}

.scene-hint {
  position: absolute;
  right: 10px;
  bottom: 10px;
  margin: 0;
  font-family: var(--font-family-mono);
  font-size: 9px;
  letter-spacing: 0.04em;
  color: color-mix(in srgb, var(--color-theme-primary) 45%, transparent);
  pointer-events: none;
}

.scene-error {
  position: absolute;
  top: 50%;
  left: 50%;
  width: min(360px, calc(100% - 32px));
  margin: 0;
  padding: 12px;
  border: 1px solid var(--color-warning);
  background: var(--color-surface-sunken);
  color: var(--color-warning);
  font-size: 12px;
  line-height: 1.5;
  text-align: center;
  transform: translate(-50%, -50%);
}

.map-legend {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 8px 18px;
  padding: 10px 2px 0;
  font-size: 10px;
  color: color-mix(in srgb, var(--color-theme-primary) 62%, transparent);
}

.legend-block {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 12px;
}

.legend-title {
  color: color-mix(in srgb, var(--color-theme-primary) 45%, transparent);
}

.legend-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
}

.biome-swatch {
  display: inline-block;
  flex: none;
  width: 10px;
  height: 10px;
  border: 1px solid color-mix(in srgb, var(--color-theme-primary) 25%, transparent);
  border-radius: 1px;
}

.biome-swatch--alpine {
  background: var(--color-gray-200);
}

.biome-swatch--rock {
  background: var(--color-gray-500);
}

.biome-swatch--marsh {
  background: var(--color-terrain-forest);
}

.biome-swatch--shore {
  background: var(--color-family-civil);
}

.biome-swatch--forest {
  background: color-mix(in srgb, var(--color-terrain-forest) 78%, var(--color-surface-sunken));
}

.biome-swatch--grassland {
  background: color-mix(in srgb, var(--color-theme-primary) 45%, var(--color-terrain-hills));
}

.biome-swatch--scrub {
  background: var(--color-terrain-hills);
}

.biome-swatch--badlands {
  background: color-mix(in srgb, var(--color-family-threat) 55%, var(--color-terrain-ruins));
}

.legend-line {
  display: inline-block;
  width: 22px;
  height: 0;
  border-top: 2px solid currentColor;
}

.legend-line--highway {
  height: 3px;
  border-top: 3px solid var(--color-terrain-road-paint);
  background: color-mix(in srgb, var(--color-caps) 55%, transparent);
}

.legend-line--regional {
  color: color-mix(in srgb, var(--color-terrain-road-paint) 82%, var(--color-surface-canvas));
  border-top-width: 2px;
}

.legend-line--local {
  color: color-mix(in srgb, var(--color-caps) 58%, var(--color-terrain-road-paint));
}

.legend-line--trail {
  color: color-mix(in srgb, var(--color-caps) 38%, var(--color-terrain-road-paint));
  border-top-width: 1px;
}

.legend-line--rail {
  color: var(--color-gray-300);
  border-top-style: double;
}

.legend-line--preview {
  color: var(--color-caps);
  border-top-style: dashed;
}

.legend-region {
  display: inline-block;
  width: 18px;
  height: 0;
  border-top: 1px dashed color-mix(in srgb, var(--color-terrain-road-paint) 75%, transparent);
}

.playtest-list {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.playtest-objective {
  margin: 7px 0 0;
  color: color-mix(in srgb, var(--color-theme-primary) 66%, transparent);
  font-size: 10px;
  line-height: 1.45;
}

.atlas-notes {
  min-width: 0;
  border-left: 1px solid color-mix(in srgb, var(--color-theme-primary) 16%, transparent);
  background: color-mix(in srgb, var(--color-surface) 88%, var(--color-surface-canvas));
}

.note-sheet {
  padding: 18px;
  border-bottom: 1px solid color-mix(in srgb, var(--color-theme-primary) 14%, transparent);
}

.note-head {
  display: flex;
  align-items: center;
  gap: 11px;
}

.note-emblem,
.region-emblem {
  display: grid;
  flex: none;
  place-items: center;
  width: 42px;
  height: 42px;
  border: 1.5px solid var(--pin-color, var(--color-theme-primary));
  border-radius: 999px;
  background: var(--color-surface-sunken);
  color: var(--pin-color, var(--color-theme-primary));
}

.note-emblem :deep(svg) {
  width: 20px;
  height: 20px;
}

.region-emblem {
  border-radius: 3px;
}

.note-heading {
  min-width: 0;
}

.note-title {
  margin: 0;
  font-family: var(--font-family-mono);
  font-size: 19px;
  font-weight: 700;
  line-height: 1.15;
  letter-spacing: 0.02em;
  color: var(--color-theme-primary);
}

.note-status {
  margin: 4px 0 0;
  font-size: 10px;
  letter-spacing: 0.07em;
  text-transform: uppercase;
  color: color-mix(in srgb, var(--color-theme-primary) 72%, transparent);
}

.note-copy {
  margin: 13px 0 0;
  font-size: 12px;
  line-height: 1.65;
  color: color-mix(in srgb, var(--color-theme-primary) 78%, transparent);
}

.route-choice {
  display: flex;
  gap: 4px;
  margin: 0 0 10px;
}

.note-facts {
  display: grid;
  gap: 8px;
  margin: 15px 0 0;
  padding-top: 12px;
  border-top: 1px dashed color-mix(in srgb, var(--color-theme-primary) 22%, transparent);
}

.note-facts div {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  min-width: 0;
}

.note-facts dt {
  flex: none;
  font-size: 10px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: color-mix(in srgb, var(--color-theme-primary) 50%, transparent);
}

.note-facts dd.route-summary--active {
  color: var(--color-theme-primary);
  font-weight: 700;
}

.note-facts dd {
  min-width: 0;
  margin: 0;
  font-size: 11px;
  color: var(--color-theme-primary);
  text-align: right;
  overflow-wrap: anywhere;
}

.note-link {
  height: auto;
  min-height: 0;
  max-width: 100%;
  padding: 0;
  gap: 4px;
  border: 0;
  border-radius: 0;
  background: transparent;
  color: var(--color-theme-primary);
  font-family: var(--font-family-mono);
  font-size: 11px;
  font-weight: 400;
  white-space: normal;
}

.note-link:hover {
  background: transparent;
  color: var(--color-theme-primary);
  text-decoration: underline;
  text-underline-offset: 3px;
}

.note-meter {
  margin-top: 13px;
}

.meter-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 10px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: color-mix(in srgb, var(--color-theme-primary) 65%, transparent);
}

.meter-count {
  font-family: var(--font-family-mono);
  color: var(--color-theme-primary);
}

.meter-track {
  height: 6px;
  margin-top: 7px;
  overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--color-theme-primary) 28%, transparent);
  border-radius: 1px;
  background: var(--color-surface-sunken);
}

.meter-fill {
  display: block;
  height: 100%;
  background: var(--color-caps);
  box-shadow: 0 0 8px color-mix(in srgb, var(--color-caps) 45%, transparent);
}

.raid-callout {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 14px;
  padding: 9px 10px;
  border: 1px solid color-mix(in srgb, var(--color-warning) 52%, transparent);
  border-radius: 2px;
  background: color-mix(in srgb, var(--color-warning) 10%, transparent);
  color: var(--color-warning);
  font-size: 11px;
}

.raid-callout :deep(svg) {
  flex: none;
  width: 17px;
  height: 17px;
}

.raid-callout strong {
  display: block;
  font-family: var(--font-family-mono);
  font-size: 11px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.raid-callout span {
  display: block;
  margin-top: 2px;
}

.home-callout {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 13px 0 0;
  font-size: 11px;
  color: color-mix(in srgb, var(--color-theme-primary) 64%, transparent);
}

.home-callout :deep(svg) {
  flex: none;
  width: 14px;
  height: 14px;
  color: var(--color-theme-primary);
}

.region-stats {
  display: grid;
  gap: 7px;
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px dashed color-mix(in srgb, var(--color-theme-primary) 22%, transparent);
}

.stat-row,
.biome-share {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 48px;
  align-items: center;
  gap: 8px;
  font-size: 11px;
  color: var(--color-theme-primary);
}

.biome-share {
  grid-template-columns: 96px minmax(0, 1fr) 32px;
  font-size: 10px;
  color: color-mix(in srgb, var(--color-theme-primary) 72%, transparent);
}

.biome-share__label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
}

.biome-share__track {
  height: 5px;
  overflow: hidden;
  background: var(--color-surface-sunken);
}

.biome-share__fill {
  display: block;
  height: 100%;
  background: color-mix(in srgb, var(--color-theme-primary) 72%, transparent);
}

.biome-share__value {
  text-align: right;
  font-family: var(--font-family-mono);
}

.region-sites {
  margin-top: 14px;
  padding-top: 12px;
  border-top: 1px dashed color-mix(in srgb, var(--color-theme-primary) 22%, transparent);
}

.site-row {
  display: flex;
  width: 100%;
  height: auto;
  min-height: 30px;
  justify-content: flex-start;
  gap: 7px;
  margin-top: 5px;
  padding: 5px 6px;
  border: 1px solid transparent;
  border-radius: 2px;
  background: transparent;
  color: var(--color-theme-primary);
  font-family: var(--font-family-mono);
  font-size: 11px;
  font-weight: 400;
  text-align: left;
}

.site-row:hover {
  border-color: color-mix(in srgb, var(--color-theme-primary) 25%, transparent);
  background: color-mix(in srgb, var(--color-surface-raised) 80%, transparent);
}

.site-row :deep(svg) {
  flex: none;
  width: 14px;
  height: 14px;
  color: var(--color-theme-primary);
}

.site-row-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.site-row-status {
  margin-left: auto;
  flex: none;
  font-size: 9px;
  color: color-mix(in srgb, var(--color-theme-primary) 46%, transparent);
}

.notes-section {
  padding: 14px 18px;
  border-bottom: 1px solid color-mix(in srgb, var(--color-theme-primary) 12%, transparent);
}

.region-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin-top: 8px;
}

.region-row {
  display: grid;
  width: 100%;
  height: auto;
  min-height: 31px;
  grid-template-columns: 12px minmax(0, 1fr) auto;
  align-items: center;
  gap: 9px;
  padding: 5px 7px;
  border: 1px solid transparent;
  border-radius: 2px;
  background: transparent;
  color: var(--color-theme-primary);
  font-family: var(--font-family-mono);
  font-size: 11px;
  font-weight: 400;
  text-align: left;
}

.region-row:hover {
  border-color: color-mix(in srgb, var(--color-theme-primary) 20%, transparent);
  background: color-mix(in srgb, var(--color-surface-raised) 75%, transparent);
}

.region-row.is-active {
  border-color: color-mix(in srgb, var(--color-theme-primary) 50%, transparent);
  background: color-mix(in srgb, var(--color-theme-primary) 10%, transparent);
}

.region-pip {
  width: 11px;
  height: 11px;
  border-radius: 2px;
}

.region-row-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.region-row-sites {
  font-size: 9px;
  letter-spacing: 0.04em;
  color: color-mix(in srgb, var(--color-theme-primary) 50%, transparent);
}

.region-row.is-active .region-row-sites {
  color: var(--color-theme-primary);
}

.region-swatch--juniper {
  border: 1px solid var(--color-terrain-forest);
  background: color-mix(in srgb, var(--color-terrain-forest) 70%, var(--color-surface));
}

.region-swatch--rust {
  border: 1px solid var(--color-family-industry);
  background: color-mix(in srgb, var(--color-family-industry) 65%, var(--color-surface));
}

.region-swatch--saltmarsh {
  border: 1px solid var(--color-info);
  background: color-mix(in srgb, var(--color-info) 55%, var(--color-surface));
}

.region-swatch--ashen {
  border: 1px solid var(--color-caps);
  background: color-mix(in srgb, var(--color-caps) 55%, var(--color-surface));
}

.region-swatch--divide {
  border: 1px solid var(--color-warning);
  background: color-mix(in srgb, var(--color-warning) 55%, var(--color-surface));
}

.region-swatch--stackyards {
  border: 1px solid var(--color-family-threat);
  background: color-mix(in srgb, var(--color-family-threat) 55%, var(--color-surface));
}

.collectible-hint {
  margin: 9px 0 0;
  font-size: 11px;
  line-height: 1.55;
  color: color-mix(in srgb, var(--color-theme-primary) 52%, transparent);
}

.count-list {
  display: grid;
  gap: 4px;
  margin-top: 8px;
}

.count-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 58px 36px;
  gap: 8px;
  align-items: center;
  font-size: 11px;
  color: color-mix(in srgb, var(--color-theme-primary) 78%, transparent);
}

.count-name {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.count-value,
.count-share {
  text-align: right;
  font-family: var(--font-family-mono);
  font-size: 10px;
}

.count-share {
  color: color-mix(in srgb, var(--color-theme-primary) 45%, transparent);
}

.validation-list {
  display: grid;
  gap: 6px;
  margin: 8px 0 0;
}

.validation-list div {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  font-size: 11px;
}

.validation-list dt {
  color: color-mix(in srgb, var(--color-theme-primary) 56%, transparent);
}

.validation-list dd {
  margin: 0;
  font-family: var(--font-family-mono);
  font-size: 10px;
  color: var(--color-theme-primary);
  text-align: right;
}

@media (max-width: 1100px) {
  .atlas-workspace {
    grid-template-columns: minmax(0, 1fr);
  }

  .atlas-notes {
    border-top: 1px solid color-mix(in srgb, var(--color-theme-primary) 14%, transparent);
    border-left: 0;
  }
}

@media (max-width: 720px) {
  .terrain-pin.is-territory:not(.is-selected, :hover, :focus-visible) .terrain-pin__label {
    opacity: 0;
  }
  .terrain-pin.is-territory .terrain-pin__label {
    max-width: 25vw;
    white-space: normal;
    text-align: center;
    text-wrap: balance;
  }

  .atlas-masthead {
    padding: 16px 14px 12px;
  }

  .masthead-title {
    font-size: 21px;
  }

  .sheet-stamp {
    display: none;
  }

  .mobile-tools {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
    padding: 8px 10px;
  }

  .mobile-tools button,
  .filter-chip,
  .scenario-controls :deep(button) {
    min-height: 40px;
    padding: 0 8px;
    font-size: 12px;
  }

  .atlas-sheet:not(.show-Sites, .show-Layers) .atlas-toolbar,
  .atlas-sheet:not(.show-Sites) #atlas-Sites,
  .atlas-sheet:not(.show-Layers) :is(#atlas-Layers, .scenario-controls),
  .atlas-sheet:not(.show-Legend) .map-legend,
  .toolbar-label {
    display: none;
  }

  .atlas-toolbar {
    padding: 0 10px 10px;
  }

  .map-column {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 0 10px 8px;
  }

  .map-legend {
    order: -1;
    padding: 10px 4px;
    font-size: 12px;
    color: var(--color-theme-primary);
  }

  .terrain-frame {
    aspect-ratio: auto;
    height: clamp(320px, 86vw, 440px);
    max-height: none;
  }

  .terrain-pin.is-home:not(.is-selected, :focus-visible) .terrain-pin__label {
    opacity: 0;
  }

  .terrain-pin {
    width: 27px;
    height: 27px;
  }

  .terrain-pin.is-home {
    width: 33px;
    height: 33px;
  }

  .region-anchor {
    display: none;
  }

  .hover-readout {
    max-width: calc(100% - 20px);
  }

  .scene-hint {
    display: none;
  }

  .scenario-controls {
    position: static;
    max-width: none;
    border: none;
    padding: 6px 0 0;
  }

  .scenario-controls :deep(nav > span) {
    width: 100%;
  }

  .scenario-controls :deep(button) {
    flex: 1;
    padding: 0 2px;
    font-size: clamp(10px, 3vw, 12px);
  }

  .zoom-tier {
    display: none;
  }
  .camera-button {
    flex: 1;
    height: 40px;
    padding: 0 4px;
    font-size: 11px;
  }
  .camera-controls {
    position: static;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
  }

  .note-sheet,
  .notes-section {
    padding-right: 14px;
    padding-left: 14px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .terrain-pin,
  .terrain-pin__label {
    transition: none;
  }

  .terrain-pin.is-explorer::before {
    animation: none;
    opacity: 0;
  }
}
</style>
