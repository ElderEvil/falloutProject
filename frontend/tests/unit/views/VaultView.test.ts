import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, disposePinia, getActivePinia, setActivePinia } from 'pinia'
import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import VaultView from '@/modules/vault/views/VaultView.vue'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useRoomStore } from '@/modules/rooms/stores/room'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import { useExplorationStore } from '@/modules/exploration/stores/exploration'
import { useIncidentStore } from '@/modules/combat/stores/incident'
import BuildModeButton from '@/core/components/common/BuildModeButton.vue'
import { makeDweller } from '../helpers/dwellerFixtures'

enableAutoUnmount(afterEach)
afterEach(() => {
  const pinia = getActivePinia()
  if (pinia) disposePinia(pinia)
})

const now = new Date().toISOString()
const vaultFixture = Object.assign(
  { id: 'vault-1', number: 101, bottle_caps: 1000, happiness: 75 },
  { power: 50, power_max: 100, food: 60, food_max: 100, water: 70, water_max: 100 },
  { population_max: 20, radio_mode: 'recruitment', incidents_disabled: false },
  { room_count: 5, dweller_count: 10, stimpack: 0, radaway: 0 },
  { created_at: now, updated_at: now }
)

const roomProps = ['openRoomId', 'overseerBriefing']
const idProps = ['vaultId']

// Heavy/independent panels are stubbed so the tests focus on the build control.
const stubs = {
  SidePanel: { template: '<aside data-testid="side-panel" />' },
  RoomGrid: { name: 'RoomGrid', template: '<div data-testid="room-grid" />', props: roomProps },
  // The build control now docks inside the panel's right rail, so the stub has to
  // render that slot for the build-mode assertions below.
  GameControlPanel: {
    name: 'GameControlPanel',
    template: '<div class="game-control-panel-stub"><slot name="actions-end" /></div>',
    props: idProps,
  },
  RadioNewsWidget: { template: '<div data-testid="floating-radio" />' },
  IncidentAlert: true,
  UnassignedDwellers: true,
  WastelandPanel: true,
}

/** A finished incident the dock can fold away, keyed by the room it happened in. */
const aftermath = (roomId: string) =>
  Object.assign(
    { incidentId: 'incident-1', roomId, type: 'fire', roomName: 'Generator', outcome: 'victory' },
    { capsEarned: 10, experienceEarned: 5, loot: null, unclaimed: [] },
    { enemiesDefeated: 0, damageDealt: 0, rounds: 1 }
  )

const buildDialog = (wrapper: VueWrapper) => wrapper.find('[role="dialog"][aria-label="Room menu"]')

/** Stub every store read the overview fires on entry. */
function seedStoreReads() {
  const vaultStore = useVaultStore()
  const roomStore = useRoomStore()
  const { filter: dwellerStore } = useDwellerStore()
  useAuthStore().token = 'test-token'
  vaultStore.loadedVaults['vault-1'] = vaultFixture as never
  vi.spyOn(vaultStore, 'fetchVaults').mockResolvedValue(true)
  vi.spyOn(vaultStore, 'revalidateVault').mockResolvedValue()
  vi.spyOn(vaultStore, 'fetchGameState').mockResolvedValue()
  vi.spyOn(vaultStore, 'startResourcePolling').mockImplementation(() => {})
  vi.spyOn(roomStore, 'fetchRooms').mockResolvedValue('loaded')
  vi.spyOn(roomStore, 'fetchBuildableRooms').mockResolvedValue()
  vi.spyOn(roomStore, 'deselectRoom').mockImplementation(() => {})
  vi.spyOn(dwellerStore, 'fetchDwellersByVault').mockResolvedValue()
  vi.spyOn(dwellerStore, 'fetchAllDwellers').mockResolvedValue()
  vi.spyOn(useExplorationStore(), 'fetchExplorationsByVault').mockResolvedValue()
  vi.spyOn(useIncidentStore(), 'startPolling').mockImplementation(() => {})
  return { vaultStore, roomStore, filter: dwellerStore }
}

async function createVaultRouter(path = '/vault/vault-1') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/vault/:id?', component: VaultView },
    ],
  })
  await router.push(path)
  await router.isReady()
  return router
}

const mountVault = (router: Awaited<ReturnType<typeof createVaultRouter>>) =>
  mount(VaultView, { global: { plugins: [router], stubs } })

async function mountLoadedVault() {
  const stores = seedStoreReads()
  const wrapper = mountVault(await createVaultRouter())
  await flushPromises()
  return { wrapper, ...stores }
}

