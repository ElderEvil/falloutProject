<script setup lang="ts">
import { ref, computed, watch, onUnmounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useLocalStorage } from '@vueuse/core'
import { Icon } from '@iconify/vue/offline'
import type { AcceptableValue } from 'reka-ui'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { questLegEndsAt } from '@/modules/progression/models/quest'
import { useQuestStore } from '@/modules/progression/stores/quest'
import { useMapStore } from '../stores/map'
import { useExplorationStore } from '@/modules/exploration/stores/exploration'
import type { RoutePreview } from '@/modules/exploration/api/exploration'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import { useVaultRoster } from '@/modules/dwellers/composables/useVaultRoster'
import { useRoomStore } from '@/modules/rooms/stores/room'
import { useVaultStore } from '@/modules/vault/stores/vault'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'
import { useGroupColors } from '@/core/composables/useGroupColors'
import { useToast } from '@/core/composables/useToast'
import { notifyErrorOnce, getErrorMessage } from '@/core/utils/errorHandler'
import { computeRemainingSeconds, formatDuration } from '@/core/utils/time'
import SidePanel from '@/core/components/common/SidePanel.vue'
import PageContentRail from '@/core/components/common/PageContentRail.vue'
import PageHeader from '@/core/components/common/PageHeader.vue'
import PageHeaderMetric from '@/core/components/common/PageHeaderMetric.vue'
import { Skeleton } from '@/core/components/ui/skeleton'
import { Button } from '@/core/components/ui/button'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/core/components/ui/select'
import WorldMap from '../components/WorldMap.vue'
import MarkerDetailModal from '../components/MarkerDetailModal.vue'
import CombatZonePanel from '@/modules/combat-zone/components/CombatZonePanel.vue'
import VaultInfoModal from '../components/VaultInfoModal.vue'
import RaidTravelBanner from '@/modules/envoy/components/RaidTravelBanner.vue'
import { useEnvoyStore } from '@/modules/envoy/stores/envoy'
import RaidDialog from '@/modules/envoy/components/RaidDialog.vue'
import { raidLootTerms, type RaidLootTerms } from '@/modules/envoy/models/envoy'
import { envoyService } from '@/modules/envoy/services/envoyService'
import { useFeatureFlagsStore } from '@/core/stores/featureFlags'
import { exclusionReason } from '@/modules/dwellers/models/eligibility'
import DwellerMarkerPopover from '../components/DwellerMarkerPopover.vue'
import { useSidePanel } from '@/core/composables/useSidePanel'
import type {
  CombatZoneMarkerRead,
  ExpeditionSiteMarkerRead,
  ExplorerTrack,
  PlayerVaultMarkerRead,
  WastelandLocationWithDwellers,
  VaultMarkerRead,
} from '../models/map'
import { buildExplorerTracks } from '../utils/explorerTracks'
import { registryToWire } from '../utils/atlasProjection'
import { bearingDegrees, formatHeading } from '../utils/bearing'
import { sortDepartureCandidates } from '../utils/departureOrder'
import { isKnownLocation, isReadyToClear, lootDestinations } from '../utils/visibility'

const authStore = useAuthStore()
const questStore = useQuestStore()
const mapStore = useMapStore()
const explorationStore = useExplorationStore()
const { filter: dwellerStore } = useDwellerStore()
const roster = useVaultRoster()
const roomStore = useRoomStore()
const vaultStore = useVaultStore()
const route = useRoute()
const router = useRouter()
const { isCollapsed } = useSidePanel()
const toast = useToast()

const vaultId = computed(() => route.params.id as string)

// Marker colour mode lives on the Preferences page (like the badge palette).

// Site-type filter (P3): narrow the map to one place_groups archetype.
// Persisted like the color mode; `null` means "All sites".
const { groupColors } = useGroupColors()
const siteTypeFilter = useLocalStorage<string | null>('map:site-type-filter', null)

// `exclusion_zone` is a one-off easter-egg site, not a browsable archetype, so it
// stays off the filter and out of the stale-guard below.
const NON_FILTERABLE_SITE_TYPES = new Set(['exclusion_zone'])

// Archetypes actually present on this vault's map, in catalog order — the only
// offerable options, and the guard that keeps a stale stored key inert.
const presentSiteKeys = computed(
  () =>
    new Set(
      mapStore.locations
        .map((loc) => loc.group_key)
        .filter(
          (key): key is string => key != null && key !== '' && !NON_FILTERABLE_SITE_TYPES.has(key)
        )
    )
)
const siteGroupOptions = computed(() =>
  mapStore.placeGroups.filter((group) => presentSiteKeys.value.has(group.key))
)
// A stored key whose group is gone (other vault, reseeded atlas) degrades to
// "All sites" rather than blanking the map.
const activeSiteType = computed(() =>
  siteTypeFilter.value && presentSiteKeys.value.has(siteTypeFilter.value)
    ? siteTypeFilter.value
    : null
)
const activeSiteGroup = computed(
  () => siteGroupOptions.value.find((group) => group.key === activeSiteType.value) ?? null
)
// reka-ui's Select modelValue is AcceptableValue and reserves empty strings;
// bridge the nullable key at the Select boundary.
const siteTypeFilterSelect = computed<AcceptableValue>({
  get: () => siteTypeFilter.value ?? 'all',
  set: (value: AcceptableValue) => {
    siteTypeFilter.value = value === null || value === 'all' ? null : String(value)
  },
})

