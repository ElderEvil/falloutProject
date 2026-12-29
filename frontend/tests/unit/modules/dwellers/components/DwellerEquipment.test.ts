import { describe, it, expect, vi, beforeEach, afterEach } from 'vite-plus/test'
import { enableAutoUnmount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { ref, reactive, nextTick } from 'vue'
import DwellerEquipment from '@/modules/dwellers/components/DwellerEquipment.vue'
import {
  createMockDwellerDetailContext,
  mountWithDwellerContext,
} from '../../../helpers/dwellerDetailContext'
import { makeDweller as rosterDweller } from '../../../helpers/dwellerFixtures'
import type { Dweller } from '@/modules/dwellers/models/dweller'
import type { DwellerDetailContext } from '@/modules/dwellers/components/DwellerDetailContext'
import DwellerCollectibles from '@/modules/dwellers/components/DwellerCollectibles.vue'
import { getDwellerCollectibles } from '@/modules/dwellers/api/collectibles'

enableAutoUnmount(afterEach)

const equipmentFetch = vi.hoisted(() => ({
  weapons: vi.fn(),
  outfits: vi.fn(),
  equipOutfit: vi.fn(),
}))
const availableOutfitsMock = vi.hoisted(() => vi.fn(() => [] as Record<string, unknown>[]))

vi.mock('@/modules/combat/stores/equipment', () => ({
  useEquipmentStore: () => ({
    fetchWeapons: equipmentFetch.weapons,
    fetchOutfits: equipmentFetch.outfits,
    getAvailableWeapons: vi.fn().mockReturnValue([]),
    getAvailableOutfits: availableOutfitsMock,
    equipWeapon: vi.fn().mockResolvedValue(undefined),
    equipOutfit: equipmentFetch.equipOutfit,
    unequipWeapon: vi.fn().mockResolvedValue(undefined),
    unequipOutfit: vi.fn().mockResolvedValue(undefined),
  }),
}))

const petsStoreMock = vi.hoisted(() => ({
  fetchPets: vi.fn(),
  getAvailablePets: vi.fn(),
  equipPet: vi.fn(),
  unequipPet: vi.fn(),
}))

vi.mock('@/modules/pets/stores/pets', () => ({
  usePetsStore: () => petsStoreMock,
}))

vi.mock('@/modules/dwellers/api/collectibles', () => ({ getDwellerCollectibles: vi.fn() }))

vi.mock('@/modules/auth/stores/auth', () => ({
  useAuthStore: () => ({
    token: 'test-token',
    isAuthenticated: true,
    sessionGeneration: 0,
  }),
}))

const makeDweller = (overrides: Partial<Dweller> = {}): Dweller =>
  rosterDweller({
    gender: 'male',
    status: 'idle',
    weapon: null,
    outfit: null,
    pet: null,
    ...overrides,
  }) as Dweller

const zeroEffect = {
  strength: 0,
  perception: 0,
  endurance: 0,
  charisma: 0,
  intelligence: 0,
  agility: 0,
  luck: 0,
  max_health: 0,
  damage_pct: 0,
  incident_response_pct: 0,
  radiation_resist_pct: 0,
  happiness: 0,
  caps_pct: 0,
  xp_pct: 0,
  training_speed_pct: 0,
}

const makePet = (overrides: Record<string, unknown> = {}) => ({
  id: 'pet-1',
  name: 'Dogmeat',
  rarity: 'rare',
  value: 100,
  image_url: null,
  dweller_id: 'dweller-1',
  storage_id: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  effect: { ...zeroEffect },
  ...overrides,
})

const equippableStub = {
  template:
    "<button :class=\"itemType === 'pet' ? 'pet-slot' : 'equip-slot'\" @click=\"$emit(equipped ? 'unequip' : 'equip')\"></button>",
  props: ['item', 'itemType', 'equipped', 'showActions', 'disabled', 'rootClass'],
}

const sharedStubs = {
  Icon: true,
  Teleport: { template: '<div><slot /></div>' },
  EquippableItemCard: equippableStub,
}

const petCardOf = (wrapper: VueWrapper) =>
  wrapper
    .findAllComponents(sharedStubs.EquippableItemCard)
    .find((card) => card.props('itemType') === 'pet')!

function mountEquip(
  dweller: Dweller,
  override: Partial<DwellerDetailContext> = {},
  stubs: Record<string, unknown> = {}
): VueWrapper {
  const ctx = createMockDwellerDetailContext({
    dweller: ref(dweller) as never,
    vaultId: ref('v1') as never,
    ...override,
  })
  return mountWithDwellerContext(DwellerEquipment, {
    context: ctx,
    global: {
      stubs: { ...sharedStubs, ...stubs },
    },
  })
}

const openSlot = async (wrapper: VueWrapper, index: number) => {
  await wrapper.findAll('button.empty-slot')[index]!.trigger('click')
  await flushPromises()
  await nextTick()
  await flushPromises()
}

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
  availableOutfitsMock.mockReturnValue([])
  equipmentFetch.weapons.mockResolvedValue(undefined)
  equipmentFetch.outfits.mockResolvedValue(undefined)
  petsStoreMock.fetchPets.mockResolvedValue([])
  petsStoreMock.getAvailablePets.mockReturnValue([])
  petsStoreMock.equipPet.mockResolvedValue(undefined)
  petsStoreMock.unequipPet.mockResolvedValue(undefined)
  // The collectibles child loads on mount; default to none so unrelated tests stay offline.
  vi.mocked(getDwellerCollectibles).mockResolvedValue([])
})

