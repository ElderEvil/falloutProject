<script setup lang="ts">
import { computed, ref, watch, onMounted, onBeforeUnmount } from 'vue'
import { Icon } from '@iconify/vue/offline'
import type { Raid } from '@/modules/envoy/models/envoy'
import { parseUtcMs } from '@/core/utils/time'
import { useMediaQuery } from '@vueuse/core'
import type { VaultQuest } from '@/modules/progression/models/quest'
import { questTracks } from '../utils/questTracks'
import { useNow } from '@/core/composables/useNow'
import {
  Select,
  SelectTrigger,
  SelectGroup,
  SelectContent,
  SelectLabel,
  SelectItem,
} from '@/core/components/ui/select'
import { Button } from '@/core/components/ui/button'
import { formatRemaining } from '@/modules/exploration/composables/useExplorationProgress'
import type {
  DiscoveryRouteRead,
  CombatZoneMarkerRead,
  TollboothRead,
  ExpeditionSiteMarkerRead,
  ExplorerTrack,
  MarkerClickPayload,
  PlaceGroup,
  PlayerVaultMarkerRead,
  WastelandLocationWithDwellers,
  VaultMarkerRead,
} from '../models/map'
import {
  EXPEDITION_SITE_ICON,
  PLACE_MARKER_BODY_SCALE,
  locationMarkerIcon,
  VAULT_ICON,
} from '../models/markerTypeMeta'
import { groupColor } from '../models/groupColors'
import { shapeFor } from '../models/markerShape'
import MapClusterMarker from './MapClusterMarker.vue'
import MapMarker from './MapMarker.vue'
import MapLegend from './MapLegend.vue'
import CollectibleSetsPanel from './CollectibleSetsPanel.vue'
import MarkerListPanel from './MarkerListPanel.vue'
import AtlasTerrain from './AtlasTerrain.vue'
import AtlasRoads from './AtlasRoads.vue'
import FogLayer from './FogLayer.vue'
import { registryToTile, ATLAS_TILES } from '../utils/atlasProjection'
import { isExploredTile } from '../utils/fog'
import { useMarkerSelection } from '../composables/useMarkerSelection'
import { smoothPath } from '../utils/tracePath'
import { useMapZoomPan, MAX_ZOOM } from '../composables/useMapZoomPan'
import { useMapStore } from '../stores/map'
import { isKnownLocation } from '../utils/visibility'
import { isMarkerVisible } from '../utils/declutter'
import { clusterMarkers, type MarkerCluster } from '../utils/clusterMarkers'
import { buildRoutesByExploration } from '../utils/explorerTracks'
import { explorerHeading } from '../utils/explorerHeading'
import { matchesSiteTypeFilter } from '../utils/siteFilter'

interface Props {
  locations: WastelandLocationWithDwellers[]
  vaultMarkers: VaultMarkerRead[]
  raidsEnabled?: boolean
  travelling?: Raid[]
  quests?: VaultQuest[]
  track?: string
  playerVaults?: PlayerVaultMarkerRead[]
  discoveryRoutes?: DiscoveryRouteRead[]
  expeditionSites?: ExpeditionSiteMarkerRead[]
  combatZone?: CombatZoneMarkerRead | null
  /** Found raider tollbooths on roads. */
  tollbooths?: TollboothRead[]
  explorerTracks?: ExplorerTrack[]
  /** A dispatch's planned way to the selected place, in wire units; drawn under the fog. */
  previewRoute?: [number, number][] | null
  groupColors?: boolean
  fogDisabled?: boolean
  siteTypeFilter?: string | null
  activeFilterCount?: number
  matchingLocationIds?: string[] | null
  selectedMarkerId: string | null
}

const props = withDefaults(defineProps<Props>(), {
  travelling: () => [],
  quests: () => [],
  playerVaults: () => [],
  discoveryRoutes: () => [],
  expeditionSites: () => [],
  combatZone: null,
  tollbooths: () => [],
  explorerTracks: () => [],
  previewRoute: null,
  groupColors: true,
  fogDisabled: false,
  siteTypeFilter: null,
  matchingLocationIds: null,
})

const emit = defineEmits<{
  (e: 'marker-click', payload: MarkerClickPayload): void
  (e: 'update:selectedMarkerId', value: string | null): void
  /** Own-vault marker clicked: open its summary panel instead of navigating. */
  (e: 'vault-info', vaultId: string): void
  /** Another player's vault clicked: open its identity record. */
  (e: 'player-vault-info', vault: PlayerVaultMarkerRead): void
  (e: 'quest-click', id: string): void
  /** Dispatched party clicked: open its exploration details. */
  (e: 'party-click', explorationId: string): void
  /** Free-roam explorer clicked: open its dweller popover at screen x/y. */
  (e: 'dweller-click', payload: { track: ExplorerTrack; x: number; y: number }): void
  /** Active filters left no non-home places: the overlay asks to reset them. */
  (e: 'clear-filters'): void
  /** Open ground clicked (not a marker): the point in map (wire) units. */
  (e: 'map-point', point: { coord_x: number; coord_y: number }): void
}>()

// ── Marker visibility filter ─────────────────────────────────────
// The index stays known-only. The SVG shows known markers plus dimmed "?" hint
// pins, but only where the derived fog of war has been explored — fogged tiles
// reveal nothing. The home vault is always revealed.
const matchingIds = computed(() =>
  props.matchingLocationIds === null ? null : new Set(props.matchingLocationIds)
)
const matchesLocationFilter = (loc: WastelandLocationWithDwellers) =>
  matchingIds.value === null ||
  loc.type === 'home_vault' ||
  (isKnownLocation(loc) && matchingIds.value.has(loc.id))
const discovered = computed(() => props.locations.filter(isKnownLocation))
const buildingReveals = computed(() =>
  discovered.value.map(({ coord_x, coord_y }) => ({ x: coord_x, y: coord_y }))
)
const knownLocations = computed(() => discovered.value.filter(matchesLocationFilter))
// Home is never hidden by either filter, so an empty site-filtered list means
// every other place is filtered out. The map keeps showing home; tell the
// player why the rest disappeared and offer one click back.
const siteFilteredKnownLocations = computed(() =>
  knownLocations.value.filter((loc) => matchesSiteTypeFilter(loc, props.siteTypeFilter))
)
const filtersHideOtherPlaces = computed(() => {
  if (props.siteTypeFilter === null && props.matchingLocationIds === null) return false
  return siteFilteredKnownLocations.value.every((loc) => loc.type === 'home_vault')
})