// Modal state
const showModal = ref(false)
const showCombatZone = ref(false)
const combatZoneMatchId = computed(() =>
  typeof route.query.combatZoneMatch === 'string' ? route.query.combatZoneMatch : null
)
watch(
  combatZoneMatchId,
  (matchId) => {
    if (matchId) showCombatZone.value = true
  },
  { immediate: true }
)
watch(showCombatZone, (isOpen) => {
  if (isOpen || !route.query.combatZoneMatch) return
  const query = { ...route.query }
  delete query.combatZoneMatch
  void router.replace({ query })
})
// Single selection identity; selected objects derive from store state so polling
// refreshes them automatically instead of manual re-selection after each refresh.
const selectedMarkerId = ref<string | null>(null)
const selectedLocation = computed<WastelandLocationWithDwellers | null>(() => {
  const id = selectedMarkerId.value
  if (id === null || !id.startsWith('loc-')) return null
  return mapStore.locations.find((l) => l.id === id.slice(4)) ?? null
})
const selectedVaultMarker = computed<VaultMarkerRead | null>(() => {
  const id = selectedMarkerId.value
  if (id === null || !id.startsWith('vault-')) return null
  return mapStore.vaultMarkers.find((m) => m.name === id.slice(6)) ?? null
})
const selectedSite = computed<ExpeditionSiteMarkerRead | null>(() => {
  const id = selectedMarkerId.value
  if (id === null || !id.startsWith('site-')) return null
  return mapStore.expeditionSites.find((s) => s.id === id.slice(5)) ?? null
})

// ── Explorer dweller popover ─────────────────────────────────────────
// Only one overlay at a time: opening the popover closes the marker modal and
// clearing the selection, and a normal marker click closes the popover back.
const selectedExplorer = ref<ExplorerTrack | null>(null)
const explorerPos = ref<{ x: number; y: number } | null>(null)

function closeExplorerPopover() {
  selectedExplorer.value = null
  explorerPos.value = null
}

function onDwellerClick(payload: { track: ExplorerTrack; x: number; y: number }) {
  selectedExplorer.value = payload.track
  explorerPos.value = { x: payload.x, y: payload.y }
  selectedMarkerId.value = null
  showModal.value = false
}

function openExplorerDetails() {
  const track = selectedExplorer.value
  if (!track?.dwellerId) return
  void router.push(`/vault/${vaultId.value}/dwellers/${track.dwellerId}`)
  closeExplorerPopover()
}

// ── Own-vault info panel ─────────────────────────────────────────────
// Clicking one of the player's own vault markers opens its summary instead
// of navigating. The payload only carries `vault_id`, so the record comes
// from the vault store: `/api/v1/vaults/my` already returns every counter the
// selection card shows. Never `ensureVaultLoaded` here — loading another
// vault adopts it and moves live polling/SSE off the vault being played.
const showVaultInfo = ref(false)
const vaultInfoId = ref<string | null>(null)
const vaultInfoMarker = computed(
  () => mapStore.playerVaults.find((marker) => marker.vault_id === vaultInfoId.value) ?? null
)
const vaultInfoLoading = ref(false)
// Monotonic id for in-flight summary lookups: a slow older request must not
// clear the loading state of a newer one when it settles.
let vaultInfoRequest = 0

function findVaultSummary(id: string) {
  return vaultStore.loadedVaults[id] ?? vaultStore.vaults.find((vault) => vault.id === id) ?? null
}

const vaultInfoVault = computed(() =>
  vaultInfoId.value ? findVaultSummary(vaultInfoId.value) : null
)

async function handleVaultInfo(infoVaultId: string) {
  const token = authStore.token
  if (!token || !infoVaultId) return
  const requestId = ++vaultInfoRequest
  vaultInfoId.value = infoVaultId
  showVaultInfo.value = true
  if (findVaultSummary(infoVaultId)) {
    vaultInfoLoading.value = false
    return
  }
  // The marker is `is_mine`, so the hydrated list should cover it; refetch
  // whenever the current list does not contain it.
  vaultInfoLoading.value = true
  try {
    await vaultStore.fetchVaults()
  } finally {
    if (requestId === vaultInfoRequest) vaultInfoLoading.value = false
  }
}

// Another player's vault has no summary in this account's vault list, so the
// panel shows only the identity record the shared atlas is allowed to expose.
function handlePlayerVaultInfo(marker: PlayerVaultMarkerRead) {
  vaultInfoRequest++
  vaultInfoId.value = marker.vault_id
  vaultInfoLoading.value = false
  showVaultInfo.value = true
}

// ── Raid sheet ───────────────────────────────────────────────────────
// The atlas marker is the only door: find a vault, open its panel, send a party.
// The launch also declares the war, which the backend does in one transaction.
const featureFlags = useFeatureFlagsStore()
const raidTarget = ref<PlayerVaultMarkerRead | null>(null)
const raidOpen = ref(false)
const relay = useEnvoyStore()
const raidPartyLoading = ref(false)
const raidError = ref<string | null>(null)
// The filtered roster page is not the raid roster: a search, a status filter or a
// page in the dweller list hides adults a player is entitled to send. The complete
// set is what the sheet offers, matching how the Envoy terminal builds its party.
const raidRoster = computed(() =>
  dwellerStore.allDwellers.filter((dweller) => !exclusionReason(dweller, 'departure'))
)
// The server owns the party cap and the travel time; ask it once instead of
// letting the sheet invent numbers that the launch would then contradict.
const raidLimits = ref<{
  maxParty: number
  durationMinutes: number
  loot: RaidLootTerms | null
} | null>(null)