const clickBuild = async (wrapper: VueWrapper) => {
  await wrapper.findComponent(BuildModeButton).find('button').trigger('click')
  await flushPromises()
}

/** The shared exit: room selection is dropped and the control reads "Build" again. */
const expectBuildClosed = (wrapper: VueWrapper, roomStore: ReturnType<typeof useRoomStore>) => {
  expect(roomStore.deselectRoom).toHaveBeenCalled()
  expect(buildDialog(wrapper).exists()).toBe(false)
  expect(wrapper.findComponent(BuildModeButton).text()).toContain('Build')
}

describe('VaultView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('waits for the destination vault before opening the petition desk', async () => {
    const { roomStore } = seedStoreReads()
    roomStore.roomsLoadedVaultId = 'vault-2'
    roomStore.rooms = [{ id: 'old', name: "Overseer's Office" }] as never
    const router = await createVaultRouter('/vault/vault-1?room=office')
    const wrapper = mountVault(router)
    await flushPromises()
    const grid = wrapper.findComponent({ name: 'RoomGrid' })
    expect(grid.props('openRoomId')).toBeNull()
    roomStore.rooms = [{ id: 'desk', name: "Overseer's Office" }] as never
    roomStore.roomsLoadedVaultId = 'vault-1'
    await flushPromises()
    expect(grid.props('openRoomId')).toBe('desk')
    grid.vm.$emit('roomOpened')
    await flushPromises()
    expect(router.currentRoute.value.query.room).toBeUndefined()
  })

  it('drops a room link from the address once the room is open', async () => {
    seedStoreReads()
    const router = await createVaultRouter('/vault/vault-1?roomId=diner&dweller=d1')
    const wrapper = mountVault(router)
    await flushPromises()
    const grid = wrapper.findComponent({ name: 'RoomGrid' })
    expect(grid.props('openRoomId')).toBe('diner')
    grid.vm.$emit('roomOpened')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/vault/vault-1?dweller=d1')
    expect(grid.props('openRoomId')).toBeNull()
  })

  it('opens the workshop that crafts the unlocked recipe when both exist', async () => {
    const { roomStore } = seedStoreReads()
    roomStore.roomsLoadedVaultId = 'vault-1'
    roomStore.rooms = [
      { id: 'guns', name: 'Weapon Workshop', category: 'Crafting' },
      { id: 'clothes', name: 'Outfit Workshop', category: 'Crafting' },
    ] as never
    const router = await createVaultRouter('/vault/vault-1?room=outfit')
    const wrapper = mountVault(router)
    await flushPromises()
    const grid = wrapper.findComponent({ name: 'RoomGrid' })
    expect(grid.props('openRoomId')).toBe('clothes')
    await router.push('/vault/vault-1?room=weapon')
    expect(grid.props('openRoomId')).toBe('guns')
  })

  it('keeps a completed incident report reachable until the player dismisses it', async () => {
    const incidentStore = useIncidentStore()
    useRoomStore().rooms = [{ id: 'room-1', vault_id: 'vault-1' }] as never
    incidentStore.aftermaths.set('room-1', aftermath('room-1') as never)
    const { wrapper } = await mountLoadedVault()
    const report = wrapper
      .findAll('button')
      .find((button) => button.text().includes('Review incident report'))
    expect(report).toBeDefined()

    await report!.trigger('click')
    expect(wrapper.findComponent({ name: 'RoomGrid' }).props('openRoomId')).toBe('room-1')

    incidentStore.clearAftermath('room-1')
    await flushPromises()
    expect(wrapper.text()).not.toContain('Review incident report')
  })

  it('loads the unfiltered vault roster on overview entry', async () => {
    const { filter } = await mountLoadedVault()
    expect(filter.fetchAllDwellers).toHaveBeenCalledWith('vault-1')
  })

  it('counts unassigned dwellers from the unfiltered roster, not the filtered page', async () => {
    const { wrapper, filter } = await mountLoadedVault()
    const human = makeDweller({ id: 'human-1', first_name: 'Sarah' })
    const ghoul = makeDweller({
      id: 'ghoul-1',
      first_name: 'Cooper',
      visual_attributes: { race: 'ghoul' },
    })
    // A race filter narrows the server-backed page, but the briefing and the
    // unassigned tray both work off the complete roster.
    filter.setFilterRace('human')
    filter.dwellers = [human]
    filter.allDwellers = [human, ghoul]
    await flushPromises()

    const briefing = wrapper.findComponent({ name: 'RoomGrid' }).props('overseerBriefing')
    expect(briefing.unassignedCount).toBe(2)
  })

  it('only links dehydration to a water producer in the current vault', async () => {
    const { wrapper, roomStore, vaultStore } = await mountLoadedVault()
    vaultStore.loadedVaults['vault-1'] = {
      ...vaultStore.loadedVaults['vault-1'],
      resource_warnings: [{ type: 'critical_dehydration', message: 'Water depleted' }],
    }
    roomStore.roomsLoadedVaultId = 'vault-2'
    roomStore.rooms = [{ id: 'purifier', category: 'production', ability: 'perception' }] as never
    const grid = wrapper.findComponent({ name: 'RoomGrid' })
    await flushPromises()
    expect(grid.props('overseerBriefing').resourceWarnings[0].to).toBeUndefined()
    roomStore.roomsLoadedVaultId = 'vault-1'
    await flushPromises()
    expect(grid.props('overseerBriefing').resourceWarnings[0].to).toBe(
      '/vault/vault-1?roomId=purifier'
    )
  })

  it('counts trainers and questers from the unfiltered roster too', async () => {
    const { wrapper, filter } = await mountLoadedVault()
    const questing = makeDweller({ id: 'questing-1', status: 'questing' })
    const training = makeDweller({
      id: 'training-1',
      status: 'training',
      visual_attributes: { race: 'ghoul' },
    })
    filter.setFilterRace('human')
    filter.dwellers = [questing]
    filter.allDwellers = [questing, training]
    await flushPromises()

    const briefing = wrapper.findComponent({ name: 'RoomGrid' }).props('overseerBriefing')
    expect(briefing.trainingCount).toBe(1)
    expect(briefing.questingCount).toBe(1)
  })

  it('no longer floats a radio widget over the vault', async () => {
    const { wrapper } = await mountLoadedVault()
    expect(wrapper.find('[data-testid="floating-radio"]').exists()).toBe(false)
  })

  it.each(['vault-1', 'vault-2'])(
    'only paints a complete same-vault cache while revalidating with roster %s',
    async (rosterId) => {
      const { vaultStore, roomStore, filter } = seedStoreReads()
      vaultStore.activeVaultId = 'vault-1'
      roomStore.roomsLoadedVaultId = 'vault-1'
      filter.allDwellersLoadedVaultId = rosterId
      let release!: () => void
      vi.mocked(vaultStore.revalidateVault).mockReturnValueOnce(
        new Promise<void>((resolve) => {
          release = resolve
        })
      )
      const wrapper = mountVault(await createVaultRouter())
      await flushPromises()
      expect(wrapper.find('[data-testid="room-grid"]').exists()).toBe(rosterId === 'vault-1')
      release()
      await flushPromises()
      expect(roomStore.fetchRooms).toHaveBeenCalledWith('vault-1')
      expect(wrapper.find('[data-testid="room-grid"]').exists()).toBe(true)
    }
  )

  it('loads rooms and roster together and cancels polling on a departed page', async () => {
    const { roomStore, filter } = seedStoreReads()
    let release!: (status: 'loaded') => void
    vi.mocked(roomStore.fetchRooms).mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve
      })
    )
    const wrapper = mountVault(await createVaultRouter())
    await flushPromises()
    expect(filter.fetchAllDwellers).toHaveBeenCalledWith('vault-1')
    wrapper.unmount()
    release('loaded')
    await flushPromises()
    expect(useIncidentStore().startPolling).not.toHaveBeenCalled()
  })

  it('drops a superseded vault load before it reads the old vault', async () => {
    const { vaultStore, roomStore } = seedStoreReads()
    vaultStore.loadedVaults['vault-2'] = { ...vaultFixture, id: 'vault-2' } as never
    // Each revalidation parks until the test releases that vault by id.
    const releases = new Map<string, () => void>()
    vi.spyOn(vaultStore, 'revalidateVault').mockImplementation(
      (id) => new Promise<void>((resolve) => releases.set(id!, resolve))
    )
    const router = await createVaultRouter()
    mountVault(router)
    await flushPromises()

    await router.push('/vault/vault-2')
    await flushPromises()
    releases.get('vault-2')!()
    await flushPromises()
    expect(roomStore.fetchRooms).toHaveBeenCalledTimes(1)
    expect(roomStore.fetchRooms).toHaveBeenCalledWith('vault-2')

    releases.get('vault-1')!()
    await flushPromises()
    expect(roomStore.fetchRooms).toHaveBeenCalledTimes(1)
  })

  it('renders the vault loading error state with a way back', async () => {
    const router = await createVaultRouter('/vault/test-vault')
    const wrapper = mount(VaultView, { global: { plugins: [router] } })
    await flushPromises()
    expect(wrapper.find('h2').text()).toContain('Error Loading Vault')
    expect(wrapper.text()).toContain('Go to Vault List')
  })

  it('retries a failed vault load from the error state', async () => {
    const { vaultStore } = seedStoreReads()
    vi.mocked(vaultStore.revalidateVault).mockRejectedValueOnce(new Error('Network down'))
    const wrapper = mountVault(await createVaultRouter())
    await flushPromises()

    expect(wrapper.find('h2').text()).toContain('Error Loading Vault')
    expect(wrapper.text()).toContain('Network down')
    const retry = wrapper.findAll('button').find((button) => button.text() === 'Retry')
    expect(retry).toBeDefined()
    await retry!.trigger('click')
    // The error clears first, so the same frame that retries shows the loading state.
    expect(wrapper.text()).toContain('Loading vault data...')

    await flushPromises()
    expect(vaultStore.revalidateVault).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).not.toContain('Error Loading Vault')
    expect(wrapper.find('[data-testid="room-grid"]').exists()).toBe(true)
  })

  describe('Build control', () => {
    it('enters build mode from the control and cancels again', async () => {
      const { wrapper, roomStore } = await mountLoadedVault()
      await clickBuild(wrapper)
      expect(roomStore.fetchBuildableRooms).toHaveBeenCalledWith('vault-1')
      expect(buildDialog(wrapper).exists()).toBe(true)
      expect(wrapper.findComponent(BuildModeButton).text()).toContain('Cancel Building')
      // The way out stays in the always-visible control bar, not only in the dock.
      expect(wrapper.find('.build-control').exists()).toBe(true)

      await clickBuild(wrapper)
      expectBuildClosed(wrapper, roomStore)
    })

    it('offers the way out inside the room picker, which covers the control bar', async () => {
      const { wrapper, roomStore } = await mountLoadedVault()
      await clickBuild(wrapper)
      // The picker is a full-screen overlay above the fixed bar, so the bar's own
      // Cancel is unreachable while it is open; the dialog has to carry the decision.
      const cancel = buildDialog(wrapper)
        .findAll('button')
        .find((button) => button.text().includes('Cancel Building'))
      expect(cancel).toBeTruthy()

      await cancel!.trigger('click')
      await flushPromises()
      expectBuildClosed(wrapper, roomStore)
    })

    it('folds the incident surfaces into a dock below the grid while building', async () => {
      useRoomStore().rooms = [{ id: 'room-1', vault_id: 'vault-1' }] as never
      useIncidentStore().aftermaths.set('room-1', aftermath('room-1') as never)
      const { wrapper } = await mountLoadedVault()
      expect(wrapper.find('.build-toolbar').exists()).toBe(false)
      expect(wrapper.find('.build-control').exists()).toBe(true)
      expect(wrapper.text()).toContain('Review incident report')

      await clickBuild(wrapper)
      const dock = wrapper.find('.build-toolbar')
      expect(dock.exists()).toBe(true)
      // The dock now only carries folded surfaces; the escape stays in the control bar.
      expect(wrapper.find('.build-control').text()).toContain('Cancel Building')
      expect(dock.text()).not.toContain('Cancel Building')
      expect(wrapper.find('.build-mode-grid').exists()).toBe(true)

      // The dock is a sibling that follows the grid wrapper, so it never floats over a cell.
      const gridWrapper = wrapper.find('[data-testid="room-grid"]').element.parentElement!
      const order = Array.from(dock.element.parentElement!.children)
      expect(order.indexOf(dock.element)).toBeGreaterThan(order.indexOf(gridWrapper))

      // The report surface folds into the dock instead of stacking above the grid.
      expect(wrapper.text()).not.toContain('Review incident report')
      const fold = dock.find('.dock-fold')
      expect(fold.text()).toContain('1 report')

      await fold.trigger('click')
      expect(wrapper.findComponent({ name: 'RoomGrid' }).props('openRoomId')).toBe('room-1')
    })

    it('keeps the B and Escape keyboard shortcuts working', async () => {
      const { wrapper, roomStore } = await mountLoadedVault()
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyB' }))
      await flushPromises()
      expect(roomStore.fetchBuildableRooms).toHaveBeenCalled()
      expect(buildDialog(wrapper).exists()).toBe(true)

      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      await flushPromises()
      expect(roomStore.deselectRoom).toHaveBeenCalled()
      expect(buildDialog(wrapper).exists()).toBe(false)
    })
  })
})