// Fog/mask grid resolution follows the backend snapshot when loaded, so fog
// cells align with rendered terrain cells; defaults preserve current behavior.
const gridTiles = computed(() => mapStore.worldSnapshot?.width ?? ATLAS_TILES)
const homeVault = computed(() => props.locations.find((loc) => loc.type === 'home_vault'))

// The backend serves the fog with the map; until it arrives, the whole grid stays fogged.
const exploredMask = computed(() => {
  const tiles = gridTiles.value
  const mask = mapStore.explored
  return mask.length === tiles * tiles ? mask : new Uint8Array(tiles * tiles)
})

function isExploredCoord(coord: { coord_x: number; coord_y: number }): boolean {
  return isExploredTile(
    exploredMask.value,
    registryToTile(coord.coord_x, gridTiles.value),
    registryToTile(coord.coord_y, gridTiles.value),
    gridTiles.value
  )
}

// P3 site-type filter: place markers only. The home vault is not an archetype
// and always stays; vault signals, own-vault markers, expedition sites and
// explorers render outside this list and are never filtered. Fog/declutter
// downstream stay unchanged.
const visibleLocations = computed(() => {
  const filtered = props.locations.filter(
    (loc) => matchesSiteTypeFilter(loc, props.siteTypeFilter) && matchesLocationFilter(loc)
  )
  return props.fogDisabled || matchingIds.value !== null
    ? filtered
    : filtered.filter(
        (loc) => !(loc.type === 'visited' && loc.dwellers.length < 2) && isExploredCoord(loc)
      )
})

// Player vaults obey the fog: owning a vault is not the same as finding it,
// and another player's vault only appears once its tile is explored.
const visiblePlayerVaults = computed(() => {
  const homeVaultId = homeVault.value?.vault_id
  return props.playerVaults.filter(
    (pv) => pv.vault_id !== homeVaultId && (props.fogDisabled || isExploredCoord(pv))
  )
})

const ownPlayerVaults = computed(() => visiblePlayerVaults.value.filter((pv) => pv.is_mine))

// Other players' vaults are real vaults, not anonymous scenery. The fog still
// decides whether they are found; clicking one reveals its vault number and
// owner in the summary modal.
const foreignPlayerVaults = computed(() => visiblePlayerVaults.value.filter((pv) => !pv.is_mine))

// Seeded NPC vault signals carry an authored field report, so they open the
// details modal. They are still signals, not travel destinations.
const seededVaultSignals = computed(() =>
  props.vaultMarkers.filter((signal) => props.fogDisabled || isExploredCoord(signal))
)

// Expeditions start at the home vault — anchor every trail there.
const homeCoords = computed<[number, number]>(() => {
  const home = homeVault.value
  return home ? [home.coord_x, home.coord_y] : [80, 80]
})

const now = useNow()
const questsOnMap = computed(() =>
  questTracks(props.quests, now.value).map((track) => {
    const { position, point } = track
    const home = homeVault.value
    const party =
      home && position !== null
        ? {
            coord_x: home.coord_x + position * (point.coord_x - home.coord_x),
            coord_y: home.coord_y + position * (point.coord_y - home.coord_y),
          }
        : null
    return { ...track, party }
  })
)
// Draw only between discovered endpoints. Travel must never reveal an attacker's tile.
const raidRoutes = computed(() => {
  const home = homeVault.value
  if (!props.raidsEnabled || !home) return []
  return props.travelling.flatMap((raid) => {
    const vault = foreignPlayerVaults.value.find((v) => v.vault_id === raid.target_vault_id)
    if (!vault || !raid.created_at || raid.status !== 'TRAVELLING') return []
    const from = raid.incoming ? vault : home
    const to = raid.incoming ? home : vault
    const dx = to.coord_x - from.coord_x
    const dy = to.coord_y - from.coord_y
    const start = parseUtcMs(raid.created_at)
    const duration = Math.max(1, parseUtcMs(raid.resolves_at) - start)
    const progress = Math.max(0, Math.min(1, (now.value - start) / duration))
    // Bow the track clear of nearby markers. Reciprocal raids bend to opposite sides.
    const length = Math.hypot(dx, dy)
    const bend = Math.min(14, length * 1.6)
    const x = length * progress
    const y = -2 * bend * progress * (1 - progress)
    const heading = (Math.atan2(2 * bend * (2 * progress - 1), length) * 180) / Math.PI
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI
    return [{ raid, from, angle, length, bend, x, y, heading }]
  })
})

// Amplitude 0 removes the hand-drawn wobble; steps 1 keeps only the real
// waypoints, so each trail renders as clean straight segments between them.
// Only in-progress runs draw a trail; the fog still consumes every route.
const discoveryRouteLines = computed(() =>
  props.discoveryRoutes
    .filter((route) => route.is_active)
    .map((route) =>
      smoothPath([
        homeCoords.value,
        ...route.points.map((point): [number, number] => [point.coord_x, point.coord_y]),
      ])
    )
)

// Planned road routes of runs under way, plus a dispatch preview. They sit under the fog, so a route
// only shows where the vault has explored, even when it follows a found road into the unknown.
// Straight segments, like the roads they follow: smoothing would bend them off the waypoints.
const polyline = (points: [number, number][]) =>
  points.map(([x, y], i) => `${i ? 'L' : 'M'} ${x} ${y}`).join(' ')
const plannedRouteLines = computed(() =>
  props.explorerTracks
    .map((track) => track.plannedRoute ?? [])
    .filter((points) => points.length >= 2)
    .map(polyline)
)
const previewRouteLine = computed(() =>
  props.previewRoute && props.previewRoute.length >= 2 ? polyline(props.previewRoute) : null
)

// ── Explorer tracking ────────────────────────────────────────────────────
// Dispatched runs mark their target location as "exploring"; the status lists
// the whole dispatch party (anchor first) when party data is present, and a
// solo run collapses to the single anchor. Free-roam runs get a small
// last-known-position marker at the end of their discovery trail instead.
const exploringByLocation = computed(() => {
  const byLocation = new Map<string, string>()
  for (const track of props.explorerTracks) {
    if (!track.targetLocationId) continue
    byLocation.set(
      track.targetLocationId,
      track.partyNames.length ? `Exploring — ${track.partyNames.join(', ')}` : 'Dispatching'
    )
  }
  return byLocation
})

