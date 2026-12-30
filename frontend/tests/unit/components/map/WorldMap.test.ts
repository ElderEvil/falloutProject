import { describe, it, expect, beforeEach, vi } from 'vite-plus/test'
import { nextTick } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { Select, SelectItem } from '@/core/components/ui/select'
import WorldMap from '@/modules/map/components/WorldMap.vue'
import { MAX_ZOOM } from '@/modules/map/composables/useMapZoomPan'
import { PLACE_MARKER_BODY_SCALE } from '@/modules/map/models/markerTypeMeta'
import { bearingDegrees } from '@/modules/map/utils/bearing'
import { decodeExploredMask } from '@/modules/map/utils/fog'
import { ATLAS_TILES, wireToTile } from '@/modules/map/utils/atlasProjection'
import { useMapStore, VIEWED_LOCATIONS_STORAGE_KEY } from '@/modules/map/stores/map'
import { createSite } from '../../helpers/mapFixtures'
import type {
  ExpeditionSiteMarkerRead,
  ExplorerTrack,
  WastelandLocationWithDwellers,
  VaultMarkerRead,
  WorldSnapshotRead,
} from '@/modules/map/models/map'

// Stub child components that need complex DOM (Iconify, UTooltip)
const MapMarkerStub = {
  name: 'MapMarker',
  props: {
    x: null,
    scale: null,
    y: null,
    name: null,
    type: null,
    shape: { default: null },
    selected: null,
    unseen: null,
    is_unlocked: null,
    icon: null,
    artSrc: { default: null },
    printed: { type: Boolean, default: false },
    color: { default: null },
    raidable: { default: false },
    label: null,
    cleared: null,
    exploring: null,
    status: null,
    pulse: null,
    interactive: null,
    risk: null,
    baseDifficulty: null,
    iconScale: null,
    bodyScale: null,
  },
  template: '<g class="map-marker map-marker-stub" />',
}

const MarkerListPanelStub = {
  name: 'MarkerListPanel',
  props: [
    'locations',
    'vaultMarkers',
    'playerVaults',
    'expeditionSites',
    'siteTypeFilter',
    'selectedMarkerId',
    'docked',
  ],
  emits: ['marker-select', 'vault-select'],
  template:
    '<div class="marker-list-panel-stub"><slot name="filters" /><slot name="legend" /></div>',
}

const ButtonStub = {
  name: 'Button',
  props: ['variant', 'size', 'disabled', 'ariaLabel'],
  template: '<button class="ubutton-stub" :aria-label="ariaLabel"><slot /></button>',
}

const IconStub = { name: 'Icon', props: ['icon'], template: '<span class="icon-stub" />' }
const AtlasTerrainStub = {
  name: 'AtlasTerrain',
  props: ['known'],
  template: '<g class="atlas-terrain-stub atlas-terrain" />',
}
const FogLayerStub = {
  name: 'FogLayer',
  props: ['explored'],
  template: '<g class="fog-layer-stub" />',
}

const defaultStubs = {
  MapMarker: MapMarkerStub,
  MarkerListPanel: MarkerListPanelStub,
  Button: ButtonStub,
  Icon: IconStub,
  AtlasTerrain: AtlasTerrainStub,
  FogLayer: FogLayerStub,
}

const TILES = ATLAS_TILES * ATLAS_TILES

/** A served fog mask that explores a square of tiles around each wire point, fog elsewhere. */
function exploredAround(...points: [number, number][]): string {
  const tiles = Array<string>(TILES).fill('0')
  for (const [x, y] of points) {
    const cx = wireToTile(x)
    const cy = wireToTile(y)
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++)
        if (cx + dx >= 0 && cx + dx < ATLAS_TILES && cy + dy >= 0 && cy + dy < ATLAS_TILES)
          tiles[(cy + dy) * ATLAS_TILES + cx + dx] = '1'
  }
  return tiles.join('')
}

/** Mounts the map with the fog the backend would serve: fully explored unless a test says otherwise. */
function mountMap(
  props: Record<string, unknown> = {},
  options: { slots?: Record<string, string>; explored?: string } = {}
) {
  useMapStore().explored = decodeExploredMask(options.explored ?? '1'.repeat(TILES))
  return mount(WorldMap, {
    props: { locations: [], vaultMarkers: [], selectedMarkerId: null, ...props },
    global: { stubs: defaultStubs },
    ...(options.slots ? { slots: options.slots } : {}),
  })
}

const markerEls = (wrapper: VueWrapper) => wrapper.findAllComponents(MapMarkerStub)
const markerNames = (wrapper: VueWrapper) => markerEls(wrapper).map((m) => m.props('name'))
const markerNamed = (wrapper: VueWrapper, name: string) =>
  markerEls(wrapper).find((m) => m.props('name') === name)!
const explorerMarkers = (wrapper: VueWrapper) =>
  markerEls(wrapper).filter((m) => m.props('type') === 'explorer')
const explorerMarker = (wrapper: VueWrapper) => explorerMarkers(wrapper)[0]

/** A free-roam explorer whose last known position is on the map. */
function freeRoamTrack(overrides: Partial<ExplorerTrack> = {}): ExplorerTrack {
  return makeExplorerTrack({
    explorationId: 'expl-2',
    dwellerName: 'Bob',
    lastKnown: { coord_x: 42, coord_y: 43 },
    ...overrides,
  })
}

/** The current vault as a home-vault location, distinct from its player-vault row. */
function currentVault(
  overrides: Partial<WastelandLocationWithDwellers> = {}
): WastelandLocationWithDwellers {
  return {
    ...createLocations(1)[0],
    id: 'home-765',
    name: 'Vault 765',
    type: 'home_vault',
    vault_id: 'v-current',
    ...overrides,
  }
}

function ownedVault(overrides: Record<string, unknown> = {}) {
  return {
    vault_id: 'v-mine',
    number: 121,
    coord_x: 40,
    coord_y: 8,
    owner_username: 'alice',
    is_mine: true,
    ...overrides,
  }
}

function focusMarker(wrapper: VueWrapper, x: number, y: number, minZoom?: number) {
  const vm = wrapper.vm as unknown as {
    focusOnMarker: (x: number, y: number, minZoom?: number) => void
  }
  vm.focusOnMarker(x, y, minZoom)
  return wrapper.vm.$nextTick()
}

const zoomPastDeclutterThreshold = (wrapper: VueWrapper) => focusMarker(wrapper, 80, 80)

function createLocations(count: number): WastelandLocationWithDwellers[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `loc-${i}`,
    name: `Location ${i}`,
    normalized_name: `location ${i}`,
    type: (['origin', 'visited', 'discovery', 'home_vault'] as const)[i % 4],
    coord_x: 10 + i * 15,
    coord_y: 20 + i * 10,
    description: `Description for location ${i}`,
    vault_id: 'vault-1',
    exploration_id: null,
    created_at: null,
    dwellers: [
      { dweller_id: `dweller-${i}-a`, first_name: 'Ada', last_name: null, relation: 'visited' },
      { dweller_id: `dweller-${i}-b`, first_name: 'Bob', last_name: null, relation: 'visited' },
    ],
  }))
}

function createVaultMarkers(count: number): VaultMarkerRead[] {
  return Array.from({ length: count }, (_, i) => ({
    name: `Vault ${100 + i}`,
    coord_x: 30 + i * 10,
    coord_y: 40 + i * 5,
    type: 'vault' as const,
    description: 'Unexplored vault signal',
  }))
}

function makeExplorerTrack(overrides: Partial<ExplorerTrack> = {}): ExplorerTrack {
  return {
    explorationId: 'expl-1',
    dwellerId: 'dweller-1',
    dwellerName: '',
    partyNames: [],
    status: 'active',
    health: null,
    radiation: null,
    maxHealth: null,
    targetLocationId: null,
    lastKnown: null,
    ...overrides,
  }
}

/** A discovery route fixture whose points are `[x, y]` pairs. */
function makeRoute(id: string, points: [number, number][], is_active = true, freeRoam = false) {
  return {
    exploration_id: id,
    is_active,
    points: points.map(([coord_x, coord_y], index) => ({
      // Free-roam trails carry no location ids and are drawn as movement lines.
      location_id: freeRoam ? null : `loc-${index + 1}`,
      coord_x,
      coord_y,
      timestamp: `2026-01-01T0${index}:00:00Z`,
    })),
  }
}

function discoveryLocation(
  id: string,
  coord_x: number,
  coord_y: number,
  overrides: Partial<WastelandLocationWithDwellers> = {}
): WastelandLocationWithDwellers {
  return {
    id,
    name: `Discovery ${id}`,
    normalized_name: `discovery ${id}`,
    type: 'discovery',
    coord_x,
    coord_y,
    description: 'An uncharted signal',
    vault_id: 'vault-1',
    exploration_id: null,
    created_at: null,
    is_unlocked: true,
    dwellers: [],
    ...overrides,
  } as WastelandLocationWithDwellers
}