describe('DwellerEquipment', () => {
  it.each(['child', 'teen'] as const)(
    'allows a %s to remove existing gear but not replace it',
    async (age_group) => {
      const dweller = ref(
        makeDweller({
          age_group,
          weapon: { id: 'weapon-1' } as never,
          outfit: { id: 'outfit-1' } as never,
          pet: makePet() as never,
        })
      )
      const ctx = createMockDwellerDetailContext({ dweller: dweller as never })
      const wrapper = mountEquip(dweller.value, ctx, {})
      const cards = wrapper
        .findAllComponents(sharedStubs.EquippableItemCard)
        .filter((card) => card.props('itemType') !== 'pet')
      expect(cards).toHaveLength(2)
      expect(cards.every((card) => card.props('showActions'))).toBe(true)
      expect(petCardOf(wrapper).props('showActions')).toBe(true)

      for (const button of wrapper.findAll('button.equip-slot, button.pet-slot')) {
        await button.trigger('click')
      }
      await flushPromises()

      expect(ctx.actions.refresh).toHaveBeenCalledTimes(3)
      expect(petsStoreMock.unequipPet).toHaveBeenCalledWith('pet-1')

      dweller.value = makeDweller({ age_group })
      await nextTick()
      expect(
        wrapper
          .findAll('button.empty-slot')
          .every((button) => button.attributes('disabled') !== undefined)
      ).toBe(true)
    }
  )

  it.each(['exploring', 'questing'] as const)(
    'blocks removal of existing gear while %s',
    async (status) => {
      const ctx = createMockDwellerDetailContext()
      const wrapper = mountEquip(
        makeDweller({
          age_group: 'teen',
          status,
          weapon: { id: 'weapon-1' } as never,
          outfit: { id: 'outfit-1' } as never,
          pet: makePet() as never,
        }),
        { actions: ctx.actions },
        {}
      )
      const cards = wrapper
        .findAllComponents(sharedStubs.EquippableItemCard)
        .filter((card) => card.props('itemType') !== 'pet')
      expect(cards).toHaveLength(2)
      expect(cards.every((card) => !card.props('showActions'))).toBe(true)
      expect(petCardOf(wrapper).props('showActions')).toBe(false)

      for (const button of wrapper.findAll('button.equip-slot, button.pet-slot')) {
        await button.trigger('click')
      }
      await flushPromises()

      expect(ctx.actions.refresh).not.toHaveBeenCalled()
      expect(petsStoreMock.unequipPet).not.toHaveBeenCalled()
    }
  )

  it.each(['child', 'teen'] as const)('blocks all equipment for a %s', (age_group) => {
    const wrapper = mountEquip(makeDweller({ age_group }))

    expect(wrapper.findAll('button.empty-slot')).toHaveLength(3)
    expect(
      wrapper
        .findAll('button.empty-slot')
        .every((button) => button.attributes('disabled') !== undefined)
    ).toBe(true)
    expect(wrapper.text()).toContain('Equipment unlocks at adulthood')
  })

  it.each(['male', 'female'] as const)(
    'offers only compatible outfits for a %s dweller',
    async (gender) => {
      availableOutfitsMock.mockReturnValue([
        { id: 'male', gender: 'male' },
        { id: 'female', gender: 'female' },
        { id: 'unisex', gender: null },
        { id: 'unspecified' },
      ])
      const wrapper = mountEquip(
        makeDweller({ gender }),
        {},
        {
          TerminalModal: { template: '<div v-if="open"><slot /></div>', props: ['open'] },
          EquippableItemCard: {
            template: '<div class="outfit-option" :data-id="item.id" />',
            props: ['item'],
          },
        }
      )

      await wrapper.findAll('button.empty-slot')[1]!.trigger('click')

      const outfits = wrapper.findAll('.outfit-option').map((card) => card.attributes('data-id'))
      expect(outfits).toEqual([gender, 'unisex', 'unspecified'])
    }
  )

  const outfitPickerStubs = {
    TerminalModal: { template: '<div v-if="open"><slot /></div>', props: ['open'] },
    EquippableItemCard: {
      template: '<div class="outfit-option" :data-id="item.id" />',
      props: ['item'],
    },
  }

  const openOutfitPicker = async (wrapper: VueWrapper) => {
    await wrapper.findAll('button.empty-slot')[1]!.trigger('click')
    await flushPromises()
  }

  const powerRoom = {
    name: 'Power Generator',
    ability: 'strength',
    category: 'production',
  }

  it('anchors the guide to actionable equipment buttons only', () => {
    const wrapper = mountEquip(makeDweller())
    for (const item of ['weapon', 'outfit']) {
      expect(wrapper.get(`[data-onboarding="dweller-${item}"]`).element.tagName).toBe('BUTTON')
    }
    expect(
      mountEquip(makeDweller({ status: 'exploring' }))
        .find('[data-onboarding]')
        .exists()
    ).toBe(false)
  })

  it('ranks the outfit picker for the stat of the dweller room and explains the order', async () => {
    availableOutfitsMock.mockReturnValue([
      { id: 'lucky', name: 'Lucky Formal Wear', luck: 3 },
      { id: 'power', name: 'Power Armor', strength: 3, endurance: 1 },
      { id: 'vault', name: 'Vault Suit', strength: 2, agility: 1 },
    ])
    const wrapper = mountEquip(makeDweller({ room: powerRoom as never }), {}, outfitPickerStubs)

    await openOutfitPicker(wrapper)

    expect(wrapper.findAll('.outfit-option').map((card) => card.attributes('data-id'))).toEqual([
      'power',
      'vault',
      'lucky',
    ])
    expect(wrapper.text()).toContain('Sorted for STRENGTH — this dweller works the Power Generator')
  })

  it('leaves the outfit picker unlabelled when the dweller has no room ability', async () => {
    availableOutfitsMock.mockReturnValue([
      { id: 'lucky', name: 'Lucky Formal Wear', luck: 3 },
      { id: 'power', name: 'Power Armor', strength: 3, endurance: 1 },
    ])
    const wrapper = mountEquip(makeDweller(), {}, outfitPickerStubs)

    await openOutfitPicker(wrapper)

    expect(wrapper.text()).not.toContain('Sorted for')
    expect(wrapper.findAll('.outfit-option').map((card) => card.attributes('data-id'))).toEqual([
      'power',
      'lucky',
    ])
  })

  it('applies the gender filter before ranking the outfits', async () => {
    availableOutfitsMock.mockReturnValue([
      { id: 'male', name: 'Male Suit', gender: 'male', strength: 3 },
      { id: 'female', name: 'Female Suit', gender: 'female', strength: 5 },
      { id: 'unisex', name: 'Unisex Suit', gender: null, strength: 4 },
    ])
    const wrapper = mountEquip(
      makeDweller({ gender: 'male', room: powerRoom as never }),
      {},
      outfitPickerStubs
    )

    await openOutfitPicker(wrapper)

    expect(wrapper.findAll('.outfit-option').map((card) => card.attributes('data-id'))).toEqual([
      'unisex',
      'male',
    ])
  })

  it.each(['exploring', 'questing'] as const)(
    'blocks storage equipment selection while %s',
    async (status) => {
      const dweller = ref(makeDweller({ status }))
      const wrapper = mountEquip(dweller.value, { dweller: dweller as never })

      expect(wrapper.text()).toContain('Return to the vault to change equipment.')
      expect(
        wrapper.findAll('.empty-text').every((label) => label.text() === 'Locked while away')
      ).toBe(true)
      expect(wrapper.text()).not.toContain('Click to equip weapon')
      const slots = wrapper.findAll('button.empty-slot')
      expect(slots).toHaveLength(3)
      for (const slot of slots) {
        expect(slot.attributes('disabled')).toBeDefined()
        await slot.trigger('click')
      }
      expect(wrapper.findComponent({ name: 'Dialog' }).props('open')).toBe(false)

      dweller.value.status = 'idle'
      await nextTick()
      expect(slots[0]!.attributes('disabled')).toBeUndefined()
      expect(wrapper.text()).toContain('Click to equip weapon')

      await slots[0]!.trigger('click')
      expect(wrapper.findComponent({ name: 'Dialog' }).props('open')).toBe(true)

      dweller.value.status = status
      await nextTick()
      expect(wrapper.findComponent({ name: 'Dialog' }).props('open')).toBe(false)

      dweller.value.status = 'idle'
      await nextTick()
      expect(wrapper.findComponent({ name: 'Dialog' }).props('open')).toBe(false)
    }
  )

  it('renders the three labelled slots with their empty prompts', () => {
    const wrapper = mountEquip(makeDweller())

    expect(wrapper.text()).toContain('Weapon')
    expect(wrapper.text()).toContain('Outfit')
    expect(wrapper.text()).toContain('Pet')
    expect(wrapper.text()).toContain('Click to equip weapon')
    expect(wrapper.text()).toContain('Click to equip outfit')
    expect(wrapper.text()).toContain('Click to equip pet')
  })

  it('opens the shared modal when an empty slot is selected', async () => {
    const wrapper = mountEquip(makeDweller())

    await openSlot(wrapper, 0)

    expect(wrapper.findComponent({ name: 'Dialog' }).props('open')).toBe(true)
    expect(wrapper.text()).toContain('Select Weapon')
  })

  it('calls the refresh action when a weapon is unequipped', async () => {
    const ctx = createMockDwellerDetailContext({
      dweller: ref(makeDweller({ weapon: { id: 'w1' } })) as never,
      vaultId: ref('v1') as never,
    })
    const wrapper = mountWithDwellerContext(DwellerEquipment, {
      context: ctx,
      global: { stubs: sharedStubs },
    })

    await flushPromises()
    await wrapper.find('.equip-slot').trigger('click')
    await flushPromises()

    expect(ctx.actions.refresh).toHaveBeenCalledOnce()
  })

  it('renders the equipped pet card with its bonus summary', async () => {
    const wrapper = mountEquip(
      makeDweller({
        pet: makePet({
          effect: { ...zeroEffect, strength: 2, max_health: 50 },
        }) as never,
      }),
      {},
      { EquippableItemCard: false }
    )
    await flushPromises()

    expect(wrapper.text()).toContain('Dogmeat')
    expect(wrapper.text()).toContain('Strength')
    expect(wrapper.text()).toContain('+2')
    expect(wrapper.text()).toContain('Max HP')
    expect(wrapper.text()).toContain('+50')
    expect(wrapper.findAll('[data-slot="badge"]')).toHaveLength(0)
  })

  it('unequips the equipped pet through the store', async () => {
    const wrapper = mountEquip(makeDweller({ pet: makePet() as never }))
    await flushPromises()

    await wrapper.find('.pet-slot').trigger('click')
    await flushPromises()

    expect(petsStoreMock.unequipPet).toHaveBeenCalledWith('pet-1')
  })

  it.each([
    ['succeeds', 'pet-9', false],
    ['fails', null, true],
  ])(
    'equips a pet from the picker that %s, closing the picker only on success',
    async (_outcome, result, staysOpen) => {
      petsStoreMock.getAvailablePets.mockReturnValue([
        makePet({
          id: 'pet-9',
          name: 'CX404',
          storage_id: 'storage-1',
          dweller_id: null,
          effect: {},
        }),
      ])
      petsStoreMock.equipPet.mockResolvedValue(result)
      const wrapper = mountEquip(makeDweller())
      await flushPromises()

      await openSlot(wrapper, 2)
      expect(wrapper.text()).toContain('Select Pet')

      await wrapper.find('.pet-slot').trigger('click')
      await flushPromises()

      expect(petsStoreMock.equipPet).toHaveBeenCalledWith('dweller-1', 'pet-9')
      expect(wrapper.findComponent({ name: 'Dialog' }).props('open')).toBe(staysOpen)
    }
  )

  it('renders the empty state in the pet picker when no pets are available', async () => {
    const wrapper = mountEquip(makeDweller())
    await flushPromises()

    await openSlot(wrapper, 2)

    expect(wrapper.text()).toContain('No pets available')
  })
})