const movingTracks = computed(() => props.explorerTracks.filter((track) => track.lastKnown))

// Compact markers stay the same size on screen. Touching tracks share a chooser,
// including at maximum zoom: equal departure coordinates cannot be zoomed apart.
const explorerScale = computed(() => 0.65 / zoom.value)
const explorerGroups = computed(() =>
  clusterMarkers(
    movingTracks.value.map((track) => ({
      id: track.explorationId,
      x: track.lastKnown!.coord_x,
      y: track.lastKnown!.coord_y,
    })),
    { distance: 8, zoom: zoom.value }
  ).filter((group) => group.members.length > 1)
)
const groupedExplorerIds = computed(
  () => new Set(explorerGroups.value.flatMap((group) => group.members.map((member) => member.id)))
)
const individualTracks = computed(() =>
  movingTracks.value.filter((track) => !groupedExplorerIds.value.has(track.explorationId))
)
const freeRoamTracks = computed(() =>
  individualTracks.value.filter((track) => !track.targetLocationId)
)
const chosenExplorerIds = ref<string[]>([])
const chosenExplorers = computed(() =>
  movingTracks.value.filter((track) => chosenExplorerIds.value.includes(track.explorationId))
)
function explorerStatus(track: ExplorerTrack) {
  return track.status === 'returning' ? 'Heading home' : 'Exploring'
}
function explorerName(track: ExplorerTrack): string {
  return track.targetLocationId
    ? track.partyNames.join(', ') || 'Exploration party'
    : track.dwellerName || 'Explorer'
}
function chooseExplorerGroup(group: MarkerCluster) {
  if (!hasDragMoved.value) chosenExplorerIds.value = group.members.map((member) => member.id)
}
function selectExplorer(track: ExplorerTrack, event: Event) {
  chosenExplorerIds.value = []
  onExplorerClick(track, event)
}

// Heading chevrons for the free-roam markers: trail vector when the run has a
// usable outbound trail, otherwise the bearing back home. Tracks with neither
// keep the bare thumbnail/marker (no chevron).
const freeRoamChevrons = computed(() => {
  const routesByExploration = buildRoutesByExploration(props.discoveryRoutes)
  const home = { coord_x: homeCoords.value[0], coord_y: homeCoords.value[1] }
  return freeRoamTracks.value.flatMap((track) => {
    const heading = explorerHeading(track, routesByExploration.get(track.explorationId), home)
    return heading === null ? [] : [{ track, heading }]
  })
})

// ── Expedition site state ────────────────────────────────────────────────
function siteStatus(site: ExpeditionSiteMarkerRead): string {
  const level = `LVL ${site.min_dweller_level}`
  const rooms = `${site.room_total} ROOMS`
  if (site.block_reason === 'open') return `IN PROGRESS · ${level} · ${rooms}`
  if (site.cleared) {
    const cooldown =
      site.cooldown_remaining_seconds > 0
        ? `COOLDOWN ${formatRemaining(site.cooldown_remaining_seconds)} · `
        : ''
    return `CLEARED · ${cooldown}${level} · ${rooms}`
  }
  return `READY · ${level} · ${rooms}`
}

// ── Zoom & Pan ────────────────────────────────────────────────────────
const {
  zoom,
  isZoomed,
  isPanned,
  isDragging,
  viewBox,
  canPan,
  zoomIn,
  zoomOut,
  resetZoom,
  focusOnMarker,
  syncViewport,
  onWheel,
  onDragStart,
  onDragMove,
  onDragEnd,
  isPinching,
  onTouchStart,
  onTouchMove,
  onTouchEnd,
} = useMapZoomPan()

const mapStore = useMapStore()
const isWideLayout = useMediaQuery('(min-width: 1280px)')
const svgRef = ref<SVGSVGElement | null>(null)
const containerRef = ref<HTMLDivElement | null>(null)

function onOwnVaultClick(vault: PlayerVaultMarkerRead): void {
  if (hasDragMoved.value) return
  emit('vault-info', vault.vault_id)
}

function onForeignPlayerVaultClick(vault: PlayerVaultMarkerRead, locate = false): void {
  if (locate) focusOnMarker(vault.coord_x, vault.coord_y)
  else if (hasDragMoved.value) return
  selectedMarkerId.value = `pv-${vault.vault_id}`
  emit('player-vault-info', vault)
}

// Catalog risk/base difficulty ride the same place-group rows as the icons;
// MapMarker turns them into the danger ring/glow ramp.
function locationGroup(loc: WastelandLocationWithDwellers): PlaceGroup | undefined {
  return loc.group_key ? mapStore.placeGroupByKey.get(loc.group_key) : undefined
}

// The map fills a full-bleed rectangular pane, so the composable needs the
// rendered aspect ratio to know which axis its cover fit crops.
let resizeObserver: ResizeObserver | null = null

function syncViewportAspect(): void {
  const rect = svgRef.value?.getBoundingClientRect()
  if (rect) syncViewport(rect)
}

function focusHomeVault(): void {
  syncViewportAspect()
  const home = homeVault.value
  if (home) focusOnMarker(home.coord_x, home.coord_y)
}

// Focus on entry or a different vault, preserving camera movement during polling.
watch(() => homeVault.value?.vault_id, focusHomeVault, { flush: 'post' })

onMounted(() => {
  focusHomeVault()
  if (typeof ResizeObserver === 'undefined') return
  resizeObserver = new ResizeObserver(syncViewportAspect)
  if (containerRef.value) resizeObserver.observe(containerRef.value)
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
})

// Compensate for SVG zoom so markers grow with its square root.
const markerScale = computed(() => 1 / Math.sqrt(zoom.value))

// ── Declutter ─────────────────────────────────────────────────────────
// Primary markers (home vault, selection, discoveries, active explorers and
// expedition sites) always render — dense discoveries collapse into cluster
// badges instead of being hidden. Secondary locations and anonymous vault
// hints stay hidden at overview zoom and reappear as the player zooms in.
const renderedLocations = computed(() =>
  visibleLocations.value.filter(
    (loc) =>
      matchingIds.value !== null ||
      isMarkerVisible(
        {
          type: loc.type,
          selected: props.selectedMarkerId === `loc-${loc.id}`,
          exploring: exploringByLocation.value.has(loc.id),
        },
        zoom.value
      )
  )
)

const renderedForeignPlayerVaults = computed(() =>
  foreignPlayerVaults.value.filter(() => isMarkerVisible({ type: 'vault' }, zoom.value))
)