async function loadRaidLimits(id: string): Promise<void> {
  if (raidLimits.value) return
  try {
    const config = await envoyService.config(id)
    raidLimits.value = {
      maxParty: config.raid_party_max,
      durationMinutes: config.raid_duration_minutes,
      loot: raidLootTerms(config),
    }
  } catch {
    // The sheet keeps its documented defaults; the launch is still judged by the server.
  }
}

async function openRaidFromPanel(): Promise<void> {
  const marker = vaultInfoMarker.value
  const id = vaultId.value
  if (!marker?.raidable || !id) return
  raidTarget.value = marker
  void relay.scoutRaid(marker.vault_id)
  raidError.value = null
  raidOpen.value = true
  void loadRaidLimits(id)
  // The atlas route does not hydrate the vault roster, and a party sheet without
  // one is a dead end. Load it on demand instead of showing an empty list.
  if (raidPartyLoading.value || dwellerStore.allDwellersLoadedVaultId === id) return
  raidPartyLoading.value = true
  try {
    await dwellerStore.fetchAllDwellers(id)
  } finally {
    if (vaultId.value === id) raidPartyLoading.value = false
  }
  // fetchAllDwellers reports failures through the cache, not by throwing, so a
  // dead request would otherwise leave the sheet empty with nothing said.
  if (vaultId.value === id && dwellerStore.allDwellersLoadedVaultId !== id)
    raidError.value = 'Could not load your roster. Close this and try again.'
}

async function confirmRaid(dwellerIds: string[]): Promise<void> {
  const target = raidTarget.value
  const sourceVaultId = vaultId.value
  if (!target || !sourceVaultId || relay.stateVaultId !== sourceVaultId || relay.acting) return
  raidError.value = null
  const raid = await relay.postRaid(target.vault_id, dwellerIds)
  if (vaultId.value !== sourceVaultId || raidTarget.value !== target) return
  if (!raid) {
    raidError.value = relay.actionError
    return
  }
  raidOpen.value = false
  raidTarget.value = null
  showVaultInfo.value = false
  selectedMarkerId.value = null
  void mapStore
    .refreshMap(sourceVaultId)
    .catch((error) => notifyErrorOnce(error, getErrorMessage(error)))
  const eta = formatDuration(computeRemainingSeconds(raid.resolves_at, Date.now()), {
    omitZeroHours: true,
    rounding: 'round',
  })
  toast.success(`Raid sent to VAULT ${target.number} — the party is back in ${eta}`)
}

// Explorer tracking: active runs projected onto the map. Dispatched runs mark
// their target location; free-roam runs surface at the last discovery point.
const dwellerNames = computed(() => {
  const names = new Map<string, string>()
  for (const dweller of roster.value) {
    if (!dweller.first_name) continue
    names.set(dweller.id, `${dweller.first_name} ${dweller.last_name ?? ''}`.trim())
  }
  return names
})

// Explorer markers show the dweller's thumbnail when the vault roster has one;
// otherwise the map falls back to the walking icon.
const dwellerThumbnails = computed(() => {
  const thumbnails = new Map<string, string | null>()
  for (const dweller of roster.value) {
    thumbnails.set(dweller.id, dweller.thumbnail_url ?? null)
  }
  return thumbnails
})

const dwellerMaxHealth = computed(() => {
  const maxes = new Map<string, number | null>()
  for (const dweller of roster.value) {
    maxes.set(dweller.id, dweller.max_health ?? null)
  }
  return maxes
})

// Dispatch parties (parent PR): slot-ordered membership per active run, only
// surfaced for dispatched tracks. Free-roam runs have no team row, so their
// party entry stays absent and the anchor name alone drives the marker.
const partyDwellerIdsByExploration = computed(() => {
  const byExploration = new Map<string, string[]>()
  for (const [explorationId, party] of Object.entries(explorationStore.explorationPartyMap)) {
    byExploration.set(
      explorationId,
      party.map((member) => member.dweller_id)
    )
  }
  return byExploration
})

const explorerTracks = computed<ExplorerTrack[]>(() =>
  buildExplorerTracks(
    // The store can still hold the previous vault's active runs after a vault
    // switch; target_location_id references shared WorldLocation rows, so a
    // stale run could match a location on the new map. Scope to this vault.
    explorationStore.explorations.filter((e) => e.vault_id === vaultId.value),
    mapStore.discoveryRoutes,
    dwellerNames.value,
    dwellerThumbnails.value,
    dwellerMaxHealth.value,
    partyDwellerIdsByExploration.value
  )
)

const readyOnly = ref(false)
const partiesOut = computed(
  () => explorerTracks.value.filter((track) => track.targetLocationId).length
)
const readyLocationIds = computed(() => {
  const occupied = new Set(explorerTracks.value.map((track) => track.targetLocationId))
  return mapStore.locations
    .filter((loc) => isReadyToClear(loc) && !occupied.has(loc.id))
    .map((loc) => loc.id)
})

const lootFilter = ref('all')
const lootOptions = computed(() => lootDestinations(mapStore.locations, mapStore.collectibleSets))
watch(lootOptions, (options) => {
  if (!options.has(lootFilter.value)) lootFilter.value = 'all'
})
const matchingLocationIds = computed(() => {
  const loot = lootOptions.value.get(lootFilter.value)
  if (!readyOnly.value) return loot ? [...loot] : null
  return loot ? readyLocationIds.value.filter((id) => loot.has(id)) : readyLocationIds.value
})

