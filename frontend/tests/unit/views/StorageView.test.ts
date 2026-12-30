import { afterEach, beforeEach, describe, it, expect, vi } from 'vite-plus/test'
import { createIconifyMock, createToastMock } from '../helpers/mocks'
import {
  DOMWrapper,
  mount,
  flushPromises,
  enableAutoUnmount,
  type VueWrapper,
} from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { useStorageStore } from '@/modules/storage/stores/storage'
import StorageView from '@/modules/storage/views/StorageView.vue'
import LunchboxOpenModal from '@/modules/storage/components/LunchboxOpenModal.vue'
import PetCarrierOpenModal from '@/modules/storage/components/PetCarrierOpenModal.vue'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useVaultStore } from '@/modules/vault/stores/vault'
import axios from '@/core/plugins/axios'

vi.mock('@/core/plugins/axios')

// The auth store refreshes the cached user on boot; resolve it from the seeded
// session so this view test never falls back to a real network call.
vi.mock('@/modules/auth/services/authService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/modules/auth/services/authService')>()
  return {
    ...actual,
    authService: {
      ...actual.authService,
      getCurrentUser: vi.fn(async () => ({
        data: JSON.parse(localStorage.getItem('user') ?? '{}'),
      })),
    },
  }
})

// Mock Iconify so icon-only assertions read the resolved icon name
vi.mock('@iconify/vue/offline', () => createIconifyMock())

const mockToast = createToastMock()
vi.mock('@/core/composables/useToast', () => ({ useToast: () => mockToast }))
vi.mock('@/core/composables/useSidePanel', () => ({
  useSidePanel: () => ({ isCollapsed: { value: false } }),
}))

enableAutoUnmount(afterEach)

type Ov = Record<string, unknown>

const spaceData = Object.assign(
  { used_space: 0, max_space: 100, available_space: 100 },
  { utilization_pct: 0, stimpack: 0, radaway: 0 }
)

/** Every bucket the storage payload carries, empty. */
const noItems = () => ({ weapons: [], outfits: [], junk: [], items: [], pets: [] })
const withSupplies = (...items: Ov[]) => ({ ...noItems(), items })
const withWeapons = (weapons: Ov[]) => ({ ...noItems(), weapons })
const withOutfits = (outfits: Ov[]) => ({ ...noItems(), outfits })
const withPets = (pets: Ov[]) => ({ ...noItems(), pets })
const lunchbox = { id: 'box-1', name: 'Lunchbox', item_type: 'lunchbox', value: 500 }
const petCarrier = { id: 'carrier-1', name: 'Pet Carrier', item_type: 'pet_carrier', value: 10 }
const lunchboxResult = { items: [], dweller: { name: 'Lucy', rarity: 'rare' } }

/** A zero-filled stat block, built from a space-separated key list. */
const zeros = (keys: string) => Object.fromEntries(keys.split(' ').map((key) => [key, 0]))
const SPECIAL = 'strength perception endurance charisma intelligence agility luck'
const PET_EFFECT = `${SPECIAL} max_health damage_pct incident_response_pct radiation_resist_pct happiness caps_pct xp_pct training_speed_pct`
const special = (endurance = 0) => ({ ...zeros(SPECIAL), endurance })

// A full weapon payload: everything the storage card renders.
const gunBase = { id: 'w1', name: 'Pipe rifle', rarity: 'common', value: 10 }
const gunClass = { weapon_type: 'gun', weapon_subtype: 'rifle', stat: 'agility' }
const gunDamage = { damage_min: 10, damage_max: 14, description: 'A rifle made of pipe.' }
const weaponFixture = (o: Ov = {}) => ({ ...gunBase, ...gunClass, ...gunDamage, ...o })

/** A full outfit payload, including its SPECIAL bonuses. */
const suitBase = { id: 'o1', name: 'Vault suit', rarity: 'common', value: 20 }
const suitType = { outfit_type: 'common_outfit', gender: null, fire_resist: 0 }
const suitWorn = { radiation_resist: null, description: 'Standard vault issue.' }
const outfitFixture = (o: Ov = {}) => ({
  ...suitBase,
  ...suitType,
  ...suitWorn,
  ...special(1),
  ...o,
})

