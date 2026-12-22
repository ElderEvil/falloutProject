import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'

import { enableAutoUnmount, flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { nextTick, ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import NavBar from '@/modules/vault/components/shell/NavBar.vue'
import VaultVitalsDialog from '@/modules/vault/components/VaultVitalsDialog.vue'
import PageHeaderMetric from '@/core/components/common/PageHeaderMetric.vue'
import ResourceBar from '@/modules/vault/components/shell/ResourceBar.vue'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useProfileStore } from '@/modules/profile/stores/profile'
import type { ProfileRead } from '@/core/types/api.generated'
import { useIncidentStore } from '@/modules/combat/stores/incident'
import { useRoomStore } from '@/modules/rooms/stores/room'
import type { Room } from '@/modules/rooms/models/room'
import type { IncidentTeamMember } from '@/modules/combat/models/incident'
import { audioManager } from '@/core/audio/audioManager'
import type { User } from '@/modules/auth/types/user'

// Opening the vitals dialog must not reach the network; its own suite covers rendering.
vi.mock('@/modules/vault/api/vault', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/modules/vault/api/vault')>()
  return {
    ...actual,
    getVaultVitals: vi.fn().mockResolvedValue({
      bucket_seconds: 300,
      window_seconds: 6 * 3600,
      samples: [],
    }),
  }
})

vi.mock('@/core/composables/useVersionDetection', () => ({
  useVersionDetection: () => ({ versionBadgeVisible: { value: false }, showChangelog: vi.fn() }),
}))

// Armable one-shot failure for the lazily imported rooms module: the first read
// after arming rejects (a chunk-load failure after a deploy), later reads succeed.
const roomsLoadState = vi.hoisted(() => ({ failNext: false }))

vi.mock('@/modules/rooms/models/roomParts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/modules/rooms/models/roomParts')>()
  return {
    ...actual,
    get findProductionRoom() {
      if (roomsLoadState.failNext) {
        roomsLoadState.failNext = false
        throw new Error('Failed to fetch dynamically imported module')
      }
      return actual.findProductionRoom
    },
  }
})

const vaultHeader = vi.hoisted(() => ({
  vault: null as { value: { number: number } | null } | null,
  isVaultRoute: null as { value: boolean } | null,
  isReady: null as { value: boolean } | null,
  loadFailed: null as { value: boolean } | null,
  energy: null as { value: { current: number; max: number } } | null,
  food: null as { value: { current: number; max: number } } | null,
  water: null as { value: { current: number; max: number } } | null,
  resourceRates: null as {
    value: Record<'power' | 'food' | 'water', number>
  } | null,
  nukaColaCount: null as { value: number | null } | null,
}))
vi.mock('@/modules/vault/composables/useVaultHeaderContext', () => {
  const vault = ref<{ number: number } | null>(null)
  const isVaultRoute = ref(false)
  const isReady = ref(true)
  const loadFailed = ref(false)
  const energy = ref({ current: 50, max: 100 })
  const food = ref({ current: 60, max: 100 })
  const water = ref({ current: 70, max: 100 })
  const resourceRates = ref({ power: 1, food: 2, water: 3 })
  const nukaColaCount = ref<number | null>(42)
  Object.assign(vaultHeader, {
    vault,
    isVaultRoute,
    isReady,
    loadFailed,
    energy,
    food,
    water,
    resourceRates,
    nukaColaCount,
  })
  return {
    useVaultHeaderContext: () => ({
      vault,
      isVaultRoute,
      isReady,
      loadFailed,
      dwellersCount: ref(10),
      populationMax: ref(20),
      populationColor: ref('text-terminal-green'),
      happiness: ref(80),
      happinessColor: ref('text-terminal-green'),
      energy,
      food,
      water,
      resourceRates,
      bottleCaps: ref(500),
      nukaColaCount,
      dwellersTooltip: ref('10 of 20 dwellers'),
      happinessTooltip: ref('80% happiness'),
      capsTooltip: ref('500 bottle caps'),
      nukaColaTooltip: ref('42 Nuka-Cola bottles'),
    }),
  }
})