const renderedVaultSignals = computed(() =>
  seededVaultSignals.value.filter(() => isMarkerVisible({ type: 'vault' }, zoom.value))
)

const selectedMarkerId = computed<string | null>({
  get: () => props.selectedMarkerId,
  set: (value) => emit('update:selectedMarkerId', value),
})

const { hasDragMoved, onLocationClick, onVaultClick, onSiteClick, onPanelMarkerSelect } =
  useMarkerSelection(selectedMarkerId, focusOnMarker, emit)

function openCollectibleSite(location: WastelandLocationWithDwellers) {
  if (!siteFilteredKnownLocations.value.includes(location)) emit('clear-filters')
  onPanelMarkerSelect({ kind: 'location', data: location })
}

// Build the jump list from map-visible data before zoom decluttering and clustering.
const jumpGroups = computed(() =>
  [
    {
      label: 'Quests',
      items: questsOnMap.value.map(({ quest, point, party, status }) => ({
        id: `quest-${quest.id}`,
        name: `${quest.title} · ${status}`,
        point: party ?? point,
      })),
    },
    {
      label: 'In the field',
      items: movingTracks.value.map((track) => ({
        id: `explorer-${track.explorationId}`,
        name: `${explorerName(track)} · ${explorerStatus(track)}`,
        point: track.lastKnown!,
      })),
    },
    {
      label: 'Discovered vaults',
      items: (props.raidsEnabled ? foreignPlayerVaults.value : []).map((vault) => ({
        id: `pv-${vault.vault_id}`,
        name: `Vault ${vault.number} · ${vault.owner_username}`,
        point: vault,
      })),
    },
    {
      label: matchingIds.value ? 'Matching places' : 'Uncleared places',
      items: visibleLocations.value
        .filter(
          (loc) =>
            loc.type !== 'home_vault' &&
            isKnownLocation(loc) &&
            (matchingIds.value || (loc.clear_state?.clearable && !loc.clear_state.cleared))
        )
        .map((loc) => ({ id: `loc-${loc.id}`, name: loc.name, point: loc })),
    },
    {
      label: 'Uncleared expeditions',
      items: props.expeditionSites
        .filter((site) => !site.cleared)
        .map((site) => ({ id: `site-${site.id}`, name: site.name, point: site })),
    },
  ].filter((group) => group.items.length)
)

function jumpTarget(id: string) {
  return jumpGroups.value.flatMap((group) => group.items).find((item) => item.id === id)
}

function jumpTo(id: string) {
  const target = jumpTarget(id)
  if (!target) return
  focusOnMarker(target.point.coord_x, target.point.coord_y)
  selectedMarkerId.value = id
  const track = movingTracks.value.find((t) => `explorer-${t.explorationId}` === id)
  chosenExplorerIds.value =
    track && groupedExplorerIds.value.has(track.explorationId) ? [track.explorationId] : []
}

// Wait for asynchronous tracks, then leave the camera under player control.
const requestedParty = computed(() => {
  if (!props.track || !homeVault.value) return undefined
  return jumpTarget(props.track)?.id
})
const unlocated = computed(() =>
  props.explorerTracks.find(
    (track) => props.track === `explorer-${track.explorationId}` && !track.lastKnown
  )
)
const destination = computed(() =>
  unlocated.value?.targetLocationId
    ? discovered.value.find((place) => place.id === unlocated.value?.targetLocationId)
    : undefined
)
function locateParty() {
  if (requestedParty.value) jumpTo(requestedParty.value)
}
onMounted(locateParty)
watch(requestedParty, locateParty, { flush: 'post' })

function onCombatZoneClick() {
  if (hasDragMoved.value || !props.combatZone) return
  selectedMarkerId.value = 'combat-zone'
  emit('marker-click', { kind: 'combat_zone', data: props.combatZone })
}

// The home vault renders as a location marker rather than a player-vault
// marker, so route its click to the own-vault summary too; every other
// location keeps the generic details flow.
function onLocationMarkerClick(loc: WastelandLocationWithDwellers) {
  if (hasDragMoved.value) return
  if (loc.type === 'home_vault') {
    emit('vault-info', loc.vault_id)
    return
  }
  onLocationClick(loc)
}

// Explorer popover anchor: pointer activation carries screen coordinates.
// Keyboard activation (Enter/Space) has none, so fall back to the focused
// marker's on-screen box.
function onExplorerClick(track: ExplorerTrack, event: Event) {
  if (hasDragMoved.value) return
  if (track.targetLocationId) {
    emit('party-click', track.explorationId)
    return
  }
  let x = 0
  let y = 0
  if (event instanceof MouseEvent) {
    x = event.clientX
    y = event.clientY
  } else {
    const rect = (event.target as Element | null)?.getBoundingClientRect()
    if (rect) {
      x = rect.left + rect.width / 2
      y = rect.top + rect.height / 2
    }
  }
  emit('dweller-click', { track, x, y })
}

// ── Discovery clustering ──────────────────────────────────────────────
// Discoveries render at every zoom, so on a dense atlas their count is what
// swamps the map. Grid cells shrink as the map zooms in, so a badge expands
// into individual, fully interactive markers on its own; a badge click zooms
// one step further, centered on the cluster. Selection and active explorers
// stay pinned individually so their rings and labels never disappear.
const locationByMarkerId = computed(
  () => new Map(renderedLocations.value.map((loc) => [`loc-${loc.id}`, loc]))
)

const clusterableDiscoveries = computed(() =>
  renderedLocations.value
    .filter(
      (loc) =>
        loc.type === 'discovery' &&
        loc.is_unlocked !== false &&
        selectedMarkerId.value !== `loc-${loc.id}` &&
        !exploringByLocation.value.has(loc.id)
    )
    .map((loc) => ({ id: `loc-${loc.id}`, x: loc.coord_x, y: loc.coord_y }))
)

const discoveryClusters = computed<MarkerCluster[]>(() =>
  // At max zoom a badge could not be split any further, so every discovery
  // renders individually instead of persisting as an unopenable cluster.
  zoom.value >= MAX_ZOOM ? [] : clusterMarkers(clusterableDiscoveries.value, { zoom: zoom.value })
)

const clusterBadges = computed(() =>
  discoveryClusters.value.filter((cluster) => cluster.members.length > 1)
)

const clusteredIds = computed(
  () =>
    new Set(clusterBadges.value.flatMap((cluster) => cluster.members.map((member) => member.id)))
)