function toggleReadyPlaces() {
  readyOnly.value = !readyOnly.value
}

const activeFilters = computed(() => {
  const chips = []
  if (activeSiteType.value)
    chips.push({
      label: activeSiteGroup.value?.label ?? activeSiteType.value,
      icon: activeSiteGroup.value?.icon ?? 'mdi:filter-outline',
      action: 'Clear site type filter',
      clear: () => {
        siteTypeFilter.value = null
      },
    })
  if (lootFilter.value !== 'all')
    chips.push({
      label: lootFilter.value,
      icon: 'mdi:package-variant-closed-check',
      action: 'Clear loot filter',
      clear: () => {
        lootFilter.value = 'all'
      },
    })
  if (readyOnly.value)
    chips.push({
      label: 'Ready to clear',
      icon: 'mdi:flag-checkered',
      action: 'Clear ready-to-clear filter',
      clear: () => {
        readyOnly.value = false
      },
    })
  return chips
})

function clearMapFilters() {
  siteTypeFilter.value = null
  lootFilter.value = 'all'
  readyOnly.value = false
}

function openExploration(explorationId?: string) {
  void router.push(
    explorationId
      ? { name: 'exploration-detail', params: { id: vaultId.value, explorationId } }
      : { name: 'exploration', params: { id: vaultId.value } }
  )
}

watch(vaultId, () => {
  showVaultInfo.value = raidOpen.value = raidPartyLoading.value = false
  raidTarget.value = null
  vaultInfoId.value = null
  lootFilter.value = 'all'
  readyOnly.value = false
})

// Dispatch state (issue 772). The team menu now lives inside the location
// details modal; the map only preloads its data and routes the confirm.
// Blocks repeated Dispatch confirms while the request is in flight.
const isDispatching = ref(false)
// True while the vault record / dweller roster feeding the in-modal Send-team
// section loads, so the modal's confirm stays disabled until supplies are real.
const isPreparingDispatch = ref(false)

async function ensureDispatchData() {
  const requestedVaultId = vaultId.value
  const token = authStore.token
  if (!requestedVaultId || !token) return
  isPreparingDispatch.value = true
  try {
    // The shell hydrates loadedVaults asynchronously; showing the Send-team
    // section before that lands renders the supply sliders as zeros. Load the
    // vault record, then the roster, and let a failure leave supplies at zero.
    await vaultStore.ensureVaultLoaded(requestedVaultId)
    // A route change mid-load means this data no longer belongs to the view.
    if (vaultId.value !== requestedVaultId || authStore.token !== token) return
    // Room names drive the picker's job grouping; reuse cached rooms when this
    // vault already loaded them, otherwise fetch them alongside the roster.
    const roomsReady =
      roomStore.roomsLoadedVaultId === requestedVaultId
        ? Promise.resolve()
        : roomStore.fetchRooms(requestedVaultId)
    await Promise.all([dwellerStore.fetchAllDwellers(requestedVaultId), roomsReady])
  } catch {
    // Unloadable vault: the section still renders, supplies just stay at zero.
  } finally {
    isPreparingDispatch.value = false
  }
}

async function handleDispatch(payload: {
  dwellerIds: string[]
  supplies: { stimpaks: number; radaways: number }
  purpose: 'clear' | 'trade'
}) {
  const location = selectedLocation.value
  if (
    isDispatching.value ||
    !location ||
    payload.dwellerIds.length === 0 ||
    !vaultId.value ||
    !authStore.token
  )
    return
  isDispatching.value = true
  try {
    const dispatched = await explorationStore.dispatchToLocation(
      vaultId.value,
      payload.dwellerIds,
      location.id,
      payload.supplies,
      payload.purpose
    )
    if (dispatched === null) return
    showModal.value = false
    void mapStore.refreshMap(vaultId.value)
    const verb = payload.purpose === 'trade' ? 'shopping trip sent' : 'dispatch sent'
    toast.success(`${location.name} — ${verb}`)
  } catch (err) {
    notifyErrorOnce(err, getErrorMessage(err))
  } finally {
    isDispatching.value = false
  }
}

// The way a dispatch to the open place would go: drawn on the map (under the fog) and timed in the modal.
// A place with no dispatch (unknown, or no vault placement) simply has no preview, and is never asked for one.
const routePreview = ref<RoutePreview | null>(null)
watch(
  () => {
    const place = showModal.value ? selectedLocation.value : null
    return place && isKnownLocation(place) ? place.id : undefined
  },
  async (locationId, _previous, onCleanup) => {
    routePreview.value = null
    const requestedVaultId = vaultId.value
    if (!locationId || !requestedVaultId) return
    // Closing the dialog or picking another place retires this request; a late answer is dropped.
    let current = true
    onCleanup(() => (current = false))
    const preview = await explorationStore
      .previewRoute(requestedVaultId, locationId)
      .catch(() => null)
    if (current && vaultId.value === requestedVaultId) routePreview.value = preview
  }
)
const previewRoutePoints = computed(() =>
  routePreview.value?.points.map(([x = 0, y = 0]): [number, number] => [
    registryToWire(x),
    registryToWire(y),
  ])
)