const home: WastelandLocationWithDwellers = {
  ...createLocations(1)[0],
  id: 'home',
  type: 'home_vault',
  coord_x: 112,
  coord_y: 48,
}

const repeatedVisitRoute = makeRoute('expl-1', [
  [20, 30],
  [20, 30],
])

describe('WorldMap', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.removeItem(VIEWED_LOCATIONS_STORAGE_KEY)
    vi.restoreAllMocks()
  })

  it('keeps quest travel in sync with each leg and requires server arrival before entry', async () => {
    const title = 'Wonders of Science'
    const quest = { id: 'q', title, is_visible: true, can_pack_supplies: true }
    const wrapper = mountMap({ locations: [home], quests: [quest] })
    const flag = () => markerNamed(wrapper, title)
    expect(flag().props('status')).toBe('Choose party')
    const now = Date.now()
    const start = new Date(now - 900_000).toISOString()
    const away = {
      ...quest,
      can_pack_supplies: false,
      started_at: start,
      duration_minutes: 60,
      dungeon_status: 'outbound',
    }
    await wrapper.setProps({ quests: [away], track: 'quest-q' })
    const x = () => explorerMarker(wrapper).props('x')
    const distance = flag().props('x') - home.coord_x
    expect(x()).toBeCloseTo(home.coord_x + distance * 0.25, 1)
    const viewX = Number(wrapper.get('.world-map-svg').attributes('viewBox')?.split(' ')[0])
    expect(viewX + 40).toBeCloseTo(x(), 1)
    await wrapper.setProps({ quests: [{ ...away, duration_minutes: 10 }] })
    expect(flag().props('status')).toBe('Confirming arrival')
    await wrapper.setProps({ quests: [{ ...away, dungeon_status: 'waiting' }] })
    expect(flag().props('pulse')).toBe(true)
    flag().vm.$emit('click')
    expect(wrapper.emitted('quest-click')).toEqual([['q']])
    const back = {
      ...away,
      dungeon_status: null,
      return_started_at: start,
      return_completes_at: new Date(now + 2700_000).toISOString(),
    }
    await wrapper.setProps({ quests: [back] })
    expect(x()).toBeCloseTo(home.coord_x + distance * 0.75, 1)
    await wrapper.setProps({
      quests: [
        { ...back, is_reward_ready: true },
        { ...quest, is_locked: true },
        { ...quest, is_completed: true },
      ],
    })
    expect(markerNames(wrapper)).not.toContain(title)
    wrapper.unmount()
  })

  describe('Marker rendering', () => {
    it('hides seeded vault signals until the area is explored', () => {
      const names = mountMap(
        { locations: createLocations(3), vaultMarkers: createVaultMarkers(4) },
        { explored: '0'.repeat(TILES) }
      )
        .findAllComponents(MapMarkerStub)
        .map((m) => m.props('name'))
      expect(names).not.toContain('Vault 100')
    })

    it('drops fog and reveals fog-gated markers when fogDisabled', async () => {
      const wrapper = mountMap({ vaultMarkers: createVaultMarkers(1), fogDisabled: true })
      expect(wrapper.findComponent({ name: 'FogLayer' }).exists()).toBe(false)

      await zoomPastDeclutterThreshold(wrapper)
      expect(markerEls(wrapper).some((m) => m.props('name') === 'Vault 100')).toBe(true)
    })

    it('should render only location markers when vaultMarkers is empty', async () => {
      const wrapper = mountMap({ locations: createLocations(5) })
      await zoomPastDeclutterThreshold(wrapper)

      expect(wrapper.findAll('.map-marker-stub')).toHaveLength(5)
    })

    it('renders place markers at the smaller body scale, which the glyph follows', async () => {
      const [location] = createLocations(1)
      const place = { ...location, type: 'visited' as const }
      // The home vault rides the same locations list, but it is the player's own
      // marker: it keeps its full body and only follows the place glyph scale.
      const homeMarkerLocation = {
        ...location,
        id: 'loc-home',
        name: 'Home Vault',
        type: 'home_vault' as const,
      }

      const wrapper = mountMap({
        locations: [place, homeMarkerLocation],
        vaultMarkers: createVaultMarkers(1),
        fogDisabled: true,
      })
      await zoomPastDeclutterThreshold(wrapper)

      const placeMarker = markerNamed(wrapper, place.name)
      const homeMarker = markerNamed(wrapper, homeMarkerLocation.name)
      const vaultMarker = markerNamed(wrapper, 'Vault 100')

      expect(placeMarker.props('iconScale')).toBeUndefined()
      expect(placeMarker.props('bodyScale')).toBe(PLACE_MARKER_BODY_SCALE)
      expect(homeMarker.props('bodyScale')).toBe(1)
      expect(vaultMarker.props('iconScale')).toBeUndefined()
      expect(vaultMarker.props('bodyScale')).toBe(PLACE_MARKER_BODY_SCALE)
    })

    it('renders a grouped location marker with its archetype icon and no canvas art', async () => {
      const store = useMapStore()
      store.placeGroups = [
        { key: 'gas_station', label: 'Gas Station', icon: 'mdi:gas-station' },
      ] as (typeof store.placeGroups)[number][]
      const [location] = createLocations(1)
      const grouped = { ...location, type: 'visited' as const, group_key: 'gas_station' }

      const wrapper = mountMap({ locations: [grouped] })
      await zoomPastDeclutterThreshold(wrapper)

      const marker = markerEls(wrapper)[0]
      expect(marker.props('icon')).toBe('mdi:gas-station')
      expect(marker.props('artSrc')).toBeNull()
    })

    it('prints places on the land, tinted by family only while map colours are on', async () => {
      const [location] = createLocations(1)
      const grouped = { ...location, type: 'visited' as const, group_key: 'gas_station' }
      const marker = async (groupColors: boolean) => {
        const wrapper = mountMap({ locations: [grouped], groupColors })
        await zoomPastDeclutterThreshold(wrapper)
        return markerEls(wrapper)[0]
      }

      expect((await marker(true)).props('printed')).toBe(true)
      expect((await marker(true)).props('color')).toBeTruthy()
      expect((await marker(false)).props('color')).toBeNull()
    })

    it('gives a place without an archetype an icon from its name, not its discovery state', async () => {
      const store = useMapStore()
      store.placeGroups = []
      const [location] = createLocations(1)
      const plain = { ...location, type: 'visited' as const, group_key: null, name: 'Raider Camp' }

      const wrapper = mountMap({ locations: [plain] })
      await zoomPastDeclutterThreshold(wrapper)

      expect(markerEls(wrapper)[0].props('icon')).toBe('mdi:tent')
    })

    it('forwards the place-group risk and difficulty to its location marker', async () => {
      const store = useMapStore()
      store.placeGroups = [
        {
          key: 'raider_camp',
          label: 'Raider Camp',
          icon: 'mdi:skull',
          risk: 'high',
          description: 'A fortified camp.',
          base_difficulty: 4,
        },
      ] as (typeof store.placeGroups)[number][]
      const [location] = createLocations(1)
      const grouped = { ...location, type: 'visited' as const, group_key: 'raider_camp' }

      const wrapper = mountMap({ locations: [grouped], fogDisabled: true })
      await zoomPastDeclutterThreshold(wrapper)
      const marker = markerEls(wrapper)[0]
      expect(marker.props('risk')).toBe('high')
      expect(marker.props('baseDifficulty')).toBe(4)
    })
  })

  describe('Discovery routes', () => {
    it('renders API-projected event routes, including repeated location visits', () => {
      const wrapper = mountMap({
        discoveryRoutes: [repeatedVisitRoute],
      })

      const d = wrapper.find('.discovery-route-line').attributes('d')!
      expect(d.startsWith('M 80 80')).toBe(true)
      expect(d).toContain('C ')
      expect(d.endsWith('20 30')).toBe(true)
    })

    it('anchors trails at the home vault coordinates', () => {
      const wrapper = mountMap({
        locations: [{ id: 'home-1', type: 'home_vault', coord_x: 50, coord_y: 50 } as never],
        discoveryRoutes: [repeatedVisitRoute],
      })

      const d = wrapper.find('.discovery-route-line').attributes('d')!
      expect(d.startsWith('M 50 50')).toBe(true)
      expect(d.endsWith('20 30')).toBe(true)
    })

    it('renders a dark casing path directly beneath the accent line per route', () => {
      const wrapper = mountMap({
        discoveryRoutes: [makeRoute('expl-1', [[20, 30]]), makeRoute('expl-2', [[30, 40]])],
      })

      expect(wrapper.findAll('.discovery-route-casing')).toHaveLength(2)
      expect(wrapper.findAll('.discovery-route-line')).toHaveLength(2)

      const groups = wrapper.findAll('g.discovery-route')
      expect(groups).toHaveLength(2)
      for (const group of groups) {
        const children = Array.from(group.element.children)
        expect(children[0]!.getAttribute('class')).toContain('discovery-route-casing')
        expect(children[1]!.getAttribute('class')).toContain('discovery-route-line')
        expect(children[0]!.getAttribute('d')).toBe(children[1]!.getAttribute('d'))
        expect(children[0]!.getAttribute('d')).toContain('C ')
      }
    })

    it('draws only active routes and fogs with the mask the backend served', () => {
      const served = exploredAround([70, 10])
      const wrapper = mountMap(
        {
          discoveryRoutes: [
            makeRoute('active-1', [[10, 10]]),
            makeRoute('done-1', [[70, 10]], false),
          ],
        },
        { explored: served }
      )

      const drawn = wrapper.findAll('.discovery-route-line')
      expect(drawn).toHaveLength(1)
      expect(drawn[0]!.attributes('d')).toContain('10 10')
      expect(drawn.some((line) => line.attributes('d')!.includes('70 10'))).toBe(false)

      const explored = wrapper.findComponent({ name: 'FogLayer' }).props('explored') as Uint8Array
      expect(Array.from(explored).join('')).toBe(served)
    })

    it('keeps the whole grid fogged until the map has served a mask', () => {
      const wrapper = mountMap({}, { explored: '' })
      const explored = wrapper.findComponent({ name: 'FogLayer' }).props('explored') as Uint8Array
      expect(explored).toHaveLength(TILES)
      expect(explored.every((tile) => tile === 0)).toBe(true)
    })
  })

  describe('Zoom declutter', () => {
    it('hides secondary location markers at overview zoom and reveals them when zoomed in', async () => {
      const wrapper = mountMap({ locations: createLocations(2) })
      expect(markerEls(wrapper)).toHaveLength(0)

      await zoomPastDeclutterThreshold(wrapper)

      expect(markerEls(wrapper)).toHaveLength(2)
    })

    it('keeps primary markers at overview zoom', () => {
      const types = mountMap({ locations: createLocations(4) })
        .findAllComponents(MapMarkerStub)
        .map((m) => m.props('type'))
      expect(types).toEqual(['discovery', 'home_vault'])
    })

    it('keeps selected and in-progress secondary markers visible at overview zoom', () => {
      const [selected, target] = createLocations(2)
      const markers = mountMap({
        locations: [selected, target],
        selectedMarkerId: `loc-${selected.id}`,
        explorerTracks: [makeExplorerTrack({ dwellerName: 'Ada', targetLocationId: target.id })],
      }).findAllComponents(MapMarkerStub)

      expect(markers).toHaveLength(2)
      expect(markers.find((m) => m.props('name') === selected.name)!.props('selected')).toBe(true)
      expect(markers.find((m) => m.props('name') === target.name)!.props('exploring')).toBe(true)
    })

    it('hides seeded vault signals at overview zoom and reveals them when zoomed in', async () => {
      const wrapper = mountMap({ vaultMarkers: createVaultMarkers(3), fogDisabled: true })

      const hintCount = () => markerEls(wrapper).length
      expect(hintCount()).toBe(0)

      await zoomPastDeclutterThreshold(wrapper)

      expect(hintCount()).toBe(3)
    })
  })

  describe('Discovery clustering', () => {
    it('collapses nearby discoveries into a single ×N badge', () => {
      const badges = mountMap({
        locations: [discoveryLocation('d-1', 20, 24), discoveryLocation('d-2', 30, 24)],
        fogDisabled: true,
      }).findAll('.map-cluster')
      expect(badges).toHaveLength(1)
      expect(badges[0].text()).toContain('×2')
      expect(badges[0].attributes('role')).toBe('button')
      expect(badges[0].attributes('aria-label')).toContain('2')
    })

    it('leaves discoveries in different cells as individual markers', () => {
      const wrapper = mountMap({
        locations: [discoveryLocation('d-1', 20, 24), discoveryLocation('d-2', 100, 100)],
        fogDisabled: true,
      })
      expect(wrapper.findAll('.map-cluster')).toHaveLength(0)
      expect(markerEls(wrapper)).toHaveLength(2)
    })

    it('never clusters locked discoveries away from their lock pins', () => {
      const wrapper = mountMap({
        locations: [
          discoveryLocation('d-1', 20, 24, { is_unlocked: false }),
          discoveryLocation('d-2', 30, 24, { is_unlocked: false }),
        ],
        fogDisabled: true,
      })
      expect(wrapper.findAll('.map-cluster')).toHaveLength(0)
      expect(markerEls(wrapper)).toHaveLength(2)
    })

    it('keeps a selected discovery pinned outside the cluster', () => {
      const wrapper = mountMap({
        locations: [
          discoveryLocation('d-1', 20, 24),
          discoveryLocation('d-2', 30, 24),
          discoveryLocation('d-3', 40, 24),
        ],
        selectedMarkerId: 'loc-d-3',
        fogDisabled: true,
      })

      expect(wrapper.find('.map-cluster').text()).toContain('×2')

      const markers = markerEls(wrapper)
      expect(markers).toHaveLength(1)
      expect(markers[0].props('selected')).toBe(true)
      expect(markers[0].props('name')).toBe('Discovery d-3')
    })

    it('zooms in and splits the cluster when the badge is clicked', async () => {
      const wrapper = mountMap({
        locations: [discoveryLocation('d-1', 20, 24), discoveryLocation('d-2', 30, 24)],
        fogDisabled: true,
      })
      expect(wrapper.find('.zoom-level').exists()).toBe(false)

      await wrapper.find('.map-cluster').trigger('click')
      await wrapper.vm.$nextTick()

      expect(wrapper.find('.zoom-level').text()).toContain('200%')
      expect(wrapper.findAll('.map-cluster')).toHaveLength(0)
      expect(markerEls(wrapper)).toHaveLength(2)
    })

    it('renders every discovery individually at max zoom instead of a badge', async () => {
      // Twelve coincident discoveries cannot all separate onto the max-zoom
      // grid after the anti-overlap spread, so a badge would persist with no
      // further zoom left for onClusterClick to split it.
      const wrapper = mountMap({
        locations: Array.from({ length: 12 }, (_, i) => discoveryLocation(`d-${i}`, 8, 8)),
        fogDisabled: true,
      })
      expect(wrapper.find('.map-cluster').exists()).toBe(true)

      await focusMarker(wrapper, 80, 80, MAX_ZOOM)

      expect(wrapper.find('.zoom-level').text()).toContain(`${Math.round(MAX_ZOOM * 100)}%`)
      expect(wrapper.findAll('.map-cluster')).toHaveLength(0)
      expect(markerEls(wrapper)).toHaveLength(12)
    })
  })

  describe('Initial home-vault focus', () => {
    it('opens on the active vault without selecting it or opening a modal', async () => {
      const wrapper = mountMap({ locations: [home] })
      await nextTick()

      expect(wrapper.get('svg').attributes('viewBox')).toBe('72 8 80 80')
      expect(wrapper.emitted('marker-click')).toBeUndefined()
      expect(wrapper.emitted('vault-info')).toBeUndefined()
      expect(wrapper.emitted('update:selectedMarkerId')).toBeUndefined()
    })

    it('focuses when the home marker arrives after mounting', async () => {
      const wrapper = mountMap()
      await wrapper.setProps({ locations: [home] })

      expect(wrapper.get('svg').attributes('viewBox')).toBe('72 8 80 80')
    })

    it('preserves user navigation on refresh and focuses a newly opened vault', async () => {
      const wrapper = mountMap({ locations: [home] })
      await nextTick()
      await wrapper.get('button[aria-label="Reset zoom"]').trigger('click')
      const navigatedView = wrapper.get('svg').attributes('viewBox')
      await wrapper.setProps({ locations: [{ ...home, name: 'Refreshed vault' }] })
      expect(wrapper.get('svg').attributes('viewBox')).toBe(navigatedView)

      await wrapper.setProps({
        locations: [{ ...home, id: 'other-home', vault_id: 'vault-2', coord_x: 48, coord_y: 112 }],
      })
      expect(wrapper.get('svg').attributes('viewBox')).toBe('8 72 80 80')
    })

    it.each([
      { width: 1200, height: 600, viewBox: '0 -20 80 80' },
      { width: 400, height: 800, viewBox: '-20 0 80 80' },
    ])(
      'keeps an edge vault visible in a $width × $height pane',
      async ({ width, height, viewBox }) => {
        vi.spyOn(SVGElement.prototype, 'getBoundingClientRect').mockReturnValue({
          width,
          height,
        } as DOMRect)
        const wrapper = mountMap({ locations: [{ ...home, coord_x: 16, coord_y: 16 }] })
        await nextTick()

        expect(wrapper.get('svg').attributes('viewBox')).toBe(viewBox)
      }
    )
  })

  describe('Marker click emission', () => {
    it('opens a seeded vault signal record', async () => {
      const wrapper = mountMap({
        vaultMarkers: createVaultMarkers(1),
        fogDisabled: true,
      })
      await zoomPastDeclutterThreshold(wrapper)

      const signal = markerNamed(wrapper, 'Vault 100')

      expect(signal.props('interactive')).toBe(true)

      await signal.trigger('click')
      expect(wrapper.emitted('marker-click')![0][0]).toEqual({
        kind: 'vault',
        data: createVaultMarkers(1)[0],
      })
    })

    it('opens a found player vault with its owner', async () => {
      const [base] = createLocations(1)
      const homeLocation = {
        ...base,
        id: 'home',
        type: 'home_vault' as const,
        coord_x: 50,
        coord_y: 50,
      }
      const foreign = {
        vault_id: 'v-other',
        number: 200,
        coord_x: 52,
        coord_y: 52,
        owner_username: 'alice',
        is_mine: false,
      }
      const wrapper = mountMap({ locations: [homeLocation], playerVaults: [foreign] })
      await zoomPastDeclutterThreshold(wrapper)

      const marker = markerNamed(wrapper, 'Vault 200')

      expect(marker.props('interactive')).toBe(true)

      await marker.trigger('click')
      expect(wrapper.emitted('player-vault-info')).toEqual([[foreign]])
      expect(wrapper.emitted('marker-click')).toBeUndefined()
    })
  })

  it('centres a linked explorer once after data arrives without snapping back during polling', async () => {
    const wrapper = mountMap({ locations: [home], track: 'explorer-expl-2' })
    await wrapper.setProps({ explorerTracks: [freeRoamTrack()] })
    expect(wrapper.get('.world-map-svg').attributes('viewBox')).toBe('2 3 80 80')
    await wrapper.setProps({
      explorerTracks: [freeRoamTrack({ lastKnown: { coord_x: 90, coord_y: 85 } })],
    })
    expect(wrapper.get('.world-map-svg').attributes('viewBox')).toBe('2 3 80 80')
    wrapper.unmount()
  })

  it('jumps to a party at its current position and omits tracks with no position', async () => {
    const track = freeRoamTrack({
      status: 'returning',
      partyNames: ['Bob', 'Ada'],
      targetLocationId: 'outpost',
    })
    const wrapper = mountMap({ explorerTracks: [track, makeExplorerTrack()] })
    const menu = wrapper.getComponent(Select)
    menu.vm.$emit('update:modelValue', 'explorer-expl-2')
    await nextTick()
    expect(wrapper.get('.world-map-svg').attributes('viewBox')).toBe('2 3 80 80')
    expect(wrapper.emitted('update:selectedMarkerId')).toEqual([['explorer-expl-2']])
    expect(wrapper.emitted('party-click')).toBeUndefined()
    await wrapper.setProps({
      explorerTracks: [track, freeRoamTrack({ explorationId: 'other', dwellerName: 'Eve' })],
    })
    menu.vm.$emit('update:modelValue', 'explorer-expl-2')
    await nextTick()
    const chooser = wrapper.get('[aria-label="Nearby explorers and parties"]')
    expect(chooser.text()).toContain('Bob, Ada')
    expect(chooser.text()).not.toContain('Eve')
    await wrapper.setProps({ explorerTracks: [makeExplorerTrack()] })
    expect(wrapper.findComponent(Select).exists()).toBe(false)
  })

  it('only offers known unfinished locations matching the current filters and uncleared sites', async () => {
    const locations = createLocations(3).map((loc, i) => ({
      ...loc,
      is_unlocked: i !== 1,
      clear_state: { clearable: true, cleared: i === 2 },
    }))
    const wrapper = mountMap({
      locations,
      expeditionSites: [createSite(), createSite({ id: 'done', cleared: true })],
    })
    const ids = () => wrapper.findAllComponents(SelectItem).map((item) => item.props('value'))
    await wrapper.get('[aria-label="Jump to map marker"]').trigger('keydown', { key: 'Enter' })
    expect(ids()).toEqual(['loc-loc-0', 'site-site-1'])
    await wrapper.setProps({ siteTypeFilter: 'military' })
    expect(ids()).toEqual(['site-site-1'])
  })

  it("draws other players' vaults as vaults, flagging only the raidable one", async () => {
    const raidable = ownedVault({
      is_mine: false,
      vault_id: 'r',
      number: 88,
      coord_x: 22,
      coord_y: 22,
      raidable: true,
    })
    const shielded = ownedVault({
      is_mine: false,
      vault_id: 's',
      number: 89,
      coord_x: 24,
      coord_y: 24,
    })
    const wrapper = mountMap(
      {
        locations: [currentVault({ coord_x: 20, coord_y: 20 })],
        playerVaults: [raidable, shielded],
        raidsEnabled: true,
      },
      { explored: exploredAround([20, 20]) }
    )
    await zoomPastDeclutterThreshold(wrapper)

    const vault = (name: string) => markerNamed(wrapper, name)
    expect(vault('Vault 88').props('icon')).toBe('mdi:cog')
    expect(vault('Vault 89').props('icon')).toBe('mdi:cog')
    expect(vault('Vault 88').props('raidable')).toBe(true)
    expect(vault('Vault 89').props('raidable')).toBe(false)
  })

  it('keeps hidden vaults out of the index and routes while allowing a discovered target to be located', async () => {
    const near = ownedVault({
      is_mine: false,
      vault_id: 'near',
      coord_x: 22,
      coord_y: 22,
      raidable: true,
    })
    const far = ownedVault({ is_mine: false, vault_id: 'far', coord_x: 140, coord_y: 140 })
    const travelling = [near, far].map(({ vault_id }) => ({
      raid_id: vault_id,
      target_vault_id: vault_id,
      incoming: true,
      status: 'TRAVELLING',
      created_at: '2026-01-01T00:00:00Z',
      resolves_at: '2026-01-01T00:30:00Z',
    }))
    const wrapper = mountMap(
      {
        locations: [currentVault({ coord_x: 20, coord_y: 20 })],
        playerVaults: [near, far, ownedVault()],
        travelling,
        raidsEnabled: true,
      },
      { explored: exploredAround([20, 20]) }
    )
    const panel = wrapper.getComponent(MarkerListPanelStub)
    expect(panel.props('playerVaults')).toEqual([near])
    await wrapper.get('[aria-label="Jump to map marker"]').trigger('keydown', { key: 'Enter' })
    expect(wrapper.findAllComponents(SelectItem).map((item) => item.props('value'))).toEqual([
      'pv-near',
    ])
    expect(wrapper.findAll('.raid-route')).toHaveLength(1)
    expect(wrapper.get('.raid-route').attributes('transform')).toContain('translate(22 22)')
    panel.vm.$emit('vault-select', near)
    expect(wrapper.emitted('player-vault-info')).toEqual([[near]])
    await wrapper.setProps({ raidsEnabled: false })
    expect(wrapper.find('.raid-route').exists()).toBe(false)
    expect(panel.props('playerVaults')).toBeUndefined()
    expect(wrapper.findComponent(Select).exists()).toBe(false)
  })

  it('keeps the empty map accessible and shows the zoom percentage only after zooming', async () => {
    const wrapper = mountMap()
    const svg = wrapper.get('svg')
    expect(svg.attributes('viewBox')).toBe('0 0 160 160')
    expect(svg.attributes('role')).toBeUndefined()
    expect(svg.attributes('aria-label')).toBeUndefined()
    expect(wrapper.findAll('line.grid-line')).toHaveLength(0)
    expect(markerEls(wrapper)).toHaveLength(0)
    expect(wrapper.emitted('marker-click')).toBeUndefined()
    expect(wrapper.find('.zoom-controls').findAllComponents(ButtonStub)).toHaveLength(3)
    expect(wrapper.find('[role="group"]').attributes('aria-label')).toBe('Map zoom controls')
    expect(wrapper.find('.zoom-level').exists()).toBe(false)

    ;(wrapper.vm as unknown as { zoomIn: () => void }).zoomIn()
    await wrapper.vm.$nextTick()

    expect(wrapper.find('.zoom-level').exists()).toBe(true)
    expect(wrapper.find('.zoom-level').text()).toContain('%')
  })

  describe('Selected marker wiring', () => {
    it('selects only the clicked location and emits its data and selection ID', async () => {
      const locations = createLocations(3)
      const wrapper = mountMap({ locations })
      await zoomPastDeclutterThreshold(wrapper)
      const selected = () => markerEls(wrapper).map((m) => m.props('selected'))
      expect(selected()).toEqual([false, false, false])
      await markerEls(wrapper)[0].trigger('click')
      expect(wrapper.emitted('marker-click')).toEqual([[{ kind: 'location', data: locations[0] }]])
      const id = `loc-${locations[0].id}`
      expect(wrapper.emitted('update:selectedMarkerId')).toEqual([[id]])
      await wrapper.setProps({ selectedMarkerId: id })
      expect(selected()).toEqual([true, false, false])
    })

    it('does not render the current vault twice (home marker + owned vault)', async () => {
      const homeLocation = currentVault()
      const wrapper = mountMap({
        locations: [homeLocation],
        playerVaults: [
          ownedVault({
            vault_id: 'v-current',
            number: 765,
            coord_x: homeLocation.coord_x,
            coord_y: homeLocation.coord_y,
          }),
          ownedVault({ vault_id: 'v-other', number: 777, coord_x: 90, coord_y: 60 }),
        ],
        fogDisabled: true,
      })
      const markers = markerEls(wrapper)

      const vault765 = markers.filter((m) => m.props('name') === 'Vault 765')
      expect(vault765).toHaveLength(1)
      expect(vault765[0].props('label')).not.toBe('Your Vault')
      expect(markers.some((m) => m.props('name') === 'Vault 777')).toBe(true)

      // The Home shape marks the vault you are standing in. An alt vault you own
      // keeps the plain disc, so owning many never buries the one that matters.
      expect(markers.find((m) => m.props('name') === 'Vault 765')!.props('shape')).toBe('hexagon')
      expect(markers.find((m) => m.props('name') === 'Vault 777')!.props('shape')).toBeNull()

      // The surviving marker is the home-vault location; clicking it must open
      // the summary panel for the current vault, not the generic details modal.
      await vault765[0].trigger('click')

      expect(wrapper.emitted('vault-info')).toEqual([['v-current']])
      expect(wrapper.emitted('marker-click')).toBeUndefined()
    })

    it('suppresses map clicks after dragging but keeps panel selections working', async () => {
      const homeLocation = currentVault()
      const mine = ownedVault()
      const locations = createLocations(1)
      const wrapper = mountMap({ locations: [homeLocation, ...locations], playerVaults: [mine] })

      const vm = wrapper.vm as unknown as Record<string, unknown> & { hasDragMoved: boolean }
      vm.hasDragMoved = true
      ;(vm.onLocationMarkerClick as (arg: unknown) => void)(homeLocation)
      ;(vm.onOwnVaultClick as (arg: unknown) => void)(mine)
      ;(vm.onLocationClick as (arg: unknown) => void)(locations[0])
      await wrapper.vm.$nextTick()

      expect(wrapper.emitted('vault-info')).toBeUndefined()
      expect(wrapper.emitted('marker-click')).toBeUndefined()

      const selection = { kind: 'location', data: locations[0] }
      wrapper.getComponent(MarkerListPanelStub).vm.$emit('marker-select', selection)
      expect(wrapper.emitted('marker-click')).toEqual([[selection]])
    })
  })

  describe('Unseen discovery wiring', () => {
    it('passes unseen=true to an unlocked discovery the player has not viewed', () => {
      const markers = mountMap({
        locations: [discoveryLocation('loc-1', 10, 20)],
      }).findAllComponents(MapMarkerStub)
      expect(markers).toHaveLength(1)
      expect(markers[0].props('unseen')).toBe(true)
    })

    it('should pass unseen=false once the discovery has been viewed', async () => {
      const wrapper = mountMap({ locations: [discoveryLocation('loc-1', 10, 20)] })
      expect(markerEls(wrapper)[0].props('unseen')).toBe(true)

      useMapStore().markLocationViewed('vault-1', 'loc-1')
      await wrapper.vm.$nextTick()

      expect(markerEls(wrapper)[0].props('unseen')).toBe(false)
    })

    it('hides a locked discovery in the fog until its area is explored', () => {
      const wrapper = mountMap(
        { locations: [discoveryLocation('loc-1', 10, 20, { is_unlocked: false })] },
        { explored: '0'.repeat(TILES) }
      )
      expect(markerEls(wrapper)).toHaveLength(0)
    })

    it('reveals buildings for discovered places independently of marker filters', async () => {
      const wrapper = mountMap({
        locations: [
          discoveryLocation('known', 30, 40),
          discoveryLocation('hint', 10, 20, { is_unlocked: false }),
        ],
      })
      const terrain = wrapper.getComponent(AtlasTerrainStub)
      expect(terrain.props('known')).toEqual([{ x: 30, y: 40 }])
      await wrapper.setProps({ matchingLocationIds: [] })
      expect(terrain.props('known')).toEqual([{ x: 30, y: 40 }])
    })

    it('shows a locked discovery as a hint pin once its area is explored', () => {
      const locked = discoveryLocation('loc-1', 10, 20, { is_unlocked: false })
      const revealed = {
        ...discoveryLocation('loc-2', 10, 20),
        coord_x: locked.coord_x,
        coord_y: locked.coord_y,
      }
      const hint = mountMap({ locations: [locked, revealed] })
        .findAllComponents(MapMarkerStub)
        .find((marker) => marker.props('is_unlocked') === false)
      expect(hint!.props('unseen')).toBe(false)
    })

    it('should pass unseen=false to non-discovery locations', async () => {
      const locations = [
        discoveryLocation('loc-1', 10, 20, {
          type: 'visited' as const,
          dwellers: [
            { dweller_id: 'd-1', first_name: 'A', last_name: null, relation: 'visited' },
            { dweller_id: 'd-2', first_name: 'B', last_name: null, relation: 'visited' },
          ],
        }),
      ]
      const wrapper = mountMap({ locations })
      await zoomPastDeclutterThreshold(wrapper)

      expect(markerEls(wrapper)[0].props('unseen')).toBe(false)
    })
  })

  describe('Marker list panel integration', () => {
    it('keeps filter controls above the map instead of inside the index', () => {
      const wrapper = mountMap(
        { locations: createLocations(2) },
        { slots: { filters: '<div class="filter-probe">Filters</div>' } }
      )
      expect(wrapper.find('.map-controls-row .filter-probe').exists()).toBe(true)
      expect(wrapper.findComponent(MarkerListPanelStub).find('.filter-probe').exists()).toBe(false)
    })

    it('offers to clear filters when they hide every non-home place', async () => {
      const base = createLocations(1)[0]
      const wrapper = mountMap({
        locations: [
          { ...base, id: 'home', type: 'home_vault' as const },
          { ...base, id: 'depot', type: 'discovery' as const, group_key: 'military' },
        ],
        siteTypeFilter: 'research',
      })

      const banner = wrapper.get('.map-filter-empty')
      expect(banner.text()).toContain('No other places match these filters.')
      await banner.get('button').trigger('click')
      expect(wrapper.emitted('clear-filters')).toHaveLength(1)
    })

    it('keeps the callout hidden while filters still leave another place', () => {
      const base = createLocations(1)[0]
      const wrapper = mountMap({
        locations: [
          { ...base, id: 'home', type: 'home_vault' as const },
          { ...base, id: 'depot', type: 'discovery' as const, group_key: 'military' },
        ],
        siteTypeFilter: 'military',
      })
      expect(wrapper.find('.map-filter-empty').exists()).toBe(false)
    })

    it('keeps the undocked index outside the canvas and omits unrelated vault signals', () => {
      const locations = createLocations(2)
      const wrapper = mountMap({ locations, vaultMarkers: createVaultMarkers(1) })
      const panel = wrapper.getComponent(MarkerListPanelStub)
      expect(panel.props('locations')).toEqual(locations)
      expect(panel.props('vaultMarkers')).toEqual([])
      expect(panel.props('docked')).toBeFalsy()
      expect(wrapper.find('.world-map-container').findComponent(MarkerListPanelStub).exists()).toBe(
        false
      )
    })

    it('filters ready locations in the map and index without hiding the home vault', async () => {
      const locations = [
        { ...createLocations(1)[0], id: 'home', type: 'home_vault' as const },
        { ...createLocations(1)[0], id: 'ready', type: 'visited' as const, dwellers: [] },
        { ...createLocations(1)[0], id: 'other', type: 'visited' as const },
        { ...createLocations(1)[0], id: 'locked', is_unlocked: false },
      ]
      const wrapper = mountMap({ locations, matchingLocationIds: ['ready', 'locked'] })
      expect(markerEls(wrapper)).toHaveLength(2)
      expect(
        wrapper
          .findComponent(MarkerListPanelStub)
          .props('locations')
          .map((loc: WastelandLocationWithDwellers) => loc.id)
      ).toEqual(['home', 'ready'])
      await wrapper.setProps({ matchingLocationIds: [] })
      expect(markerEls(wrapper)).toHaveLength(1)
    })

    it('emits marker-click and selects when the panel emits marker-select', async () => {
      const locations = createLocations(2)
      const wrapper = mountMap({ locations })

      await wrapper
        .findComponent(MarkerListPanelStub)
        .vm.$emit('marker-select', { kind: 'location', data: locations[0] })
      await wrapper.vm.$nextTick()

      expect(wrapper.emitted('marker-click')![0][0]).toEqual({
        kind: 'location',
        data: locations[0],
      })
      expect(wrapper.emitted('update:selectedMarkerId')).toBeTruthy()
      await wrapper.setProps({ selectedMarkerId: `loc-${locations[0].id}` })

      const markers = markerEls(wrapper)
      expect(markers[0].props('selected')).toBe(true)
      expect(markers[1].props('selected')).toBe(false)
    })
  })

  describe('Touch interaction', () => {
    async function mountZoomed() {
      const wrapper = mount(WorldMap, {
        props: { locations: [], vaultMarkers: [], selectedMarkerId: null },
        global: { stubs: defaultStubs },
        attachTo: document.body,
      })
      await focusMarker(wrapper, 80, 80)
      const svg = wrapper.find('.world-map-svg')
      vi.spyOn(svg.element, 'getBoundingClientRect').mockReturnValue({
        left: 0,
        top: 0,
        width: 400,
        height: 400,
        right: 400,
        bottom: 400,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      } as DOMRect)
      return { wrapper, container: wrapper.find('.world-map-container'), svg }
    }

    it('should neutralize browser gestures on the container', () => {
      expect(mountMap().find('.world-map-container').classes()).toContain('touch-none')
    })

    it('should pan with a single finger when zoomed', async () => {
      const { wrapper, container, svg } = await mountZoomed()
      expect(svg.attributes('viewBox')).toBe('40 40 80 80')

      await container.trigger('touchstart', { touches: [{ clientX: 200, clientY: 200 }] })
      expect(container.classes()).toContain('is-dragging')

      await container.trigger('touchmove', { touches: [{ clientX: 220, clientY: 200 }] })
      expect(svg.attributes('viewBox')).toBe('36 40 80 80')

      await container.trigger('touchend', { touches: [] })
      expect(container.classes()).not.toContain('is-dragging')
      wrapper.unmount()
    })

    it('should zoom out on a pinch-in with two fingers', async () => {
      const { wrapper, container, svg } = await mountZoomed()

      await container.trigger('touchstart', {
        touches: [
          { clientX: 50, clientY: 200 },
          { clientX: 350, clientY: 200 },
        ],
      })
      await container.trigger('touchmove', {
        touches: [
          { clientX: 150, clientY: 200 },
          { clientX: 250, clientY: 200 },
        ],
      })

      expect(svg.attributes('viewBox')).toBe('0 0 160 160')
      wrapper.unmount()
    })
  })

  describe('Visibility filter (locked hints + single-dweller visited)', () => {
    function fixture() {
      const visited = createLocations(1)[0]
      const singleVisited: WastelandLocationWithDwellers = {
        ...visited,
        type: 'visited',
        dwellers: [{ dweller_id: 'd-1', first_name: 'Solo', last_name: null, relation: 'visited' }],
      }
      const multiVisited: WastelandLocationWithDwellers = {
        ...visited,
        id: 'loc-multi',
        name: 'Multi Visited',
        type: 'visited',
        dwellers: [
          { dweller_id: 'd-1', first_name: 'A', last_name: null, relation: 'visited' },
          { dweller_id: 'd-2', first_name: 'B', last_name: null, relation: 'visited' },
        ],
      }
      const origin: WastelandLocationWithDwellers = {
        ...visited,
        id: 'loc-origin',
        name: 'Origin Place',
        type: 'origin',
      }
      const unknown: WastelandLocationWithDwellers = {
        ...visited,
        id: 'loc-unknown',
        name: 'Unidentified Signal',
        type: 'discovery',
        is_unlocked: false,
      }
      return { singleVisited, multiVisited, origin, unknown }
    }

    it('renders a locked place as a dimmed hint pin while keeping the index known-only', async () => {
      const { singleVisited, multiVisited, origin, unknown } = fixture()

      const wrapper = mountMap({ locations: [singleVisited, multiVisited, origin, unknown] })
      await zoomPastDeclutterThreshold(wrapper)

      // The locked discovery still renders as a hint; the single visited
      // marker is decluttered.
      expect(wrapper.findAll('.map-marker-stub')).toHaveLength(3)

      const hint = markerNamed(wrapper, 'Unidentified Signal')
      expect(hint!.props('is_unlocked')).toBe(false)

      // The index only receives locations whose names are known to the vault.
      const panel = wrapper.findComponent(MarkerListPanelStub)
      expect(panel.props('locations')).toHaveLength(3)
      expect(panel.props('locations')).not.toContain(unknown)
    })

    it('always renders the home vault even when it is not unlocked', () => {
      const { unknown } = fixture()
      const homeLocation: WastelandLocationWithDwellers = {
        ...unknown,
        id: 'home-1',
        name: 'Vault 121',
        type: 'home_vault',
        is_unlocked: false,
        coord_x: 80,
        coord_y: 80,
      }

      const homeMarker = mountMap({ locations: [homeLocation, unknown] })
        .findAllComponents(MapMarkerStub)
        .find((m) => m.props('type') === 'home_vault')
      expect(homeMarker!.props('name')).toBe('Vault 121')
    })
  })

  describe('Site-type filter', () => {
    function siteLocation(
      id: string,
      name: string,
      group_key: string | null,
      overrides: Partial<WastelandLocationWithDwellers> = {}
    ): WastelandLocationWithDwellers {
      return {
        ...createLocations(1)[0],
        id,
        name,
        type: 'discovery',
        coord_x: 20,
        coord_y: 20,
        is_unlocked: true,
        group_key,
        dwellers: [],
        ...overrides,
      } as WastelandLocationWithDwellers
    }

    it('renders only locations whose group matches the filter', () => {
      const names = markerNames(
        mountMap({
          locations: [
            siteLocation('g1', 'Gas Stop', 'gas_station'),
            siteLocation('m1', 'Army Base', 'military', { coord_x: 60, coord_y: 60 }),
            siteLocation('g2', 'Second Gas Stop', 'gas_station', { coord_x: 100, coord_y: 100 }),
          ],
          fogDisabled: true,
          siteTypeFilter: 'gas_station',
        })
      )
      expect(names).toContain('Gas Stop')
      expect(names).toContain('Second Gas Stop')
      expect(names).not.toContain('Army Base')
    })

    it('shows every location when the filter is null', () => {
      const names = markerNames(
        mountMap({
          locations: [
            siteLocation('g1', 'Gas Stop', 'gas_station'),
            siteLocation('m1', 'Army Base', 'military', { coord_x: 60, coord_y: 60 }),
          ],
          fogDisabled: true,
          siteTypeFilter: null,
        })
      )
      expect(names).toContain('Gas Stop')
      expect(names).toContain('Army Base')
    })

    it('keeps the home vault and non-place marker families unfiltered', () => {
      const homeLocation = siteLocation('h1', 'Vault 121', null, {
        type: 'home_vault',
        coord_x: 80,
        coord_y: 80,
      })
      const track = makeExplorerTrack({
        explorationId: 'expl-1',
        dwellerName: 'Bob',
        lastKnown: { coord_x: 42, coord_y: 43 },
      })
      const wrapper = mountMap({
        locations: [
          homeLocation,
          siteLocation('g1', 'Gas Stop', 'gas_station'),
          siteLocation('m1', 'Army Base', 'military'),
        ],
        fogDisabled: true,
        siteTypeFilter: 'gas_station',
        expeditionSites: [createSite()],
        explorerTracks: [track],
      })

      const types = markerEls(wrapper).map((m) => m.props('type'))
      expect(types).toContain('home_vault')
      expect(types).toContain('expedition_site')
      expect(types).toContain('explorer')
      expect(markerNames(wrapper)).toContain('Gas Stop')
      expect(markerNames(wrapper)).not.toContain('Army Base')
    })

    it('forwards the filter to the index without coupling the state key', () => {
      const wrapper = mountMap({
        locations: [siteLocation('g1', 'Gas Stop', 'gas_station')],
        fogDisabled: true,
        siteTypeFilter: 'gas_station',
      })
      expect(wrapper.findComponent(MarkerListPanelStub).props('siteTypeFilter')).toBe('gas_station')
      expect(wrapper.findComponent({ name: 'MapLegend' }).props('siteTypeFilter')).toBeUndefined()
    })
  })

  describe('Expedition site markers', () => {
    it('lists both sites and emits the clicked site from the map', async () => {
      const sites = [createSite(), createSite({ id: 'site-2', name: 'Crater Store' })]
      const wrapper = mountMap({ expeditionSites: sites })
      expect(wrapper.getComponent(MarkerListPanelStub).props('expeditionSites')).toEqual(sites)
      const siteMarkers = wrapper
        .findAllComponents(MapMarkerStub)
        .filter((m) => m.props('type') === 'expedition_site')
      expect(siteMarkers).toHaveLength(2)
      expect(siteMarkers[0].props('name')).toBe('Red Rocket Gas Station')
      expect(siteMarkers[0].props('icon')).toBe('mdi:map-marker-star')
      expect(siteMarkers[0].props('artSrc')).toBeNull()
      await siteMarkers[1].trigger('click')
      expect(wrapper.emitted('marker-click')).toEqual([[{ kind: 'site', data: sites[1] }]])
    })

    it.each([
      ['a ready site', {}, false, ['READY · LVL 5 · 3 ROOMS']],
      [
        'a cooling-down site',
        { cleared: true, block_reason: 'cooldown', cooldown_remaining_seconds: 3600 },
        true,
        ['CLEARED', 'COOLDOWN 1h 0m remaining'],
      ],
      [
        'a cooldown-only site that was not cleared',
        { cleared: false, block_reason: 'cooldown', cooldown_remaining_seconds: 3600 },
        false,
        ['READY · LVL 5 · 3 ROOMS'],
      ],
      [
        'a site with an open run',
        { block_reason: 'open' },
        false,
        ['IN PROGRESS · LVL 5 · 3 ROOMS'],
      ],
    ])('passes cleared + status for %s', (_, overrides, cleared, statuses) => {
      const site = mountMap({
        expeditionSites: [createSite(overrides as Partial<ExpeditionSiteMarkerRead>)],
      }).findAllComponents(MapMarkerStub)[0]
      expect(site.props('cleared')).toBe(cleared)
      for (const status of statuses) expect(site.props('status')).toContain(status)
      if (!cleared) expect(site.props('status')).not.toContain('CLEARED')
    })
  })

  describe('Explorer tracking', () => {
    it('groups overlapping departures and lets each explorer or party be selected', async () => {
      const tracks = [
        makeExplorerTrack({
          explorationId: 'a',
          dwellerName: 'Ada',
          lastKnown: { coord_x: 79, coord_y: 80 },
        }),
        makeExplorerTrack({
          explorationId: 'b',
          dwellerName: 'Bob',
          partyNames: ['Bob', 'Bea'],
          targetLocationId: 'site',
          lastKnown: { coord_x: 81, coord_y: 80 },
        }),
      ]
      const wrapper = mountMap({ explorerTracks: tracks })
      expect(markerEls(wrapper).filter((m) => m.props('type') === 'explorer')).toHaveLength(0)
      const group = wrapper.find('[aria-label="Choose from 2 nearby explorers or parties"]')
      await group.trigger('keydown', { key: 'Enter' })
      const roster = wrapper.find('[aria-label="Nearby explorers and parties"]')
      expect(roster.text()).toContain('Ada')
      expect(roster.text()).toContain('Bob, Bea')
      await roster
        .findAll('button')
        .find((b) => b.text().includes('Ada'))!
        .trigger('click')
      expect(wrapper.emitted('dweller-click')![0][0]).toMatchObject({ track: tracks[0] })
      await group.trigger('click')
      await wrapper
        .find('[aria-label="Nearby explorers and parties"]')
        .findAll('button')
        .find((b) => b.text().includes('Bob, Bea'))!
        .trigger('click')
      expect(wrapper.emitted('party-click')![0]).toEqual(['b'])
      await wrapper.setProps({ explorerTracks: [tracks[0]] })
      const marker = wrapper
        .findAllComponents(MapMarkerStub)
        .find((m) => m.props('type') === 'explorer')!
      expect(marker.props('x')).toBe(79)
      expect(marker.props('scale')).toBe(0.65)
    })

    it.each([
      ['the dweller name', { dwellerName: 'Ada', partyNames: ['Ada'] }, 'Exploring — Ada'],
      [
        'the whole dispatch party',
        {
          dwellerName: 'Stephanie Boyd',
          partyNames: ['Stephanie Boyd', 'Cooper Howard'],
        },
        'Exploring — Stephanie Boyd, Cooper Howard',
      ],
      ['a solo anchor', { dwellerName: 'Ada', partyNames: ['Ada'] }, 'Exploring — Ada'],
      ['a missing name', { dwellerName: '' }, 'Dispatching'],
    ])('marks the dispatched target as exploring with %s', (_, overrides, status) => {
      const locations = createLocations(1)
      const marker = mountMap({
        locations,
        explorerTracks: [makeExplorerTrack({ targetLocationId: locations[0].id, ...overrides })],
      }).findAllComponents(MapMarkerStub)[0]
      expect(marker.props('exploring')).toBe(true)
      expect(marker.props('status')).toBe(status)
    })

    it('leaves a free-roam explorer marker status on the anchor alone', () => {
      const explorer = explorerMarker(
        mountMap({ explorerTracks: [freeRoamTrack({ partyNames: ['Bob', 'Ann'] })] })
      )
      expect(explorer!.props('status')).toBe('Last known — Bob')
    })

    it.each(['active', 'returning'] as const)(
      'renders a moving dispatched party while %s',
      async (status) => {
        const track = makeExplorerTrack({
          status,
          targetLocationId: 'target',
          lastKnown: { coord_x: 42, coord_y: 43 },
          partyNames: ['Ada', 'Bob'],
        })
        const wrapper = mountMap({ explorerTracks: [track] })
        const party = wrapper
          .findAllComponents(MapMarkerStub)
          .find((m) => m.props('type') === 'explorer')!
        expect(party.props('x')).toBe(42)
        expect(party.props('y')).toBe(43)
        expect(party.props('icon')).toBe('mdi:account-group')
        expect(party.props('artSrc')).toBeNull()
        await party.trigger('click')
        expect(wrapper.emitted('party-click')![0]).toEqual([track.explorationId])
      }
    )

    it('renders an interactive last-known marker for a free-roam explorer', () => {
      const explorer = explorerMarker(mountMap({ explorerTracks: [freeRoamTrack()] }))
      expect(explorer!.props('x')).toBe(42)
      expect(explorer!.props('y')).toBe(43)
      expect(explorer!.props('interactive')).toBe(true)
      expect(explorer!.props('status')).toBe('Last known — Bob')
    })

    it('emits dweller-click with the screen anchor when a free-roam explorer is clicked', async () => {
      const track = makeExplorerTrack({
        explorationId: 'expl-2',
        dwellerName: 'Bob',
        lastKnown: { coord_x: 42, coord_y: 43 },
      })
      const wrapper = mountMap({ explorerTracks: [track] })
      const explorer = explorerMarker(wrapper)
      await explorer!.trigger('click', { clientX: 120, clientY: 80 })

      expect(wrapper.emitted('dweller-click')![0][0]).toEqual({ track, x: 120, y: 80 })
    })

    it('renders no explorer marker when a free-roam run has no trail yet', () => {
      const explorerRun = mountMap({
        explorerTracks: [makeExplorerTrack({ explorationId: 'expl-2', dwellerName: 'Bob' })],
      })
      expect(explorerMarkers(explorerRun)).toHaveLength(0)
    })

    it.each([
      ['an absolute thumbnail', 'https://cdn.example/bob.png', 'https://cdn.example/bob.png'],
      ['a backend-static thumbnail', '/static/portraits/bob.png', '/static/portraits/bob.png'],
      ['no thumbnail', null, null],
    ])('forwards %s as artSrc', (_, thumbnail, artSrc) => {
      const explorer = explorerMarker(
        mountMap({ explorerTracks: [freeRoamTrack({ dwellerThumbnailUrl: thumbnail })] })
      )
      expect(explorer!.props('artSrc')).toBe(artSrc)
      if (thumbnail === null) expect(explorer!.props('icon')).toBe('mdi:account')
    })

    it('rotates the heading chevron along the free-roam trail', () => {
      const chevron = mountMap({
        explorerTracks: [freeRoamTrack()],
        discoveryRoutes: [
          makeRoute(
            'expl-2',
            [
              [0, 10],
              [10, 10],
            ],
            true,
            true
          ),
        ],
      }).find('.explorer-heading')
      expect(chevron.exists()).toBe(true)
      // Due east along the trail.
      expect(chevron.attributes('transform')).toContain('rotate(90)')
    })

    it('points the heading chevron home for a returning run without a usable trail', () => {
      const expected = bearingDegrees({ x: 10, y: 0 }, { x: 0, y: 0 })
      const chevron = mountMap({
        locations: [{ id: 'home', type: 'home_vault', coord_x: 0, coord_y: 0 } as never],
        explorerTracks: [
          makeExplorerTrack({
            explorationId: 'expl-2',
            dwellerName: 'Bob',
            status: 'returning',
            lastKnown: { coord_x: 10, coord_y: 0 },
          }),
        ],
      }).find('.explorer-heading')
      expect(chevron.exists()).toBe(true)
      expect(chevron.attributes('transform')).toContain(`rotate(${expected})`)
    })

    it('renders no heading chevron when a heading cannot be derived', () => {
      const wrapper = mountMap({
        explorerTracks: [
          makeExplorerTrack({ explorationId: 'expl-2', dwellerName: 'Bob' }),
          makeExplorerTrack({
            explorationId: 'expl-3',
            dwellerName: 'Ann',
            targetLocationId: 'loc-1',
          }),
        ],
      })
      expect(wrapper.find('.explorer-heading').exists()).toBe(false)
    })

    it('does not mark locations when no explorer tracks exist', async () => {
      const wrapper = mountMap({ locations: createLocations(1) })
      await zoomPastDeclutterThreshold(wrapper)

      const marker = markerEls(wrapper)[0]
      expect(marker.props('exploring')).toBe(false)
      expect(marker.props('status')).toBeUndefined()
    })
  })

  describe('Cleared location markers', () => {
    it.each([
      [
        true,
        {
          clearable: true,
          cleared: true,
          clear_count: 2,
          tier: 1,
          time_remaining_seconds: 0,
          loot_table: null,
        },
      ],
      [false, undefined],
    ])('passes cleared=%s from clear_state', async (cleared, clearState) => {
      const locations = createLocations(1)
      locations[0].clear_state = clearState as never
      const wrapper = mountMap({ locations })
      await zoomPastDeclutterThreshold(wrapper)

      expect(markerEls(wrapper)[0].props('cleared')).toBe(cleared)
    })
  })

  describe('Player vaults on the shared atlas', () => {
    it('shows player vaults only where the fog has explored', () => {
      const [base] = createLocations(1)
      const homeLocation = {
        ...base,
        id: 'home',
        type: 'home_vault' as const,
        coord_x: 20,
        coord_y: 20,
        vault_id: 'v-current',
      }
      const near = ownedVault({ vault_id: 'v-near', coord_x: 22, coord_y: 22 })
      const far = ownedVault({ vault_id: 'v-far', number: 777, coord_x: 140, coord_y: 140 })
      const names = mountMap(
        { locations: [homeLocation], playerVaults: [near, far] },
        { explored: exploredAround([20, 20]) }
      )
        .findAllComponents(MapMarkerStub)
        .map((m) => m.props('name'))

      // Owning a vault is not a discovery: unexplored vaults stay off the map.
      expect(names).toContain('Vault 121')
      expect(names).not.toContain('Vault 777')
    })

    it('emits vault-info with the vault id when an own-vault marker is clicked', async () => {
      const wrapper = mountMap({
        playerVaults: [ownedVault()],
        fogDisabled: true,
      })
      const mine = markerNamed(wrapper, 'Vault 121')
      await mine!.trigger('click')

      expect(wrapper.emitted('vault-info')).toEqual([['v-mine']])
      expect(wrapper.emitted('marker-click')).toBeUndefined()
    })

    it('emits map-point in map units for open ground, never for a marker', async () => {
      const wrapper = mountMap({ playerVaults: [ownedVault()], fogDisabled: true })
      const svg = wrapper.find('svg.world-map-svg').element as SVGSVGElement
      // A 2x screen scale offset by (10, 20): screen (50, 80) is map (20, 30).
      const ctm = { a: 2, b: 0, c: 0, d: 2, e: 10, f: 20 }
      Object.assign(svg, { getScreenCTM: () => ctm })

      await markerNamed(wrapper, 'Vault 121')!.trigger('click')
      expect(wrapper.emitted('map-point')).toBeUndefined()

      await wrapper.find('.atlas-terrain').trigger('click', { clientX: 50, clientY: 80 })
      expect(wrapper.emitted('map-point')).toEqual([[{ coord_x: 20, coord_y: 30 }]])
    })
  })

  describe('Atlas layer order', () => {
    it('draws planned and previewed routes under the fog, so unexplored stretches stay hidden', () => {
      const wrapper = mountMap({
        explorerTracks: [
          makeExplorerTrack({
            plannedRoute: [
              [10, 10],
              [40, 10],
            ],
          }),
        ],
        previewRoute: [
          [20, 20],
          [60, 20],
        ],
      })

      const lines = wrapper.findAll('.planned-route')
      expect(lines).toHaveLength(2)
      // Straight segments through the waypoints, like the roads themselves.
      expect(lines[0]!.attributes('d')).toBe('M 10 10 L 40 10')
      expect(lines[1]!.classes()).toContain('preview-route')
      const order = wrapper
        .findAll('.planned-routes, .fog-layer-stub')
        .map((el) => (el.classes().includes('planned-routes') ? 'routes' : 'fog'))
      expect(order).toEqual(['routes', 'fog'])
    })

    it('marks found tollbooths with their toll, shown when a booth is pointed at or picked', async () => {
      const wrapper = mountMap({
        tollbooths: [{ id: 'booth-a', coord_x: 30, coord_y: 40, tier: 3, toll: 20 }],
      })

      const booth = () => markerEls(wrapper).find((m) => m.props('type') === 'tollbooth')!
      expect(booth().props()).toMatchObject({
        x: 30,
        y: 40,
        name: 'Tollbooth: 20 caps',
        icon: 'mdi:boom-gate',
        status: '20 caps to pass',
        selected: false,
      })
      booth().vm.$emit('click')
      await nextTick()
      // Picking a booth only selects it (its label shows); there is nothing to open, so no marker-click goes out.
      expect(wrapper.emitted('update:selectedMarkerId')).toEqual([['booth-a']])
      expect(wrapper.emitted('marker-click')).toBeUndefined()
      await wrapper.setProps({ selectedMarkerId: 'booth-a' })
      expect(booth().props('selected')).toBe(true)
    })

    it('draws roads above terrain and below fog and markers', async () => {
      useMapStore().worldSnapshot = {
        world_id: 'atlas',
        generator_version: 1,
        recipe_fingerprint: 'recipe',
        snapshot_checksum: 'base',
        width: 2,
        height: 2,
        terrain: ['wasteland', 'wasteland', 'wasteland', 'water'],
        slots: [],
        roads: {
          version: 4,
          base_checksum: 'base',
          checksum: 'roads',
          segments: [
            {
              id: 'h',
              kind: 'highway',
              points: [
                [10, 20],
                [70, 40],
              ],
            },
          ],
        },
      } satisfies WorldSnapshotRead

      const wrapper = mountMap({ locations: createLocations(5) }, { explored: '1111' })
      await zoomPastDeclutterThreshold(wrapper)

      const order = wrapper
        .findAll('.atlas-terrain-stub, .atlas-roads, .fog-layer-stub, .map-marker-stub')
        .map((el) => el.classes().find((name) => name === 'atlas-roads' || name.endsWith('-stub')))

      expect(order[0]).toBe('atlas-terrain-stub')
      expect(order[1]).toBe('atlas-roads')
      expect(order[2]).toBe('fog-layer-stub')
      expect(order.indexOf('map-marker-stub')).toBeGreaterThan(2)
    })
  })
})