const renderedLocationsIndividual = computed(() =>
  renderedLocations.value.filter((loc) => !clusteredIds.value.has(`loc-${loc.id}`))
)

function clusterHasUnseen(cluster: MarkerCluster): boolean {
  return cluster.members.some((member) => {
    const loc = locationByMarkerId.value.get(member.id)
    return loc ? mapStore.isUnseenDiscovery(loc) : false
  })
}

function onClusterClick(cluster: MarkerCluster) {
  if (hasDragMoved.value) return
  focusOnMarker(cluster.x, cluster.y, Math.min(MAX_ZOOM, zoom.value + 1))
}

function getSvgRect(): DOMRect {
  return svgRef.value?.getBoundingClientRect() ?? new DOMRect(0, 0, 0, 0)
}

function handleWheel(event: WheelEvent) {
  onWheel(event, getSvgRect())
}

function handleMouseDown(event: MouseEvent) {
  if (!canPan.value) return
  hasDragMoved.value = false
  onDragStart(event, getSvgRect())
}

function handleMouseMove(event: MouseEvent) {
  if (isDragging.value) {
    onDragMove(event, getSvgRect())
    hasDragMoved.value = true
  }
}

function handleMouseUp() {
  onDragEnd()
}

function handleTouchStart(event: TouchEvent) {
  hasDragMoved.value = false
  onTouchStart(event, getSvgRect())
}

function handleTouchMove(event: TouchEvent) {
  if (isDragging.value || isPinching.value) {
    onTouchMove(event, getSvgRect())
    hasDragMoved.value = true
  }
}

function handleTouchEnd(event: TouchEvent) {
  onTouchEnd(event)
}

// Terrain and fog are the only ground layers that take clicks; markers handle their own.
function onGroundClick(event: MouseEvent) {
  const ground = (event.target as Element | null)?.closest('.atlas-terrain, .atlas-fog')
  if (hasDragMoved.value || !ground) return
  const ctm = svgRef.value?.getScreenCTM()
  if (!ctm) return
  // Invert the affine screen matrix by hand: x = a*u + c*v + e, y = b*u + d*v + f.
  const { a, b, c, d, e, f } = ctm
  const det = a * d - b * c
  const x = event.clientX - e
  const y = event.clientY - f
  emit('map-point', { coord_x: (d * x - c * y) / det, coord_y: (a * y - b * x) / det })
}
</script>