// Solo explorers still heading out can be sent to a clearable point (issue 1840), as often as the player likes.
const roamers = computed(() =>
  explorationStore.explorations
    .filter(
      (exploration) =>
        exploration.vault_id === vaultId.value &&
        exploration.status === 'active' &&
        !exploration.paused_at &&
        exploration.pos_x != null &&
        (explorationStore.explorationPartyMap[exploration.id]?.length ?? 0) <= 1
    )
    .map((exploration) => ({
      explorationId: exploration.id,
      name: dwellerNames.value.get(exploration.dweller_id) ?? 'Explorer',
      targetLocationId: exploration.target_location_id ?? null,
    }))
)

// Everyone who could head for the selected point, minus whoever already is.
const redirectCandidates = computed(() =>
  roamers.value.filter((roamer) => roamer.targetLocationId !== (selectedLocation.value?.id ?? null))
)

async function handleRedirect(explorationId: string) {
  const location = selectedLocation.value
  if (!location || !vaultId.value || isDispatching.value) return
  isDispatching.value = true
  try {
    await explorationStore.redirectExploration(explorationId, { location_id: location.id })
    showModal.value = false
    steeringId.value = null
    await mapStore.refreshMap(vaultId.value)
    toast.success(`Explorer turned toward ${location.name}`)
  } catch (err) {
    notifyErrorOnce(err, getErrorMessage(err))
  } finally {
    isDispatching.value = false
  }
}

// ── Steering: tap open ground to turn a roaming explorer onto a new heading ──
// Holds the run, not a track snapshot: the live track gives the current position. Steering ends when
// the explorer stops qualifying, which includes switching vault (roamers are the current vault's).
const steeringId = ref<string | null>(null)
const steeringTrack = computed(
  () =>
    explorerTracks.value.find(
      (track) =>
        track.explorationId === steeringId.value &&
        !track.targetLocationId &&
        roamers.value.some((roamer) => roamer.explorationId === track.explorationId)
    ) ?? null
)
const steerable = computed(() => {
  const track = selectedExplorer.value
  return Boolean(
    track &&
    !track.targetLocationId &&
    roamers.value.some((roamer) => roamer.explorationId === track.explorationId)
  )
})

function startSteering() {
  steeringId.value = selectedExplorer.value?.explorationId ?? null
  closeExplorerPopover()
}

function onSteerKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') steeringId.value = null
}
watch(steeringTrack, (track) => {
  if (!track) steeringId.value = null
  if (track) window.addEventListener('keydown', onSteerKeydown)
  else window.removeEventListener('keydown', onSteerKeydown)
})
onUnmounted(() => window.removeEventListener('keydown', onSteerKeydown))

async function onMapPoint(point: { coord_x: number; coord_y: number }) {
  const track = steeringTrack.value
  if (!track?.lastKnown || !vaultId.value || isDispatching.value) return
  const heading = bearingDegrees(
    { x: track.lastKnown.coord_x, y: track.lastKnown.coord_y },
    { x: point.coord_x, y: point.coord_y }
  )
  isDispatching.value = true
  try {
    await explorationStore.redirectExploration(track.explorationId, { heading_degrees: heading })
    steeringId.value = null
    await mapStore.refreshMap(vaultId.value)
    toast.success(`${track.dwellerName || 'Explorer'} turned ${formatHeading(heading)}`)
  } catch (err) {
    notifyErrorOnce(err, getErrorMessage(err))
  } finally {
    isDispatching.value = false
  }
}

// Admin debug tool: reveal the whole atlas by dropping the fog layer.
const fogDisabled = ref(false)

const vaultMedicalSupplies = computed(() => {
  const vault = vaultId.value ? vaultStore.loadedVaults[vaultId.value] : null
  return { stimpaks: vault?.stimpack ?? 0, radaways: vault?.radaway ?? 0 }
})

// Dwellers already out (active or returning) cannot be sent again; the details
// modal's dispatch picker only offers eligible, mature candidates.
const departingDwellerIds = computed(
  () =>
    new Set(
      explorationStore.explorations
        .filter(
          (exploration) =>
            exploration.vault_id === vaultId.value &&
            (exploration.status === 'active' || exploration.status === 'returning')
        )
        .flatMap((exploration) => [
          exploration.dweller_id,
          ...(explorationStore.explorationPartyMap[exploration.id] ?? []).map(
            (member) => member.dweller_id
          ),
        ])
    )
)

// The shared departure rule mirrors the server's explore availability; dwellers already
// committed to a dispatch in flight are held back too.
function isAvailableForDeparture(dweller: DwellerShort): boolean {
  return !exclusionReason(dweller, 'departure') && !departingDwellerIds.value.has(dweller.id)
}

const roomNameById = computed(() =>
  roomStore.roomsLoadedVaultId === vaultId.value
    ? new Map(roomStore.rooms.map((room) => [room.id, room.name]))
    : new Map<string, string>()
)

// Unassigned dwellers first, then employed dwellers grouped by job name; the
// roster's default order is preserved within each group.
const departureCandidates = computed(() =>
  sortDepartureCandidates(roster.value.filter(isAvailableForDeparture), roomNameById.value)
)