describe('WorldMap marker positions and size', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('keeps nearby markers at their stored coordinates when filtering', async () => {
    const locations = [
      {
        ...createLocations(1)[0],
        type: 'home_vault' as const,
        id: 'a',
        coord_x: 50,
        coord_y: 50,
        group_key: 'gas_station',
      },
      {
        ...createLocations(1)[0],
        type: 'home_vault' as const,
        id: 'b',
        name: 'Second home',
        coord_x: 51,
        coord_y: 50,
        group_key: 'military',
      },
    ]
    const wrapper = mountMap({ locations, fogDisabled: true })
    for (const marker of markerEls(wrapper)) {
      const location = locations.find((loc) => loc.name === marker.props('name'))
      expect(marker.props('x')).toBe(location!.coord_x)
      expect(marker.props('y')).toBe(location!.coord_y)
    }
    await wrapper.setProps({ siteTypeFilter: 'gas_station' })
    expect(markerEls(wrapper)[0].props('x')).toBe(50)
  })

  it('grows markers more slowly than the map when zooming in', async () => {
    const wrapper = mountMap({
      locations: [{ ...createLocations(1)[0], type: 'home_vault' as const }],
      fogDisabled: true,
    })
    await wrapper.find('[aria-label="Zoom in"]').trigger('click')
    const zoom = Number(wrapper.find('.zoom-level').text().replace('%', '')) / 100
    const scale = markerEls(wrapper)[0].props('scale')
    expect(scale).toBeCloseTo(1 / Math.sqrt(zoom))
    expect(zoom * scale).toBeGreaterThan(1)
    expect(zoom * scale).toBeLessThan(zoom)
  })
})