it('refreshes the outfit picker after a reward arrives without remounting the equipment view', async () => {
  const inventory = reactive<Record<string, unknown>[]>([])
  availableOutfitsMock.mockReturnValue(inventory)
  const wrapper = mountEquip(
    makeDweller(),
    {},
    {
      EquippableItemCard: { props: ['item'], template: '<p>{{ item.name }}</p>' },
    }
  )
  await flushPromises()
  equipmentFetch.outfits.mockClear()
  equipmentFetch.outfits.mockImplementation(async () => {
    inventory.push({ id: 'reward', name: 'Wasteland gear' })
  })

  await wrapper.findAll('button.empty-slot')[1]!.trigger('click')
  await flushPromises()

  expect(equipmentFetch.outfits).toHaveBeenCalledWith('v1')
  expect(wrapper.text()).toContain('Wasteland gear')
})

it('keeps a gear submission locked through an away and back status change', async () => {
  const dweller = ref(makeDweller({ status: 'idle' }))
  const pending = Promise.withResolvers<null>()
  availableOutfitsMock.mockReturnValue([{ id: 'o1', name: 'Lab coat' }])
  equipmentFetch.equipOutfit.mockReturnValueOnce(pending.promise)
  const wrapper = mountEquip(dweller.value, { dweller: dweller as never })
  await openSlot(wrapper, 1)
  await wrapper.get('.equip-slot').trigger('click')
  dweller.value.status = 'exploring'
  await nextTick()
  dweller.value.status = 'idle'
  await nextTick()
  const slot = wrapper.findAll('button.empty-slot')[1]!
  expect(slot.attributes('disabled')).toBeDefined()
  await slot.trigger('click')
  expect(wrapper.findComponent({ name: 'TerminalModal' }).props('open')).toBe(false)
  pending.resolve(null)
  await flushPromises()
  expect(slot.attributes('disabled')).toBeUndefined()
})