<template>
  <div class="world-map-layout">
    <div
      v-if="$slots.filters || jumpGroups.length || unlocated"
      class="map-controls-row"
      role="group"
      aria-label="Map filters"
    >
      <Select
        v-if="jumpGroups.length"
        v-slot="{ open }"
        model-value=""
        @update:model-value="jumpTo(String($event))"
      >
        <SelectTrigger aria-label="Jump to map marker" size="sm">
          <Icon icon="mdi:map-marker" /> Jump to
        </SelectTrigger>
        <SelectContent position="popper" align="start" class="max-w-[min(22rem,90vw)]">
          <SelectGroup v-for="group in open ? jumpGroups : []" :key="group.label">
            <SelectLabel>{{ group.label }} · {{ group.items.length }}</SelectLabel>
            <SelectItem
              v-for="item in group.items"
              :key="item.id"
              :value="item.id"
              class="break-words"
            >
              {{ item.name }}
            </SelectItem>
          </SelectGroup>
        </SelectContent>
      </Select>
      <slot name="filters" />
      <span v-if="unlocated" class="text-sm text-warning" role="status">
        No position reported yet.
        <Button
          v-if="destination"
          size="sm"
          variant="outline"
          @click="onPanelMarkerSelect({ kind: 'location', data: destination })"
        >
          View destination
        </Button>
      </span>
      <template v-for="{ quest, status, arrived } in questsOnMap" :key="quest.id">
        <Button
          v-if="quest.started_at"
          size="sm"
          variant="outline"
          class="h-auto max-w-full whitespace-normal text-left"
          :aria-label="`${quest.title} · ${status}`"
          :class="arrived ? 'text-warning' : ''"
          @click="emit('quest-click', quest.id)"
        >
          <Icon icon="mdi:flag" />{{ quest.title.replace('Wonders of ', '') }} · {{ status }}
        </Button>
      </template>
    </div>
    <div
      ref="containerRef"
      class="world-map-container crt-screen touch-none"
      :class="{ 'is-zoomed': isZoomed, 'is-pannable': canPan, 'is-dragging': isDragging }"
      @mousemove="handleMouseMove"
      @mouseup="handleMouseUp"
      @mouseleave="handleMouseUp"
      @wheel.prevent="handleWheel"
      @touchstart="handleTouchStart"
      @touchmove="handleTouchMove"
      @touchend="handleTouchEnd"
      @touchcancel="handleTouchEnd"
    >
      <svg
        ref="svgRef"
        :viewBox="viewBox"
        xmlns="http://www.w3.org/2000/svg"
        class="world-map-svg"
        preserveAspectRatio="xMidYMid slice"
        focusable="false"
        @mousedown="handleMouseDown"
        @click="onGroundClick"
      >
        <!-- Shared backend cartography beneath fog and private discovery trails. -->
        <AtlasTerrain :known="buildingReveals" />
        <AtlasRoads
          :snapshot="mapStore.worldSnapshot"
          :explored="exploredMask"
          :fog-disabled="fogDisabled"
          :zoom="zoom"
        />

        <g class="planned-routes pointer-events-none" fill="none" aria-hidden="true">
          <path
            v-for="(line, i) in plannedRouteLines"
            :key="`planned-${i}`"
            :d="line"
            class="planned-route"
          />
          <path v-if="previewRouteLine" :d="previewRouteLine" class="planned-route preview-route" />
        </g>

        <!-- Fog of war: derived explored mask over the terrain -->
        <FogLayer v-if="!fogDisabled" :explored="exploredMask" :tiles="gridTiles" />

        <!-- Discovery routes: dark casing under the accent line so trails read
             as roads (still above terrain/fog and below markers) -->
        <g
          v-for="(route, i) in discoveryRouteLines"
          :key="`route-${i}`"
          class="discovery-route"
          fill="none"
        >
          <path :d="route" class="discovery-route-casing" />
          <path :d="route" class="discovery-route-line" />
        </g>

        <g
          v-for="{ raid, from, angle, length, bend, x, y, heading } in raidRoutes"
          :key="raid.raid_id"
          class="raid-route pointer-events-none"
          aria-hidden="true"
          :transform="`translate(${from.coord_x} ${from.coord_y}) rotate(${angle})`"
          :class="raid.incoming ? 'text-warning' : 'text-theme-primary'"
        >
          <path
            :d="`M0 0 Q${length / 2} ${-bend} ${length} 0`"
            fill="none"
            stroke="currentColor"
            stroke-width="0.45"
            stroke-dasharray="1.6 1"
          />
          <g :transform="`translate(${x} ${y}) rotate(${heading}) scale(${markerScale})`">
            <circle r="1.9" fill="currentColor" class="motion-safe:animate-ping" />
            <path
              d="M 2.3 0 L -1.6 -1.6 L -1 0 L -1.6 1.6 Z"
              fill="currentColor"
              class="stroke-surface"
              stroke-width=".35"
            />
          </g>
        </g>

        <!-- Location markers (stored coordinates; discoveries inside a
             cluster are rendered as the badge below instead) -->
        <MapMarker
          :scale="markerScale"
          :body-scale="loc.type === 'home_vault' ? 1 : PLACE_MARKER_BODY_SCALE"
          v-for="loc in renderedLocationsIndividual"
          :key="`loc-${loc.id}`"
          :x="loc.coord_x"
          :y="loc.coord_y"
          :name="loc.name"
          :type="loc.type"
          :shape="shapeFor(loc)"
          :icon="locationMarkerIcon(loc.type, loc.group_key, mapStore.groupIconByKey, loc.name)"
          printed
          :archetype="locationGroup(loc)?.label"
          :is_unlocked="loc.is_unlocked"
          :unseen="mapStore.isUnseenDiscovery(loc)"
          :selected="selectedMarkerId === `loc-${loc.id}`"
          :color="groupColors ? groupColor(loc.group_key) : null"
          :cleared="loc.clear_state?.cleared ?? false"
          :salvage="loc.action === 'salvage'"
          :cooldown="
            Boolean(loc.clear_state?.cleared && loc.clear_state.time_remaining_seconds > 0)
          "
          :exploring="exploringByLocation.has(loc.id)"
          :status="exploringByLocation.get(loc.id)"
          :risk="locationGroup(loc)?.risk"
          :base-difficulty="locationGroup(loc)?.base_difficulty"
          @click="onLocationMarkerClick(loc)"
        />

        <!-- Discovery clusters: one ×N badge per dense cell, clickable to zoom
             in until the cluster splits back into individual markers -->
        <MapClusterMarker
          :scale="markerScale"
          v-for="cluster in clusterBadges"
          :key="cluster.id"
          :x="cluster.x"
          :y="cluster.y"
          :count="cluster.members.length"
          :unseen="clusterHasUnseen(cluster)"
          @click="onClusterClick(cluster)"
        />

        <!-- Your vaults (identity shown). The Home shape belongs to the vault you
             are standing in, not to every vault you happen to own: a home marker for
             each alt vault buries the one that matters. -->
        <MapMarker
          :scale="markerScale"
          v-for="pv in ownPlayerVaults"
          :key="`pv-${pv.vault_id}`"
          :x="pv.coord_x"
          :y="pv.coord_y"
          :name="`Vault ${pv.number}`"
          type="home_vault"
          label="Your Vault"
          :status="`View details`"
          @click="onOwnVaultClick(pv)"
        />

        <!-- Seeded vault signals: authored records you can read, still not
             travel destinations. -->
        <MapMarker
          :scale="markerScale"
          :body-scale="PLACE_MARKER_BODY_SCALE"
          v-for="signal in renderedVaultSignals"
          :key="`vm-${signal.name}`"
          :x="signal.coord_x"
          :y="signal.coord_y"
          :name="signal.name"
          type="vault"
          :icon="VAULT_ICON"
          printed
          label="Vault signal"
          :interactive="true"
          :selected="selectedMarkerId === `vault-${signal.name}`"
          @click="onVaultClick(signal)"
        />

        <!-- Other players' real vaults: found through fog, identity and owner
             revealed in the summary panel rather than on the map label. -->
        <MapMarker
          :scale="markerScale"
          :body-scale="PLACE_MARKER_BODY_SCALE"
          v-for="vault in renderedForeignPlayerVaults"
          :key="`pv-${vault.vault_id}`"
          :x="vault.coord_x"
          :y="vault.coord_y"
          :name="`Vault ${vault.number}`"
          type="vault"
          :icon="VAULT_ICON"
          printed
          :raidable="Boolean(raidsEnabled && vault.raidable)"
          :status="raidsEnabled ? (vault.raid_blocked_reason ?? undefined) : undefined"
          label="Vault signal"
          :interactive="true"
          :selected="selectedMarkerId === `pv-${vault.vault_id}`"
          @click="onForeignPlayerVaultClick(vault)"
        />

        <MapMarker
          v-if="combatZone"
          :scale="markerScale"
          :x="combatZone.coord_x"
          :y="combatZone.coord_y"
          :name="combatZone.name"
          type="combat_zone"
          icon="mdi:sword-cross"
          label="Combat Zone"
          :status="combatZone.enabled ? 'Regulation bouts' : 'Signal dark'"
          :pulse="combatZone.enabled"
          :selected="selectedMarkerId === 'combat-zone'"
          @click="onCombatZoneClick"
        />

        <!-- Raider tollbooths on found roads: a routed explorer meets them on its way. Hover, focus or a
             click shows the toll; there is nothing to open. -->
        <MapMarker
          v-for="booth in tollbooths"
          :key="booth.id"
          :scale="markerScale"
          :body-scale="PLACE_MARKER_BODY_SCALE"
          :x="booth.coord_x"
          :y="booth.coord_y"
          :name="`Tollbooth: ${booth.toll} caps`"
          type="tollbooth"
          icon="mdi:boom-gate"
          printed
          :color="groupColors ? 'var(--color-family-threat)' : null"
          label="Raider tollbooth"
          :status="`${booth.toll} caps to pass`"
          :selected="selectedMarkerId === booth.id"
          @click="selectedMarkerId = booth.id"
        />

        <!-- Expedition site markers (fixed coordinates, already viewBox-scaled) -->
        <MapMarker
          :scale="markerScale"
          v-for="site in expeditionSites"
          :key="`site-${site.id}`"
          :x="site.coord_x"
          :y="site.coord_y"
          :name="site.name"
          type="expedition_site"
          :icon="EXPEDITION_SITE_ICON"
          :cleared="site.cleared"
          :cooldown="site.cleared && site.cooldown_remaining_seconds > 0"
          :status="siteStatus(site)"
          :selected="selectedMarkerId === `site-${site.id}`"
          @click="onSiteClick(site)"
        />

        <g
          v-for="{ quest, point, party, position, arrived, status } in questsOnMap"
          :key="quest.id"
        >
          <g
            v-if="party && homeVault && position !== null"
            class="pointer-events-none text-warning"
            aria-hidden="true"
          >
            <line
              :x1="homeVault.coord_x"
              :y1="homeVault.coord_y"
              :x2="point.coord_x"
              :y2="point.coord_y"
              stroke="currentColor"
              stroke-width="2"
              stroke-dasharray="5 5"
              vector-effect="non-scaling-stroke"
            />
            <MapMarker
              v-if="position > 0 && position < 1"
              :x="party.coord_x"
              :y="party.coord_y"
              :name="`Party · ${quest.title}`"
              :selected="selectedMarkerId === `quest-${quest.id}`"
              type="explorer"
              icon="mdi:account-group"
              :scale="explorerScale"
              :interactive="false"
              color="var(--color-warning)"
            />
          </g>
          <MapMarker
            :x="point.coord_x"
            :y="point.coord_y"
            :scale="markerScale"
            :name="quest.title"
            type="origin"
            label="Quest"
            :status="status"
            :pulse="arrived"
            color="var(--color-warning)"
            :selected="position === null && selectedMarkerId === `quest-${quest.id}`"
            @click="!hasDragMoved && emit('quest-click', quest.id)"
          />
        </g>

        <!-- Moving parties open exploration details; solo explorers retain their popover. -->
        <MapMarker
          :scale="explorerScale"
          v-for="track in individualTracks"
          :key="`explorer-${track.explorationId}`"
          :x="track.lastKnown!.coord_x"
          :y="track.lastKnown!.coord_y"
          :name="explorerName(track)"
          :selected="selectedMarkerId === `explorer-${track.explorationId}`"
          type="explorer"
          :icon="track.targetLocationId ? 'mdi:account-group' : 'mdi:account'"
          :art-src="track.targetLocationId ? null : (track.dwellerThumbnailUrl ?? null)"
          :label="track.targetLocationId ? 'Exploration party' : 'Explorer'"
          :status="
            track.targetLocationId
              ? track.status === 'returning'
                ? 'Heading home'
                : 'On expedition'
              : track.dwellerName
                ? `Last known — ${track.dwellerName}`
                : 'Last known position'
          "
          :interactive="true"
          @click="onExplorerClick(track, $event)"
        />

        <MapClusterMarker
          v-for="group in explorerGroups"
          :key="`explorers-${group.id}`"
          :x="group.x"
          :y="group.y"
          :scale="explorerScale"
          :count="group.members.length"
          :label="`Choose from ${group.members.length} nearby explorers or parties`"
          @click="chooseExplorerGroup(group)"
        />

        <!-- Travel-direction chevrons for free-roam explorers: a small accent
             wedge rotated around the marker center. aria-hidden + non-interactive. -->
        <g
          v-for="entry in freeRoamChevrons"
          :key="`explorer-heading-${entry.track.explorationId}`"
          class="explorer-heading"
          :transform="`translate(${entry.track.lastKnown!.coord_x}, ${entry.track.lastKnown!.coord_y}) rotate(${entry.heading}) scale(${explorerScale})`"
          aria-hidden="true"
        >
          <path class="explorer-heading-chevron" d="M -1.9 -4.7 L 0 -6.7 L 1.9 -4.7" />
        </g>
      </svg>

      <div
        v-if="$slots.tools"
        class="absolute right-2 top-2 z-20"
        @mousedown.stop
        @touchstart.stop
        @click.stop
      >
        <slot name="tools" />
      </div>

      <!-- Zoom controls overlay -->
      <div class="zoom-controls" role="group" aria-label="Map zoom controls">
        <Button variant="ghost" size="xs" aria-label="Zoom in" class="zoom-btn" @click="zoomIn()">
          <Icon icon="mdi:plus" class="zoom-icon" />
        </Button>
        <Button variant="ghost" size="xs" aria-label="Zoom out" class="zoom-btn" @click="zoomOut()">
          <Icon icon="mdi:minus" class="zoom-icon" />
        </Button>
        <Button
          variant="ghost"
          size="xs"
          :disabled="!isZoomed && !isPanned"
          aria-label="Reset zoom"
          class="zoom-btn"
          @click="resetZoom()"
        >
          <Icon icon="mdi:arrow-expand-all" class="zoom-icon" />
        </Button>
        <Button
          v-if="homeVault"
          variant="ghost"
          size="xs"
          aria-label="Center on home vault"
          class="zoom-btn"
          @click="focusHomeVault"
        >
          <Icon :icon="VAULT_ICON" class="zoom-icon" />
        </Button>
        <span v-if="isZoomed" class="zoom-level">{{ Math.round(zoom * 100) }}%</span>
      </div>

      <div v-if="filtersHideOtherPlaces" class="map-filter-empty" role="status">
        <Icon icon="mdi:filter-off-outline" class="size-4 shrink-0" :ariaHidden="true" />
        <span>No other places match these filters.</span>
        <Button size="xs" variant="outline" @click="emit('clear-filters')">Clear filters</Button>
      </div>

      <section
        v-if="chosenExplorers.length"
        class="absolute bottom-2 right-2 z-20 w-[calc(100%-1rem)] max-w-72 rounded border border-theme-primary bg-surface p-2 text-sm shadow-lg"
        aria-label="Nearby explorers and parties"
        @keydown.esc="chosenExplorerIds = []"
      >
        <div class="mb-1 flex items-center justify-between gap-2">
          <span class="font-semibold text-theme-primary"
            >Nearby explorers · {{ chosenExplorers.length }}</span
          >
          <Button
            variant="ghost"
            size="xs"
            aria-label="Close explorer list"
            @click="chosenExplorerIds = []"
            >×</Button
          >
        </div>
        <div class="max-h-48 overflow-y-auto">
          <Button
            v-for="track in chosenExplorers"
            :key="track.explorationId"
            variant="ghost"
            class="h-auto w-full justify-start gap-2 whitespace-normal py-2 text-left"
            @click="selectExplorer(track, $event)"
          >
            <Icon
              :icon="track.targetLocationId ? 'mdi:account-group' : 'mdi:account'"
              class="size-4 shrink-0"
            />
            <span class="min-w-0 break-words"
              >{{ explorerName(track)
              }}<span class="block text-xs text-theme-primary/70">{{
                explorerStatus(track)
              }}</span></span
            >
          </Button>
        </div>
      </section>
    </div>
    <!-- Keep the index beside the map on wide screens and below it on narrow ones. -->
    <MarkerListPanel
      class="map-index"
      :docked="isWideLayout"
      :locations="knownLocations"
      :vault-markers="[]"
      :player-vaults="raidsEnabled ? foreignPlayerVaults : undefined"
      @vault-select="onForeignPlayerVaultClick($event, true)"
      :expedition-sites="expeditionSites"
      :place-groups="mapStore.placeGroups"
      :site-type-filter="siteTypeFilter"
      :active-filter-count="activeFilterCount"
      :selected-marker-id="selectedMarkerId"
      :has-sets="mapStore.collectibleSets.length > 0"
      @marker-select="onPanelMarkerSelect"
    >
      <template #toggle-label="{ count }"
        >Places and sites · {{ count
        }}<span v-if="raidsEnabled"> · Vaults {{ foreignPlayerVaults.length }}</span></template
      >
      <template #legend><MapLegend /></template>
      <template v-if="mapStore.collectibleSets.length > 0" #sets>
        <CollectibleSetsPanel
          :sets="mapStore.collectibleSets"
          :locations="locations"
          @locate="openCollectibleSite"
        />
      </template>
    </MarkerListPanel>
  </div>