const testUser: User = {
  id: 'user-1',
  username: 'Overseer',
  email: 'overseer@example.com',
  is_active: true,
  is_superuser: false,
  email_verified: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

const productionRoom = {
  id: 'garden-1',
  name: 'Garden',
  category: 'production',
  ability: 'agility',
} as Room

/** Mounts the bar on `path`; every route the bar links to exists so no push warns. */
async function mountNavBar(path = '/vault/vault-1'): Promise<VueWrapper> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: ['/', '/login', '/profile', '/vault/:id', '/vault/:id/happiness'].map((route) => ({
      path: route,
      component: { template: '<div />' },
    })),
  })
  await router.push(path)
  await router.isReady()
  const wrapper = mount(NavBar, {
    global: { plugins: [router], stubs: { Icon: true, NotificationBell: true } },
  })
  await flushPromises()
  return wrapper
}

/** Mounts the bar as (optionally) a signed-in user on a vault route. */
async function mountBar({
  signedIn = false,
  vaultRoute = false,
  path = '/vault/vault-1',
} = {}): Promise<VueWrapper> {
  if (signedIn) signIn()
  if (vaultRoute) vaultHeader.isVaultRoute!.value = true
  return mountNavBar(path)
}

function metric(wrapper: VueWrapper, label: string) {
  const found = wrapper.findAllComponents(PageHeaderMetric).find((m) => m.props('label') === label)
  if (!found) throw new Error(`No metric labelled "${label}"`)
  return found
}

function resourceBar(wrapper: VueWrapper, label: string) {
  const found = wrapper.findAllComponents(ResourceBar).find((bar) => bar.props('label') === label)
  if (!found) throw new Error(`No resource bar labelled "${label}"`)
  return found
}

/** The account chip that opens the user menu. */
const userMenuButton = (wrapper: VueWrapper) =>
  wrapper.get('button[aria-label="User menu for Overseer"]')

function signIn(): void {
  const authStore = useAuthStore()
  authStore.token = 'test-token'
  authStore.user = testUser
}