it('blocks duplicate outfit submissions and leaves the picker open for retry after a rejection', async () => {
  const { actions } = createMockDwellerDetailContext()
  availableOutfitsMock.mockReturnValue([{ id: 'o1', name: 'Lab coat' }])
  let finish!: () => void
  equipmentFetch.equipOutfit.mockReturnValueOnce(
    new Promise<null>((resolve) => {
      finish = () => resolve(null)
    })
  )
  const wrapper = mountEquip(makeDweller(), { actions })
  await openSlot(wrapper, 1)
  const equip = wrapper.get('.equip-slot')
  await equip.trigger('click')
  await equip.trigger('click')
  expect(equipmentFetch.equipOutfit).toHaveBeenCalledOnce()
  finish()
  await flushPromises()
  expect(actions.refresh).not.toHaveBeenCalled()
  expect(wrapper.findComponent({ name: 'TerminalModal' }).props('open')).toBe(true)
  equipmentFetch.equipOutfit.mockResolvedValueOnce({ id: 'o1' })
  await equip.trigger('click')
  await flushPromises()
  expect(actions.refresh).toHaveBeenCalledOnce()
  expect(wrapper.findComponent({ name: 'TerminalModal' }).props('open')).toBe(false)
})

it('does not open a stale picker after switching vaults during its load', async () => {
  const vaultId = ref('v1')
  let finish!: () => void
  const wrapper = mountEquip(makeDweller(), { vaultId: vaultId as never })
  await flushPromises()
  equipmentFetch.outfits.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      })
  )

  await wrapper.findAll('button.empty-slot')[1]!.trigger('click')
  await nextTick()
  expect(wrapper.findComponent({ name: 'TerminalModal' }).props('open')).toBe(true)
  expect(wrapper.text()).toContain('Loading outfits')
  expect(wrapper.text()).not.toContain('No outfits available')
  vaultId.value = 'v2'
  await nextTick()
  finish?.()
  await flushPromises()

  expect(wrapper.findComponent({ name: 'TerminalModal' }).props('open')).toBe(false)
})

describe('DwellerEquipment collectibles', () => {
  it('renders exactly one collectibles view beneath the equipment slots', async () => {
    vi.mocked(getDwellerCollectibles).mockResolvedValue([
      {
        key: 'strength',
        name: 'Strength Bobblehead',
        stat: 'strength',
        amount: 1,
        image: 'bobblehead_images/strength.png',
        location: 'Poseidon Energy',
        found_at: '2026-11-21T00:00:00Z',
      },
    ] as never)

    const wrapper = mountEquip(makeDweller())
    await flushPromises()

    // The parent-child link is what a section-list test cannot prove: drop the embed and this fails.
    const views = wrapper.findAllComponents(DwellerCollectibles)
    expect(views).toHaveLength(1)
    expect(views[0]!.text()).toContain('Strength Bobblehead')
  })
})