</template>

<style scoped>
.world-map-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
  width: 100%;
}

.world-map-layout :deep(.marker-list-wrapper.map-index) {
  position: static;
  display: block;
  min-width: 0;
}

/* Filters belong to the map, not the index: the row sits above the pane at
   every width so changing a filter never means scrolling away from the map. */
.map-controls-row {
  display: flex;
  grid-column: 1 / -1;
  min-width: 0;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 6px 0 2px;
}

.world-map-layout :deep(.map-index .marker-list-panel) {
  width: 100%;
  max-height: min(40vh, var(--map-pane-size));
  margin-top: 4px;
}

.world-map-layout :deep(.map-index .marker-list-toggle) {
  width: 100%;
  height: 36px;
  gap: 8px;
  justify-content: flex-start;
}

@media (min-width: 1280px) {
  .world-map-layout {
    grid-template-columns: minmax(0, 1fr) 260px;
    align-items: start;
  }

  .world-map-layout :deep(.map-index .marker-list-panel) {
    max-height: var(--map-pane-size);
    margin-top: 0;
  }
}

/* Full-bleed pane: the map fills the content width under a viewport-relative
   height, and the SVG's cover fit crops the square world to that shape. */
.world-map-container {
  width: 100%;
  height: var(--map-pane-size);
  border: 1px solid var(--color-theme-primary);
  background-color: var(--color-terminal-background);
  box-shadow:
    inset 0 0 40px rgba(0, 0, 0, 0.6),
    0 0 10px var(--color-theme-glow);
  overflow: hidden;
  position: relative;
}