const petBase = { id: 'pet-1', name: 'Dogmeat', rarity: 'legendary', value: 500 }
const petArt = { image_url: '/static/pet_images/dogmeat.png', storage_id: 'storage-1' }
const petStamps = { created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-01T00:00:00Z' }
const petRest = { dweller_id: null, effect: zeros(PET_EFFECT) }
const petFixture = (o: Ov = {}) => ({ ...petBase, ...petArt, ...petStamps, ...petRest, ...o })

describe('StorageView', () => {
  let router: ReturnType<typeof createRouter>
  let vaultStore: ReturnType<typeof useVaultStore>

  beforeEach(() => {
    localStorage.clear()
    setActivePinia(createPinia())
    // Seed a cached session before initializing the store; the mocked
    // getCurrentUser refreshes it with the same identity.
    localStorage.setItem('token', 'test-token')
    localStorage.setItem(
      'user',
      JSON.stringify({ id: 'test-user-id', username: 'testuser', email: 'test@example.com' })
    )
    useAuthStore()
    vaultStore = useVaultStore()
    // The vault store would open an SSE stream on load; the pets bucket does
    // not depend on vault state, so keep the load/refresh no-ops.
    vi.spyOn(vaultStore, 'ensureVaultLoaded').mockResolvedValue(undefined)
    vi.spyOn(vaultStore, 'refreshVault').mockResolvedValue(undefined)
    router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/vault/:id/storage', component: StorageView }],
    })
    vi.clearAllMocks()
  })

  async function mountWith(
    items: Record<string, unknown[]>,
    maintenance: Ov = { enabled: false },
    plan: unknown = null
  ) {
    vi.mocked(axios.get).mockImplementation(async (url: string) => {
      if (url.includes('/gear-plan'))
        return { data: url.includes('/vault-1/') ? structuredClone(await plan) : null }
      if (url.includes('/maintenance')) return { data: maintenance }
      if (url.includes('/space')) return { data: spaceData }
      if (url.includes('/items')) return { data: items }
      return { data: {} }
    })
    await router.push('/vault/vault-1/storage')
    await router.isReady()
    const wrapper = mount(StorageView, { global: { plugins: [router] } })
    await flushPromises()
    return wrapper
  }

  const cardsOf = (wrapper: VueWrapper) => wrapper.findAllComponents({ name: 'StorageItemCard' })
  const cardOf = (wrapper: VueWrapper) => wrapper.findComponent({ name: 'StorageItemCard' })

  const clickTab = async (wrapper: VueWrapper, label: string) => {
    // reka-ui TabsTrigger activates on mousedown (left button), not click
    const trigger = wrapper.findAll('button').find((button) => button.text().includes(label))!
    await trigger.trigger('mousedown')
    await flushPromises()
  }

  /** Mount with one sealed supply, switch to its tab and open the preview. */
  async function openPreview(item: Ov) {
    const wrapper = await mountWith(withSupplies(item))
    await clickTab(wrapper, 'Supplies')
    cardOf(wrapper).vm.$emit('open')
    await flushPromises()
    return wrapper
  }

  it.each([
    ['rusting', 0, 0.02],
    ['stable', 2, 0],
    ['improving', 4, 0.02],
  ] as const)(
    'shows the %s maintenance badge with workers and trial odds',
    async (mode, workers, chance) => {
      const wrapper = await mountWith(noItems(), {
        enabled: true,
        mode,
        worker_count: workers,
        total_endurance: workers * 10,
        protection_pct: Math.min(workers * 50, 100),
        hourly_chance: chance,
        trial_interval_seconds: 3600,
      })
      expect(wrapper.text()).toContain(mode.charAt(0).toUpperCase() + mode.slice(1))
      expect(wrapper.text()).toContain(
        `${workers} workers · ${(chance * 100).toFixed(1)}% per trial`
      )
    }
  )

  it('hides the maintenance badge when disabled', async () => {
    const wrapper = await mountWith(noItems())
    expect(wrapper.text()).not.toContain('per trial')
  })

  it('opens a pet carrier through its own reveal', async () => {
    vi.mocked(axios.post).mockResolvedValue({
      data: { reward_type: 'pet_carrier', pet: petFixture({ name: 'Husky', rarity: 'rare' }) },
    })
    const wrapper = await openPreview(petCarrier)
    const modal = wrapper.findComponent(PetCarrierOpenModal)
    expect(modal.props('show')).toBe(true)
    expect(axios.post).not.toHaveBeenCalled()

    modal.vm.$emit('reveal')
    await flushPromises()
    expect(axios.post).toHaveBeenCalledWith('/api/v1/storage/vault/vault-1/pet-carrier/open', {
      item_id: 'carrier-1',
    })
    expect(modal.props('result')?.pet.name).toBe('Husky')
  })

  it('keeps a lunchbox unopened when its sealed preview is dismissed', async () => {
    vi.mocked(axios.post).mockResolvedValue({ data: lunchboxResult })
    const wrapper = await openPreview(lunchbox)
    const modal = wrapper.findComponent(LunchboxOpenModal)
    expect(modal.props('show')).toBe(true)
    expect(axios.post).not.toHaveBeenCalled()

    modal.vm.$emit('close')
    await flushPromises()
    expect(axios.post).not.toHaveBeenCalled()
    expect(modal.props('show')).toBe(false)
  })

  it('opens only on reveal, ignores repeat reveals and close while waiting, then refreshes inventory', async () => {
    let finish!: (value: unknown) => void
    vi.mocked(axios.post).mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const wrapper = await openPreview(lunchbox)
    const modal = wrapper.findComponent(LunchboxOpenModal)

    modal.vm.$emit('reveal')
    modal.vm.$emit('reveal')
    await flushPromises()
    expect(axios.post).toHaveBeenCalledTimes(1)
    expect(axios.post).toHaveBeenCalledWith('/api/v1/storage/vault/vault-1/lunchbox/open', {
      item_id: 'box-1',
    })

    modal.vm.$emit('close')
    await flushPromises()
    expect(modal.props('show')).toBe(true)
    expect(modal.props('opening')).toBe(true)

    finish({ data: lunchboxResult })
    await flushPromises()
    expect(modal.props('opening')).toBe(false)
    expect(modal.props('result')?.dweller.name).toBe('Lucy')

    modal.vm.$emit('close')
    await flushPromises()
    expect(vaultStore.refreshVault).toHaveBeenCalledWith('vault-1')
  })

  it('keeps opening errors in the sealed preview and lets the player retry', async () => {
    vi.mocked(axios.post).mockRejectedValueOnce(new Error('Not enough storage'))
    const wrapper = await openPreview(lunchbox)
    const modal = wrapper.findComponent(LunchboxOpenModal)

    modal.vm.$emit('reveal')
    await flushPromises()
    expect(modal.props('show')).toBe(true)
    expect(modal.props('result')).toBeNull()
    expect(modal.props('error')).toBe('Not enough storage')

    vi.mocked(axios.post).mockResolvedValueOnce({ data: lunchboxResult })
    modal.vm.$emit('reveal')
    await flushPromises()
    expect(modal.props('error')).toBeNull()
    expect(modal.props('result')?.dweller.name).toBe('Lucy')
  })

  it.each(['sell', 'scrap'] as const)(
    'keeps surviving cards mounted during a %s refresh',
    async (action) => {
      const items = withWeapons([
        { id: 'w1', name: 'Pistol', rarity: 'common', value: 10 },
        { id: 'w2', name: 'Rifle', rarity: 'common', value: 20 },
      ])
      const wrapper = await mountWith(items)
      const cards = cardsOf(wrapper)
      const survivor = cards[1]!.element
      let finishRefresh!: (value: unknown) => void
      vi.mocked(axios.post).mockResolvedValue({ data: {} })
      vi.mocked(axios.get).mockImplementation(async (url: string) => {
        if (url.includes('/maintenance')) return { data: { enabled: false } }
        if (url.includes('/space')) return { data: spaceData }
        return new Promise((resolve) => {
          finishRefresh = resolve
        })
      })

      cards[0]!.vm.$emit(action)
      await flushPromises()
      expect(wrapper.text()).not.toContain('Loading storage...')
      expect(cardsOf(wrapper)[1]!.element).toBe(survivor)
      for (const button of cards[0]!.findAll('button')) {
        expect(button.attributes('disabled')).toBeDefined()
        await button.trigger('click')
      }
      expect(axios.post).toHaveBeenCalledTimes(1)

      finishRefresh({ data: { ...items, weapons: [items.weapons[1]] } })
      await flushPromises()
      expect(cardsOf(wrapper)[0]!.element).toBe(survivor)
      expect(wrapper.text()).not.toContain('Pistol')
      for (const button of cardOf(wrapper).findAll('button')) {
        expect(button.attributes('disabled')).toBeUndefined()
      }
      expect(vaultStore.refreshVault).toHaveBeenCalled()
    }
  )

  const soldUrls = () => vi.mocked(axios.post).mock.calls.map(([url]) => url)

  const equipButton = (wrapper: VueWrapper) =>
    wrapper.findAll('button').find((b) => b.text() === 'Equip')
  const openEquip = async (wrapper: VueWrapper) => {
    await equipButton(wrapper)!.trigger('click')
    await flushPromises()
    return new DOMWrapper(document.querySelector<HTMLElement>('[role="dialog"]')!)
  }
  const recommendation = {
    item_id: 'w2',
    item_name: 'Pipe rifle',
    dweller_id: 'd2',
    dweller_name: 'Jane',
    dweller_level: 8,
    gain_label: '+12 damage',
    gain_value: 12,
  }

  it('offers stack recommendations on the matching card and equips the selected copy only once', async () => {
    const plan = {
      weapons: [
        { ...recommendation, item_id: 'w1', dweller_id: 'd1', dweller_name: 'Max' },
        recommendation,
      ],
      outfits: [],
    }
    const items = withWeapons([
      weaponFixture({ id: 'other', damage_min: 1 }),
      weaponFixture(),
      weaponFixture({ id: 'w2' }),
    ])
    const wrapper = await mountWith(items, undefined, plan)
    expect(wrapper.text()).not.toContain('spare weapons')
    expect(equipButton(cardsOf(wrapper)[0]!)).toBeUndefined()
    const dialog = await openEquip(wrapper)
    expect(dialog.text()).toContain('Max')
    expect(dialog.text()).toContain('+12 damage')
    await dialog
      .findAll('button')
      .find((b) => b.text().includes('Jane'))!
      .trigger('click')
    expect(soldUrls()).toEqual([])
    const confirm = equipButton(dialog)!
    const request = Promise.withResolvers<{ data: unknown }>()
    vi.mocked(axios.post).mockReturnValueOnce(request.promise)
    await confirm.trigger('click')
    await confirm.trigger('click')
    expect(soldUrls()).toEqual(['/api/v1/weapons/d2/equip/w2'])
    items.weapons = [weaponFixture()]
    plan.weapons = []
    request.resolve({ data: { ...weaponFixture({ id: 'w2' }), dweller_id: 'd2' } })
    await flushPromises()
    expect(equipButton(wrapper)).toBeUndefined()
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(mockToast.success).toHaveBeenCalledWith('Weapon equipped successfully!')
  })

  it('shows the outfit room and bonus, supports cancel, and refreshes after rejection', async () => {
    const plan = {
      weapons: [],
      outfits: [
        {
          ...recommendation,
          item_name: 'Vault suit',
          item_id: 'o1',
          room_name: 'Power Generator',
          room_tier: 3,
          gain_label: '+2 STR',
        },
      ],
    }
    const wrapper = await mountWith(withOutfits([outfitFixture()]), undefined, plan)
    await clickTab(wrapper, 'Outfits')
    const dialog = await openEquip(wrapper)
    expect(dialog.text()).toContain('Power Generator T3')
    expect(dialog.text()).toContain('+2 STR')
    await dialog
      .findAll('button')
      .find((b) => b.text() === 'Cancel')!
      .trigger('click')
    await flushPromises()
    expect(soldUrls()).toEqual([])
    const again = await openEquip(wrapper)
    vi.mocked(axios.post).mockRejectedValueOnce(new Error('Dweller away'))
    plan.outfits = []
    await equipButton(again)!.trigger('click')
    await flushPromises()
    expect(soldUrls()).toEqual(['/api/v1/outfits/d2/equip/o1'])
    expect(equipButton(wrapper)).toBeUndefined()
    expect(mockToast.success).not.toHaveBeenCalled()
  })

  it('closes a pending choice when a refresh recommends someone else for the same item', async () => {
    const plan = { weapons: [recommendation], outfits: [] }
    const wrapper = await mountWith(withWeapons([weaponFixture({ id: 'w2' })]), undefined, plan)
    await openEquip(wrapper)
    plan.weapons = [{ ...recommendation, dweller_id: 'd3', dweller_name: 'Lucy' }]
    await useStorageStore().refresh('vault-1')
    await flushPromises()
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    expect(cardOf(wrapper).text()).toContain('Lucy')
    expect(soldUrls()).toEqual([])
  })

  it('keeps the sell and scrap actions when the optional plan fails', async () => {
    const plan = Promise.withResolvers<unknown>()
    const wrapper = await mountWith(withWeapons([weaponFixture()]), undefined, plan.promise)
    plan.reject(new Error('Gear plan offline'))
    await flushPromises()
    expect(equipButton(wrapper)).toBeUndefined()
    expect(cardOf(wrapper).text()).toContain('Sell')
    expect(cardOf(wrapper).text()).toContain('Scrap')
  })

  it('keeps storage usable without recommendations and ignores a late plan after changing vaults', async () => {
    const pending = Promise.withResolvers<unknown>()
    const wrapper = await mountWith(
      withWeapons([weaponFixture({ id: 'w2' })]),
      undefined,
      pending.promise
    )
    expect(equipButton(wrapper)).toBeUndefined()
    await router.push('/vault/vault-2/storage')
    await flushPromises()
    pending.resolve({ weapons: [recommendation], outfits: [] })
    await flushPromises()
    expect(equipButton(wrapper)).toBeUndefined()
    expect(cardOf(wrapper).text()).toContain('Pipe rifle')
  })
  const openSale = async (wrapper: VueWrapper) => {
    await cardOf(wrapper)
      .findAll('button')
      .find((b) => b.text() === 'Sell…')!
      .trigger('click')
    await flushPromises()
    return new DOMWrapper(document.querySelector<HTMLElement>('[role="dialog"]')!)
  }

  const sellStack = async (wrapper: VueWrapper) => {
    const dialog = await openSale(wrapper)
    await dialog.get('[aria-label="Select all"]').trigger('click')
    await dialog.get('button[type="submit"]').trigger('click')
    await flushPromises()
  }

  it('previews a partial sale, rejects invalid quantities and cancels without selling', async () => {
    const wrapper = await mountWith(withWeapons(['a', 'b', 'c'].map((id) => weaponFixture({ id }))))
    const dialog = await openSale(wrapper)
    const quantity = dialog.get('input[type="number"]')
    const confirm = dialog.get('button[type="submit"]')
    for (const invalid of ['0', '4', '1.5', '']) {
      await quantity.setValue(invalid)
      expect(confirm.attributes('disabled')).toBeDefined()
    }
    await quantity.setValue('2')
    expect(dialog.text()).toContain('1 left in storage')
    expect(dialog.text()).toContain('20 caps')
    await dialog
      .findAll('button')
      .find((b) => b.text() === 'Cancel')!
      .trigger('click')
    await flushPromises()
    expect(soldUrls()).toEqual([])
    vi.mocked(axios.post).mockResolvedValue({ data: {} })
    const reopened = await openSale(wrapper)
    expect(reopened.get('input').element.value).toBe('1')
    await reopened.get('[aria-label="Increase quantity"]').trigger('click')
    await reopened.get('button[type="submit"]').trigger('click')
    await flushPromises()
    expect(soldUrls()).toEqual(['/api/v1/weapons/a/sell/', '/api/v1/weapons/b/sell/'])
  })

  it('rechecks a junk stack after a refresh and sells only the adjusted amount', async () => {
    const junk = ['j1', 'j2', 'j3'].map((id) => ({
      id,
      name: 'Desk fan',
      value: 5,
      rarity: 'common',
    }))
    const wrapper = await mountWith({ ...noItems(), junk })
    await clickTab(wrapper, 'Junk')
    const dialog = await openSale(wrapper)
    await dialog.get('[aria-label="Select all"]').trigger('click')
    expect(dialog.text()).toContain('0 left in storage')
    const previousGet = vi.mocked(axios.get).getMockImplementation()!
    vi.mocked(axios.get).mockImplementation((url, config) =>
      url.includes('/items')
        ? Promise.resolve({ data: { ...noItems(), junk: junk.slice(0, 2) } })
        : previousGet(url, config)
    )
    await useStorageStore().refresh('vault-1')
    await flushPromises()
    const confirm = dialog.get('button[type="submit"]')
    expect(confirm.attributes('disabled')).toBeDefined()
    await dialog.get('[aria-label="Decrease quantity"]').trigger('click')
    expect(dialog.text()).toContain('10 caps')
    vi.mocked(axios.post).mockResolvedValue({ data: {} })
    await confirm.trigger('click')
    await flushPromises()
    expect(soldUrls()).toEqual(['/api/v1/junk/j1/sell/', '/api/v1/junk/j2/sell/'])
  })

  it('stacks weapons whose rendered stats are identical and sells the whole stack', async () => {
    const items = withWeapons([
      weaponFixture({ id: 'w1' }),
      weaponFixture({ id: 'w2' }),
      weaponFixture({ id: 'w3', rarity: 'rare', value: 40 }),
    ])
    const wrapper = await mountWith(items)
    const cards = cardsOf(wrapper)
    // Two identical commons stack; only the rarity badge differs on the third.
    expect(cards).toHaveLength(2)
    expect(cards[0]!.props('count')).toBe(2)
    expect(cards[0]!.text()).toContain('10-14')
    expect(cards[1]!.props('count')).toBe(1)

    vi.mocked(axios.post).mockResolvedValue({ data: {} })
    await sellStack(wrapper)
    expect(soldUrls()).toEqual(['/api/v1/weapons/w1/sell/', '/api/v1/weapons/w2/sell/'])
  })

  it('refreshes and says how many sold when a stack sale stops halfway', async () => {
    const wrapper = await mountWith(
      withWeapons([weaponFixture({ id: 'w1' }), weaponFixture({ id: 'w2' })])
    )
    vi.mocked(axios.get).mockClear()
    vi.mocked(axios.post)
      .mockResolvedValueOnce({ data: {} })
      .mockRejectedValueOnce(new Error('Network Error'))

    await sellStack(wrapper)

    expect(mockToast.success).not.toHaveBeenCalled()
    expect(mockToast.warning).toHaveBeenCalledWith(
      'Sold 1 of 2 items. Check your storage for the rest.'
    )
    expect(vi.mocked(axios.get).mock.calls.some(([url]) => url.includes('/items'))).toBe(true)
    expect(vaultStore.refreshVault).toHaveBeenCalledWith('vault-1')
  })

  it('refreshes after a failed sale, since the server may have finished it', async () => {
    const wrapper = await mountWith(withWeapons([weaponFixture({ id: 'w1' })]))
    vi.mocked(axios.get).mockClear()
    vi.mocked(axios.post).mockRejectedValueOnce(new Error('Network Error'))

    cardOf(wrapper).vm.$emit('sell')
    await flushPromises()

    expect(mockToast.warning).not.toHaveBeenCalled()
    expect(vi.mocked(axios.get).mock.calls.some(([url]) => url.includes('/items'))).toBe(true)
    expect(vaultStore.refreshVault).toHaveBeenCalledWith('vault-1')
  })

  it('keeps weapons that differ only in damage as separate rows that sell on their own', async () => {
    const items = withWeapons([
      weaponFixture({ id: 'w1', damage_min: 10, damage_max: 14 }),
      weaponFixture({ id: 'w2', damage_min: 30, damage_max: 40 }),
    ])
    const wrapper = await mountWith(items)
    const cards = cardsOf(wrapper)
    expect(cards).toHaveLength(2)
    expect(cards.every((card) => card.props('count') === 1)).toBe(true)
    expect(cards[0]!.text()).toContain('10-14')
    expect(cards[1]!.text()).toContain('30-40')
    // A single-instance row offers no "Sell…", so the better rifle cannot be swept up unseen.
    expect(wrapper.text()).not.toContain('Sell…')

    vi.mocked(axios.post).mockResolvedValue({ data: {} })
    cards[1]!.vm.$emit('sell')
    await flushPromises()
    expect(soldUrls()).toEqual(['/api/v1/weapons/w2/sell/'])
  })

  it('stacks outfits with identical bonuses but keeps differing bonuses apart', async () => {
    const items = withOutfits([
      outfitFixture({ id: 'o1' }),
      outfitFixture({ id: 'o2' }),
      outfitFixture({ id: 'o3', endurance: 3 }),
    ])
    const wrapper = await mountWith(items)
    await clickTab(wrapper, 'Outfits')
    const cards = cardsOf(wrapper)
    expect(cards).toHaveLength(2)
    expect(cards[0]!.props('count')).toBe(2)
    expect(cards[1]!.props('count')).toBe(1)
    expect(cards[0]!.text()).toContain('+1')
    expect(cards[1]!.text()).toContain('+3')

    vi.mocked(axios.post).mockResolvedValue({ data: {} })
    await sellStack(wrapper)
    cards[1]!.vm.$emit('sell')
    await flushPromises()
    expect(soldUrls()).toEqual([
      '/api/v1/outfits/o1/sell/',
      '/api/v1/outfits/o2/sell/',
      '/api/v1/outfits/o3/sell/',
    ])
  })

  it('does not show a load error when a tick supersedes a sell refresh', async () => {
    const items = withWeapons([{ id: 'w1', name: 'Pistol', rarity: 'common', value: 10 }])
    const wrapper = await mountWith(items)
    const pending: Array<{ url: string; resolve: (response: { data: unknown }) => void }> = []
    vi.mocked(axios.get).mockImplementation(
      (url: string) =>
        new Promise((resolve) => {
          pending.push({ url, resolve })
        })
    )
    vi.mocked(axios.post).mockResolvedValue({ data: {} })

    cardOf(wrapper).vm.$emit('sell')
    await flushPromises()
    expect(pending).toHaveLength(3)
    useStorageStore().refreshIfActive('vault-1')
    expect(pending).toHaveLength(6)

    const complete = ({ url, resolve }: (typeof pending)[number]) =>
      resolve({
        data: url.endsWith('/maintenance')
          ? { enabled: false }
          : url.endsWith('/space')
            ? spaceData
            : items,
      })
    pending.slice(3).forEach(complete)
    await flushPromises()
    pending.slice(0, 3).forEach(complete)
    await flushPromises()
    expect(mockToast.error).not.toHaveBeenCalled()

    // Once the view is gone a tick has nothing left to refresh.
    wrapper.unmount()
    vi.mocked(axios.get).mockClear()
    useStorageStore().refreshIfActive('vault-1')
    expect(axios.get).not.toHaveBeenCalled()
  })

  it('renders returned pets with name and art in the pets tab', async () => {
    const wrapper = await mountWith(
      withPets([
        petFixture(),
        petFixture({ id: 'pet-2', name: 'CX404', image_url: null, rarity: 'rare' }),
      ])
    )
    expect(wrapper.text()).toContain('Pets (2)')
    await clickTab(wrapper, 'Pets')
    expect(wrapper.text()).toContain('Dogmeat')
    expect(wrapper.text()).toContain('CX404')
    expect(wrapper.text()).toContain('Pet • legendary')

    const img = wrapper.find('img')
    expect(img.exists()).toBe(true)
    expect(img.attributes('src')).toContain('dogmeat.png')

    // Pets without art fall back to the paw icon
    const paws = wrapper
      .findAll('.icon-mock')
      .filter((icon) => icon.attributes('data-icon') === 'mdi:paw')
    expect(paws).toHaveLength(1)
  })

  it('shows the pets empty state when no pets are stored', async () => {
    const wrapper = await mountWith({
      ...noItems(),
      junk: [{ id: 'j1', name: 'Desk Fan', rarity: 'common', value: 10 }],
    })
    await clickTab(wrapper, 'Pets')
    expect(wrapper.text()).toContain('No pets Found')
    expect(wrapper.text()).not.toContain('Dogmeat')
  })

  it('offers header help about vault storage', async () => {
    const wrapper = await mountWith(noItems())
    // PageHelp loads asynchronously, so poll instead of assuming mountWith's
    // single flush settles the dynamic import.
    await vi.waitFor(() => {
      expect(wrapper.find('button[aria-label="About Vault Storage"]').exists()).toBe(true)
    })
    expect(wrapper.text()).not.toContain(
      'Storage workers pool END across the vault, including equipment bonuses.'
    )

    await wrapper.find('button[aria-label="About Vault Storage"]').trigger('click')
    await flushPromises()
    expect(document.body.textContent?.replace(/\s+/g, ' ')).toContain(
      'Storage workers pool END across the vault, including equipment bonuses.'
    )
    expect(document.body.textContent?.replace(/\s+/g, ' ')).toContain(
      'eligible weapons have up to a 2% hourly chance'
    )
  })
})