function handleMarkerClick(
  payload:
    | { kind: 'location'; data: WastelandLocationWithDwellers }
    | { kind: 'vault'; data: VaultMarkerRead }
    | { kind: 'site'; data: ExpeditionSiteMarkerRead }
    | { kind: 'combat_zone'; data: CombatZoneMarkerRead }
) {
  closeExplorerPopover()
  if (payload.kind === 'location') {
    selectedMarkerId.value = `loc-${payload.data.id}`
    mapStore.markLocationViewed(payload.data.vault_id, payload.data.id)
    // Symmetric deep-link: a clicked marker owns ?place= so the URL is
    // shareable and survives reload; the ?place= watcher opens the modal.
    if (route.query.place !== payload.data.id) {
      void router.push({ query: { ...route.query, place: payload.data.id } })
    }
    // Team dispatch now lives in the details modal; preload the vault supplies
    // and roster so its Send-team section is usable when it opens.
    const { action } = payload.data
    if (isReadyToClear(payload.data) || action === 'salvage' || action === 'trade') {
      void ensureDispatchData()
    }
  } else if (payload.kind === 'site') {
    selectedMarkerId.value = `site-${payload.data.id}`
    clearPlaceQuery()
  } else if (payload.kind === 'combat_zone') {
    selectedMarkerId.value = 'combat-zone'
    clearPlaceQuery()
    showModal.value = false
    showCombatZone.value = true
    return
  } else {
    selectedMarkerId.value = `vault-${payload.data.name}`
    clearPlaceQuery()
  }
  showModal.value = true
}

let retryQuestRead = false

function refreshQuestMap() {
  retryQuestRead = false
  void questStore.fetchVaultQuests(vaultId.value, { silent: true }).catch((error: unknown) => {
    retryQuestRead = true
    console.warn('Map quest refresh failed', getErrorMessage(error))
  })
}

async function loadMap() {
  if (!authStore.isAuthenticated || !vaultId.value) return
  mapStore.stopPolling()
  refreshQuestMap()
  // Snapshot first: terrain needs no vault context and is version-pinned, so it
  // loads independently of (and is never refetched by) the vault-map poll loop.
  await Promise.all([mapStore.fetchWorldSnapshot(), mapStore.fetchMap(vaultId.value)])
  mapStore.startPolling(vaultId.value)
  tryOpenPlaceFromQuery()
}

function tryOpenPlaceFromQuery() {
  const placeId = route.query.place
  if (typeof placeId !== 'string' || !placeId) return
  // Loop guard: the click handler writes ?place=, which re-fires this watcher.
  if (showModal.value && selectedLocation.value?.id === placeId) return
  const loc = mapStore.locations.find((l) => l.id === placeId)
  if (loc) {
    handleMarkerClick({ kind: 'location', data: loc })
  }
}

function clearPlaceQuery() {
  if (route.query.place === undefined) return
  const query = { ...route.query }
  delete query.place
  void router.replace({ query })
}

watch(
  vaultId,
  () => {
    closeExplorerPopover()
    questStore.adoptVault(vaultId.value)
    loadMap()
  },
  { immediate: true }
)

// Open marker detail if ?place= query param changes while map is already loaded
watch(
  () => route.query.place,
  () => {
    tryOpenPlaceFromQuery()
  }
)

// Explorer tracking rides the existing 30s map poll: every poll replaces the
// locations array, so this watcher re-syncs active explorations (targets and
// discovery trails) and their dispatch parties without any new polling or
// SSE wiring. Party membership only exists for dispatched runs.
watch(
  () => mapStore.locations,
  () => {
    const id = vaultId.value
    if (id && authStore.token) {
      // The board read settles travel. Reuse the map poll for retries and due legs.
      if (
        retryQuestRead ||
        questStore.vaultQuests.some(
          (q) =>
            (q.dungeon_status === 'outbound' ||
              (q.return_completes_at && !q.is_completed && !q.is_reward_ready)) &&
            (questLegEndsAt(q) ?? Infinity) <= Date.now()
        )
      )
        refreshQuestMap()
      explorationStore
        .fetchExplorationsByVault(id)
        .then(() => {
          // The atlas route does not hydrate the roster, and explorers need names and portraits.
          if (explorerTracks.value.length > 0 && dwellerStore.allDwellersLoadedVaultId !== id)
            void dwellerStore.fetchAllDwellers(id)
          return explorationStore.fetchPartiesForActiveExplorations(id)
        })
        .catch(() => {})
    }
  }
)

// Closing the modal releases ?place= so a dismissed location never reopens on reload.
watch(showModal, (open) => {
  if (!open) clearPlaceQuery()
})

onUnmounted(() => {
  mapStore.stopPolling()
})

function retry() {
  loadMap()
}

const hasNoData = computed(
  () => !mapStore.isLoading && mapStore.locations.length === 0 && mapStore.vaultMarkers.length === 0
)
</script>

