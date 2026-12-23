// The game's own map component over a baked picture: ?plate=<checksum>&fog=1
import '@/assets/tailwind.css'
import '@/assets/main.css'
import { createApp, h } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { loadOfflineIcons } from '@/core/icons/offline'
import WorldMap from '@/modules/map/components/WorldMap.vue'
import { useMapStore } from '@/modules/map/stores/map'
import { ATLAS_TILES, WIRE_SCALE } from '@/modules/map/utils/atlasProjection'
import { terrainAtlas, worldSize } from '@/modules/map/dev/terrainFixture'

await loadOfflineIcons()
const query = new URLSearchParams(location.search)
const pinia = createPinia()
setActivePinia(pinia)
const store = useMapStore()
const wire = (value: number) => (value / worldSize) * 100 * WIRE_SCALE
const tile = (value: number) => (value / worldSize) * ATLAS_TILES
const places = terrainAtlas.places.filter((_, i) => i % 2 === 0)
// 'mountains' everywhere keeps the plate free of the old map's wasteland wash and edge blending.
store.worldSnapshot = {
  world_id: 'spike',
  generator_version: 1,
  recipe_fingerprint: '0'.repeat(16),
  snapshot_checksum: query.get('plate') ?? 'baked',
  width: ATLAS_TILES,
  height: ATLAS_TILES,
  terrain: Array<string>(ATLAS_TILES ** 2).fill('mountains'),
  slots: [],
}
store.explored = Uint8Array.from({ length: ATLAS_TILES ** 2 }, (_, i) =>
  !query.has('fog') ||
  places.some(
    ({ x, y }) => Math.hypot(tile(x) - (i % ATLAS_TILES), tile(y) - Math.floor(i / ATLAS_TILES)) < 7
  )
    ? 1
    : 0
)
const locations: InstanceType<typeof WorldMap>['$props']['locations'] = places.map((place) => ({
  id: place.id,
  name: place.name,
  normalized_name: place.name.toLowerCase(),
  type: place.home ? 'home_vault' : 'discovery',
  coord_x: wire(place.x),
  coord_y: wire(place.y),
  description: null,
  vault_id: 'spike',
  exploration_id: null,
  created_at: null,
  purpose: 'look',
  action: 'none',
  dwellers: [],
  is_unlocked: true,
  dispatch_in_progress: false,
  found_first: false,
}))
const app = createApp({
  render: () =>
    h(WorldMap, {
      locations,
      vaultMarkers: [],
      selectedMarkerId: null,
      fogDisabled: !query.has('fog'),
    }),
})
app.use(pinia)
app.use(
  createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', component: { render: () => null } }],
  })
)
app.mount('#map')