describe('NavBar', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vaultHeader.vault!.value = null
    vaultHeader.isVaultRoute!.value = false
    vaultHeader.isReady!.value = true
    vaultHeader.loadFailed!.value = false
    vaultHeader.energy!.value = { current: 50, max: 100 }
    vaultHeader.food!.value = { current: 60, max: 100 }
    vaultHeader.water!.value = { current: 70, max: 100 }
    vaultHeader.resourceRates!.value = { power: 1, food: 2, water: 3 }
    vaultHeader.nukaColaCount!.value = 42
    audioManager.setMuted(true)
    audioManager.setAlarmEnabled(true)
    audioManager.setVolume('ui', 0.6)
    audioManager.setVolume('sfx', 0.8)
    audioManager.setVolume('music', 0.4)
  })

  afterEach(() => {
    roomsLoadState.failNext = false
    localStorage.removeItem('visual-effects:glow')
    vi.restoreAllMocks()
  })

  enableAutoUnmount(afterEach)

  it('applies the configured text glow to the vault number', async () => {
    localStorage.setItem('visual-effects:glow', 'subtle')
    vaultHeader.vault!.value = { number: 42 }
    const wrapper = await mountNavBar()
    const vaultNumber = wrapper.find('[aria-label="Current vault 42"]')
    expect(vaultNumber.classes()).toContain('terminal-glow-subtle')
    expect(vaultNumber.classes()).not.toContain('terminal-glow')
  })
  it('keeps the Vaults link aria-label verbatim', async () => {
    const wrapper = await mountNavBar()
    const link = wrapper.find('a[aria-label="Navigate to vaults list"]')
    expect(link.exists()).toBe(true)
    expect(link.attributes('aria-label')).toBe('Navigate to vaults list')
    expect(link.text()).toContain('Vaults')
  })
  it('shows a prominent vault number beside the list link above the sidebar', async () => {
    vaultHeader.vault!.value = { number: 42 }
    const wrapper = await mountNavBar()
    const link = wrapper.find('a[aria-label="Navigate to vaults list"]')
    expect(link.text()).not.toContain('Vault 42')
    expect(wrapper.find('[aria-label="Vaults and current vault"]').text()).toContain('Vault 42')
  })
  it('keeps the five navbar groups in order with currency outside account controls', async () => {
    const wrapper = await mountBar({ signedIn: true, vaultRoute: true })
    const vaults = wrapper.find('[aria-label="Vaults and current vault"]')
    const population = wrapper.find('[aria-label="Vault population"]')
    const resources = wrapper.find('[aria-label="Vault resources"]')
    const currency = wrapper.find('[aria-label="Vault currency"]')
    const account = wrapper.find('[aria-label="Account and notifications"]')

    expect(vaults.element.nextElementSibling).toBe(account.element.parentElement)
    expect(population.element.nextElementSibling).toBe(resources.element)
    // Currency must sit outside the horizontally scrolled resource row: anything inside it
    // is clipped at narrow widths, which hid the caps counter behind the account chip.
    expect(resources.element.parentElement?.nextElementSibling).toBe(currency.element)
    expect(currency.element.nextElementSibling).toBe(account.element)
    expect(account.classes()).toContain('ml-auto')
    expect(
      population.findAllComponents(PageHeaderMetric).map((item) => item.props('label'))
    ).toEqual(['Dwellers', 'Happiness'])
    const spotlight = resources.get('[data-onboarding="resource-power"]')
    expect(spotlight.findAllComponents(ResourceBar).map((bar) => bar.props('label'))).toEqual([
      'Power',
      'Food',
      'Water',
    ])
    expect(
      resources.findAllComponents(ResourceBar).map((bar) => bar.props('productionRate'))
    ).toEqual([1, 2, 3])
    expect(currency.findAllComponents(PageHeaderMetric).map((item) => item.props('label'))).toEqual(
      ['Caps', 'Nuka bottles']
    )
    // Nuka bottles yields to caps below 1536px instead of clipping the counter players spend.
    expect(metric(wrapper, 'Nuka bottles').element.closest('div.hidden')).toBeTruthy()
    expect(metric(wrapper, 'Caps').props('value')).toBe('500')
    expect(metric(wrapper, 'Nuka bottles').props('value')).toBe('42')
    expect(account.find('notification-bell-stub').exists()).toBe(true)
    expect(currency.element.textContent).toContain('500')
  })
  it('opens vitals history with the metric it was launched from', async () => {
    const wrapper = await mountBar({ signedIn: true, vaultRoute: true })
    await resourceBar(wrapper, 'Power').find('[role="button"]').trigger('click')
    await flushPromises()
    const dialog = wrapper.findComponent(VaultVitalsDialog)
    expect(dialog.props('open')).toBe(true)
    expect(dialog.props('initialMetric')).toBe('power')
    expect(dialog.props('vaultId')).toBe('vault-1')

    await metric(wrapper, 'Happiness').find('[role="button"]').trigger('click')
    await flushPromises()
    expect(dialog.props('initialMetric')).toBe('happiness')
  })
  it('gives every vitals entry point a distinct accessible name', async () => {
    const wrapper = await mountBar({ signedIn: true, vaultRoute: true })
    const labels = [
      ...['Power', 'Food', 'Water'].map((label) =>
        resourceBar(wrapper, label).find('[role="button"]').attributes('aria-label')
      ),
      metric(wrapper, 'Happiness').find('[role="button"]').attributes('aria-label'),
    ]
    expect(labels).toEqual([
      expect.stringContaining('Show power history'),
      expect.stringContaining('Show food history'),
      expect.stringContaining('Show water history'),
      expect.stringContaining('Show happiness history'),
    ])
    expect(new Set(labels).size).toBe(4)
  })
  it('centers the resource group in the row between population and the currency', async () => {
    const wrapper = await mountBar({ signedIn: true, vaultRoute: true })
    const resources = wrapper.find('[aria-label="Vault resources"]')
    expect(resources.element.parentElement?.classList.contains('justify-between')).toBe(false)
    expect(resources.classes()).toContain('mx-auto')
  })
  it('renders the Nuka bottles dash until loaded, then the formatted count', async () => {
    vaultHeader.nukaColaCount!.value = null
    const wrapper = await mountBar({ signedIn: true, vaultRoute: true })
    expect(metric(wrapper, 'Nuka bottles').props('value')).toBe('—')
    vaultHeader.nukaColaCount!.value = 1234
    await wrapper.vm.$nextTick()
    expect(metric(wrapper, 'Nuka bottles').props('value')).toBe('1,234')
  })
  it('points a critical resource warning at the production room that fixes it', async () => {
    vaultHeader.food!.value = { current: 15, max: 100 }
    vaultHeader.resourceRates!.value = { power: 1, food: -5, water: 3 }
    useRoomStore().rooms = [productionRoom]
    const wrapper = await mountBar({ signedIn: true, vaultRoute: true })
    const foodBar = resourceBar(wrapper, 'Food')
    // The rooms module resolves behind a dynamic import, so the link lands one tick later.
    await vi.waitFor(() =>
      expect(foodBar.props('criticalTo')).toBe('/vault/vault-1?roomId=garden-1')
    )
    expect(foodBar.text()).toContain('Food empty in ~3 min')
  })
  it('retries the production rooms load after a failed dynamic import', async () => {
    useRoomStore().rooms = [productionRoom]
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    roomsLoadState.failNext = true
    const wrapper = await mountBar({ signedIn: true, vaultRoute: true })
    await vi.waitFor(() =>
      expect(consoleError).toHaveBeenCalledWith(
        expect.stringContaining('production room'),
        expect.any(Error)
      )
    )
    expect(resourceBar(wrapper, 'Food').props('criticalTo')).toBeUndefined()

    vaultHeader.isReady!.value = false
    await nextTick()
    vaultHeader.isReady!.value = true
    await vi.waitFor(() =>
      expect(resourceBar(wrapper, 'Food').props('criticalTo')).toBe(
        '/vault/vault-1?roomId=garden-1'
      )
    )
  })
  it('shows loading and failure states without placeholder status values', async () => {
    vaultHeader.isReady!.value = false
    const wrapper = await mountBar({ signedIn: true, vaultRoute: true })
    expect(wrapper.text()).toContain('Syncing vault status')
    expect(wrapper.findAllComponents(ResourceBar)).toHaveLength(0)
    expect(wrapper.text()).not.toContain('0 / 0')

    vaultHeader.loadFailed!.value = true
    await wrapper.vm.$nextTick()
    expect(wrapper.text()).toContain('Vault status unavailable')
    expect(wrapper.findAllComponents(ResourceBar)).toHaveLength(0)
  })
  it('closes the user menu on logout so it stays closed after re-login', async () => {
    const wrapper = await mountBar({ signedIn: true })
    const authStore = useAuthStore()
    vi.spyOn(authStore, 'logout').mockImplementation(async () => {
      authStore.token = null
      authStore.user = null
    })

    await wrapper.get('button[aria-label="User menu for Overseer"]').trigger('click')
    expect(wrapper.find('[role="menu"]').exists()).toBe(true)

    await wrapper.get('button[aria-label="Logout"]').trigger('click')
    await flushPromises()

    authStore.token = 'next-token'
    authStore.user = testUser
    await nextTick()

    const button = wrapper.get('button[aria-label="User menu for Overseer"]')
    expect(button.attributes('aria-expanded')).toBe('false')
    expect(wrapper.find('[role="menu"]').exists()).toBe(false)
  })
  it('offers the vault guest pass from the user menu, only inside a vault', async () => {
    const outside = await mountBar({ signedIn: true })
    await userMenuButton(outside).trigger('click')
    expect(outside.find('[role="menu"]').text()).not.toContain('Invite visitor')
    outside.unmount()

    vaultHeader.vault!.value = { number: 7, id: 'vault-1' } as never
    const wrapper = await mountBar({ signedIn: true, vaultRoute: true })
    await userMenuButton(wrapper).trigger('click')
    const invite = wrapper
      .findAll('[role="menuitem"]')
      .find((item) => item.text() === 'Invite visitor')
    await invite!.trigger('click')
    await flushPromises()

    expect(wrapper.find('[role="menu"]').exists()).toBe(false)
    await vi.dynamicImportSettled()
    await flushPromises()
    expect(document.body.textContent).toContain('Vault guest pass')
  })
  it('uses a terminal-green highlight for user menu items', async () => {
    const wrapper = await mountBar({ signedIn: true })
    await wrapper.find('button[aria-label="User menu for Overseer"]').trigger('click')
    const profileItem = wrapper.find('a[aria-label="View profile"]')
    expect(profileItem.classes()).toContain('hover:bg-theme-primary/10')
    expect(profileItem.classes()).toContain('focus:bg-theme-primary/15')
    expect(profileItem.classes()).not.toContain('hover:bg-gray-900')
  })
  it('marks the profile control active on the profile route', async () => {
    const wrapper = await mountBar({ signedIn: true, path: '/profile' })
    expect(userMenuButton(wrapper).classes()).toContain('bg-theme-primary/10')
  })
  it('shows the profile picture in the menu button when the profile has an avatar', async () => {
    useProfileStore().profile = {
      bio: null,
      avatar_url: 'https://example.com/overseer.png',
    } as ProfileRead
    const wrapper = await mountBar({ signedIn: true })
    const button = wrapper.find('button[aria-label="User menu for Overseer"]')
    const img = button.find('img')
    expect(img.exists()).toBe(true)
    expect(img.attributes('src')).toBe('https://example.com/overseer.png')
    expect(img.classes()).toContain('size-9')
  })
  it('caps the username width so a long name cannot push the header off-screen', async () => {
    const wrapper = await mountBar({ signedIn: true })
    // At 640px an unbounded username pushed the account group 145px past the viewport.
    const name = wrapper.get('button[aria-label="User menu for Overseer"] span')
    expect(name.classes()).toContain('truncate')
    expect(name.classes()).toContain('max-w-24')
  })
  it('keeps the generic icon when the profile has no avatar', async () => {
    // No profile loaded at all.
    const withoutProfile = await mountBar({ signedIn: true })
    expect(userMenuButton(withoutProfile).find('img').exists()).toBe(false)
    // Profile loaded but avatar_url empty.
    useProfileStore().profile = { bio: null, avatar_url: null } as ProfileRead
    const emptyAvatar = await mountBar({ signedIn: true })
    expect(userMenuButton(emptyAvatar).find('img').exists()).toBe(false)
    expect(userMenuButton(emptyAvatar).find('.h-9.w-9').exists()).toBe(true)
  })
  it('falls back after an avatar error and retries when its URL changes', async () => {
    const profile = useProfileStore()
    profile.profile = {
      avatar_url: 'https://example.com/broken.png',
    } as ProfileRead
    const wrapper = await mountBar({ signedIn: true, path: '/profile' })
    const button = wrapper.get('button[aria-label="User menu for Overseer"]')
    await button.get('img').trigger('error')
    expect(button.find('img').exists()).toBe(false)
    profile.profile = {
      avatar_url: 'https://example.com/fixed.png',
    } as ProfileRead
    await nextTick()
    expect(button.get('img').attributes('src')).toBe('https://example.com/fixed.png')
  })

  describe('alarm toggle', () => {
    it('is hidden while no incident is active', async () => {
      const wrapper = await mountNavBar()
      expect(wrapper.find('button[aria-label="Silence incident alarm"]').exists()).toBe(false)
      expect(wrapper.find('button[aria-label="Enable incident alarm"]').exists()).toBe(false)
    })

    it('offers to silence the alarm while an incident is active', async () => {
      useIncidentStore().activeIncidentIds = ['incident-1']
      const wrapper = await mountNavBar()
      expect(wrapper.find('button[aria-label="Silence incident alarm"]').exists()).toBe(true)
    })

    it('toggles the alarm without changing the master mute', async () => {
      useIncidentStore().activeIncidentIds = ['incident-1']
      audioManager.setMuted(false)
      audioManager.setAlarmEnabled(true)
      const wrapper = await mountNavBar()
      await wrapper.find('button[aria-label="Silence incident alarm"]').trigger('click')
      expect(audioManager.alarmEnabled).toBe(false)
      expect(audioManager.muted).toBe(false)
      expect(wrapper.find('button[aria-label="Enable incident alarm"]').exists()).toBe(true)
    })
  })

  describe('responder chip', () => {
    const teamMember: IncidentTeamMember = {
      id: 'tm-1',
      team_id: 'team-1',
      dweller_id: 'dweller-1',
      slot_number: 1,
      status: 'assigned',
      created_at: '2025-01-01T00:00:00Z',
      updated_at: '2025-01-01T00:00:00Z',
    }

    it('is hidden while no incident is active', async () => {
      const wrapper = await mountNavBar()
      expect(wrapper.find('[aria-label*="responders on scene"]').exists()).toBe(false)
    })

    it('shows the total responder count while incidents are active', async () => {
      const store = useIncidentStore()
      store.activeIncidentIds = ['incident-1', 'incident-2']
      store.incidentTeams.set('incident-1', [teamMember])
      store.incidentTeams.set('incident-2', [
        { ...teamMember, id: 'tm-2', dweller_id: 'dweller-2' },
        { ...teamMember, id: 'tm-3', dweller_id: 'dweller-3' },
      ])
      const wrapper = await mountNavBar()
      const chip = wrapper.get('[aria-label="3 responders on scene"]')
      expect(chip.text()).toContain('3')
    })

    it('is informational: no glow or hover intent classes', async () => {
      useIncidentStore().activeIncidentIds = ['incident-1']
      const wrapper = await mountNavBar()
      const chip = wrapper.find('[aria-label="0 responders on scene"]')
      expect(chip.classes()).toContain('badge-info')
      expect(chip.classes()).not.toContain('badge-live')
      expect(chip.classes()).not.toContain('badge-action')
    })
  })
})