<template>
  <div class="relative min-h-screen bg-terminal-background font-mono text-terminal-green">
    <div class="vault-layout">
      <!-- Side Panel -->
      <SidePanel />

      <!-- Main Content Area -->
      <div class="main-content flicker" :class="{ collapsed: isCollapsed }">
        <PageContentRail>
          <PageHeader
            title="World Map"
            icon="mdi:map"
            subtitle="Track discoveries, expeditions & the wider wasteland."
          >
            <template #help>
              <section>
                <h2 class="mb-1 flex items-center gap-2 font-semibold text-theme-primary">
                  <Icon icon="mdi:map" class="size-4 shrink-0" />
                  Follow parties and sites
                </h2>
                <p>
                  Parties out counts groups travelling to a chosen expedition site. Ready to clear
                  counts discovered expedition sites with their conditions met that no party is
                  visiting — toggle the filter to focus them.
                </p>
              </section>
            </template>
            <template #actions>
              <Button
                v-if="vaultId && featureFlags.vaultDiplomacy"
                as-child
                variant="outline"
                class="min-h-11"
              >
                <RouterLink :to="{ name: 'envoyTerminal', params: { id: vaultId } }">
                  <Icon icon="mdi:radio-tower" /> Find players
                </RouterLink>
              </Button>
              <PageHeaderMetric
                icon="mdi:account-group"
                :value="partiesOut"
                label="Parties out"
                tooltip="Groups travelling to a chosen expedition site"
                hover-text="Open expeditions"
                @click="openExploration()"
              />
              <PageHeaderMetric
                icon="mdi:flag-checkered"
                :value="readyLocationIds.length"
                label="Ready to clear"
                tooltip="Discovered sites with conditions met that no party is visiting"
                :hover-text="readyOnly ? 'Clear ready filter' : 'Filter ready places'"
                :disabled="readyLocationIds.length === 0 && !readyOnly"
                @click="toggleReadyPlaces"
              />
            </template>
          </PageHeader>

          <RaidTravelBanner v-if="vaultId && featureFlags.vaultDiplomacy" :vault-id="vaultId" />
          <!-- Loading skeleton -->
          <div v-if="mapStore.isLoading" class="map-skeleton">
            <Skeleton class="h-(--map-pane-size) w-full rounded-lg" />
          </div>

          <!-- Error state -->
          <div v-else-if="mapStore.error" class="empty-state">
            <p class="empty-text terminal-glow-subtle">{{ mapStore.error }}</p>
            <Button
              variant="outline"
              size="sm"
              class="mt-4 border-2 border-theme-primary bg-transparent"
              @click="retry"
            >
              Retry
            </Button>
          </div>

          <!-- Empty state -->
          <div v-else-if="hasNoData" class="empty-state">
            <p class="empty-text terminal-glow-subtle">
              The wasteland is uncharted. Recruit dwellers and send explorers to fill the map.
            </p>
            <Button
              variant="outline"
              size="sm"
              class="mt-4 border-2 border-theme-primary bg-transparent"
              @click="$router.push(`/vault/${vaultId}`)"
            >
              Recruit Dwellers
            </Button>
          </div>

          <!-- Destination filters stay with the places index. -->
          <div v-else class="map-stage">
            <div
              v-if="steeringTrack"
              role="status"
              class="mb-2 flex items-center gap-2 rounded border border-theme-primary/40 bg-surface-raised px-3 py-2 text-sm text-theme-primary"
            >
              <Icon icon="mdi:compass-outline" class="size-4 shrink-0" :ariaHidden="true" />
              <span class="flex-1">
                Tap open ground to turn {{ steeringTrack.dwellerName || 'the explorer' }} that way,
                or a known site to send them there.
              </span>
              <Button variant="ghost" size="xs" @click="steeringId = null">Cancel</Button>
            </div>
            <WorldMap
              :locations="mapStore.locations"
              :vault-markers="mapStore.vaultMarkers"
              :player-vaults="mapStore.playerVaults"
              :raids-enabled="featureFlags.vaultDiplomacy"
              :travelling="relay.stateVaultId === vaultId ? relay.travelling : []"
              :discovery-routes="mapStore.discoveryRoutes"
              :expedition-sites="mapStore.expeditionSites"
              :combat-zone="mapStore.combatZone"
              :tollbooths="mapStore.tollbooths"
              :quests="questStore.vaultQuests"
              :track="typeof route.query.track === 'string' ? route.query.track : undefined"
              @quest-click="
                router.push({ name: 'quests', params: { id: vaultId }, query: { quest: $event } })
              "
              :explorer-tracks="explorerTracks"
              :preview-route="previewRoutePoints ?? null"
              :group-colors="groupColors"
              :fog-disabled="fogDisabled"
              :site-type-filter="activeSiteType"
              :matching-location-ids="matchingLocationIds"
              :active-filter-count="activeFilters.length"
              :selected-marker-id="selectedMarkerId"
              @update:selected-marker-id="selectedMarkerId = $event"
              @marker-click="handleMarkerClick"
              @vault-info="handleVaultInfo"
              @player-vault-info="handlePlayerVaultInfo"
              @dweller-click="onDwellerClick"
              @party-click="openExploration"
              @clear-filters="clearMapFilters"
              @map-point="onMapPoint"
            >
              <template #filters>
                <div class="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                  <Select v-if="siteGroupOptions.length" v-model="siteTypeFilterSelect">
                    <SelectTrigger
                      aria-label="Filter by site type"
                      size="sm"
                      class="w-40 text-xs sm:w-48"
                    >
                      <SelectValue placeholder="All sites" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="all">All sites</SelectItem>
                        <SelectItem
                          v-for="group in siteGroupOptions"
                          :key="group.key"
                          :value="group.key"
                        >
                          <Icon :icon="group.icon" />
                          <span>{{ group.label }}</span>
                        </SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  <Select
                    v-if="lootOptions.size"
                    :model-value="lootFilter"
                    @update:model-value="lootFilter = String($event ?? 'all')"
                  >
                    <SelectTrigger
                      aria-label="Filter by possible loot"
                      size="sm"
                      class="w-52 max-w-full text-xs"
                    >
                      <SelectValue placeholder="All loot" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="all">All loot</SelectItem>
                        <SelectItem v-for="[label, ids] in lootOptions" :key="label" :value="label">
                          {{ label }} ({{ ids.size }})
                        </SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                  <Button
                    :variant="readyOnly ? 'default' : 'outline'"
                    size="sm"
                    class="shrink-0"
                    :aria-pressed="readyOnly"
                    :disabled="readyLocationIds.length === 0 && !readyOnly"
                    @click="toggleReadyPlaces"
                  >
                    <Icon icon="mdi:flag-checkered" class="size-4" />
                    Ready to clear
                  </Button>
                  <div
                    v-if="activeFilters.length"
                    class="flex flex-wrap items-center gap-1.5 sm:ml-auto"
                    aria-live="polite"
                  >
                    <span
                      v-for="chip in activeFilters"
                      :key="chip.action"
                      class="inline-flex h-6 items-center gap-1 rounded-full border border-theme-primary/40 bg-surface-sunken pl-2 pr-1 text-xs text-theme-primary"
                    >
                      <Icon :icon="chip.icon" class="size-3.5" :ariaHidden="true" />
                      {{ chip.label }}
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        type="button"
                        class="inline-flex size-4 items-center justify-center rounded-full text-theme-primary/70 transition-colors hover:bg-theme-primary/20 hover:text-theme-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-theme-primary"
                        :aria-label="chip.action"
                        :title="chip.action"
                        @click="chip.clear"
                      >
                        <Icon icon="mdi:close" class="size-3" :ariaHidden="true" />
                      </Button>
                    </span>
                    <Button variant="ghost" size="xs" @click="clearMapFilters">Clear all</Button>
                  </div>
                </div>
              </template>
              <template v-if="authStore.isSuperuser" #tools>
                <Button
                  :variant="fogDisabled ? 'default' : 'outline'"
                  size="sm"
                  :class="fogDisabled ? '' : 'bg-surface-raised'"
                  :aria-pressed="fogDisabled"
                  @click="fogDisabled = !fogDisabled"
                >
                  <Icon
                    :icon="fogDisabled ? 'mdi:weather-fog' : 'mdi:eye-outline'"
                    class="size-4"
                  />
                  {{ fogDisabled ? 'Restore fog' : 'Reveal fog' }}
                </Button>
              </template>
            </WorldMap>
          </div>

          <!-- Explorer popover: dweller summary anchored to the clicked marker -->
          <DwellerMarkerPopover
            v-if="selectedExplorer && explorerPos"
            :track="selectedExplorer"
            :x="explorerPos.x"
            :y="explorerPos.y"
            :steerable="steerable"
            @close="closeExplorerPopover"
            @view-details="openExplorerDetails"
            @steer="startSteering"
          />

          <!-- Detail modal: also hosts the team dispatch menu for clearable points -->
          <MarkerDetailModal
            v-model="showModal"
            :location="selectedLocation"
            :vault-marker="selectedVaultMarker"
            :site="selectedSite"
            :dwellers="departureCandidates"
            :max-party-size="3"
            :max-stimpaks="vaultMedicalSupplies.stimpaks"
            :max-radaways="vaultMedicalSupplies.radaways"
            :supplies-loading="isPreparingDispatch"
            :roamers="redirectCandidates"
            :travel="routePreview"
            @dispatch="handleDispatch"
            @redirect="handleRedirect"
          />

          <CombatZonePanel
            v-model:open="showCombatZone"
            :vault-id="vaultId"
            :marker="mapStore.combatZone"
            :initial-match-id="combatZoneMatchId"
          />

          <!-- Own-vault summary: same fields as the vault-selection card -->
          <VaultInfoModal
            v-model:open="showVaultInfo"
            :vault="vaultInfoVault"
            :marker="vaultInfoMarker"
            :loading="vaultInfoLoading"
            :raids-enabled="featureFlags.vaultDiplomacy"
            @radio="
              (number) =>
                router.push({
                  name: 'envoyTerminal',
                  params: { id: vaultId },
                  query: { vault: String(number) },
                })
            "
            @raid="openRaidFromPanel"
          />
          <RaidDialog
            v-model:open="raidOpen"
            :signal="raidTarget"
            :guard-report="relay.guardReport"
            :roster="raidRoster"
            :party-loading="raidPartyLoading"
            :busy="relay.acting"
            :error="raidError"
            :max-party="raidLimits?.maxParty ?? 3"
            :duration-minutes="raidLimits?.durationMinutes ?? 30"
            :lethal="raidTarget?.vault_mode === 'survival'"
            :loot="raidLimits?.loot ?? null"
            @confirm="confirmRaid"
          />
        </PageContentRail>
      </div>
    </div>
  </div>
</template>

<style scoped>
.map-stage {
  position: relative;
  width: 100%;
}

.vault-layout {
  display: flex;
  min-height: 100vh;
}

.main-content {
  flex: 1;
  margin-left: 240px;
  transition: margin-left 0.3s ease;
  font-weight: 700;
  letter-spacing: 0.025em;
  line-height: 1.6;
}

.main-content.collapsed {
  margin-left: 64px;
}

.main-content p,
.main-content span,
.main-content div {
  text-shadow: 0 0 2px var(--color-theme-glow);
}

.map-skeleton {
  width: 100%;
}

.empty-state {
  max-width: 800px;
  padding: 4rem 2rem;
  text-align: center;
}

.empty-text {
  color: var(--color-theme-primary);
  font-size: var(--font-size-lg);
  opacity: 0.7;
}
</style>