.world-map-container.is-pannable {
  cursor: grab;
}

/* Locked ("Unknown Location") labels stay hidden at overview zoom to avoid
   wallpapering the map; zooming in means intent to inspect, so reveal them. */
.world-map-container.is-zoomed :deep(.map-marker.marker-locked .marker-label) {
  opacity: 1;
}

.world-map-container.is-dragging {
  cursor: grabbing;
}

.world-map-container.is-dragging :deep(.map-marker) {
  cursor: grabbing;
}

.world-map-svg {
  width: 100%;
  height: 100%;
  display: block;
}

/* Cased discovery routes: a wider, near-opaque dark under-stroke reads as a
   road edge; the brighter accent line on top keeps the trail legible wherever
   routes cross each other or busy terrain. */
.discovery-route {
  pointer-events: none;
}

.discovery-route-casing {
  stroke: color-mix(in srgb, var(--color-terminal-background) 92%, transparent);
  stroke-width: 1.3;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-dasharray: 2 1.4;
}

.planned-route {
  stroke: var(--color-theme-primary);
  stroke-width: 0.6;
  opacity: 0.55;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.preview-route {
  opacity: 0.9;
  stroke-dasharray: 1.2 0.8;
}

.discovery-route-line {
  stroke: var(--color-theme-primary);
  stroke-width: 0.45;
  opacity: 0.8;
  stroke-linecap: round;
  stroke-dasharray: 2 1.4;
}

/* Free-roam explorer travel direction: accent chevron outside the marker ring. */
.explorer-heading {
  pointer-events: none;
}

.explorer-heading-chevron {
  fill: none;
  stroke: var(--color-theme-primary);
  stroke-width: 0.6;
  stroke-linecap: round;
  stroke-linejoin: round;
}

/* Filter result callout: the pane still shows home, so explain the empty
   surroundings and give the reset one click without covering pan gestures. */
.map-filter-empty {
  position: absolute;
  bottom: 10px;
  left: 50%;
  z-index: 15;
  display: flex;
  max-width: calc(100% - 1rem);
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 5px 8px;
  border: 1px solid var(--color-theme-primary);
  border-radius: 4px;
  background: color-mix(in srgb, var(--color-terminal-background) 92%, transparent);
  color: var(--color-theme-primary);
  font-size: 11px;
  transform: translateX(-50%);
  pointer-events: none;
}

.map-filter-empty :deep(button) {
  pointer-events: auto;
}

/* Zoom controls overlay */
.zoom-controls {
  position: absolute;
  top: 8px;
  left: 8px;
  z-index: 10;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
}

.zoom-btn {
  width: 28px;
  height: 28px;
  padding: 0 !important;
  display: flex;
  align-items: center;
  justify-content: center;
  background: color-mix(in srgb, var(--color-surface) 90%, transparent);
  border: 1px solid var(--color-theme-primary) !important;
  border-radius: 2px;
  min-height: 0 !important;
}

.zoom-icon {
  width: 16px;
  height: 16px;
}

.zoom-level {
  font-family: var(--font-family-mono);
  font-size: 9px;
  color: var(--color-theme-primary);
  opacity: 0.6;
  margin-top: 2px;
  letter-spacing: 0.05em;
}
</style>
