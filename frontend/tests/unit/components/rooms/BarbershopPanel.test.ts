import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { mountWithSetup } from '../../helpers/mountWithSetup'
import BarbershopPanel from '@/modules/rooms/components/BarbershopPanel.vue'
import { barbershopApi } from '@/modules/rooms/api/barbershop'
import type { BarbershopChangeResponse, BarbershopStatus } from '@/modules/rooms/models/barbershop'
import type { Room } from '@/modules/rooms/models/room'
import type { Dweller, DwellerShort } from '@/modules/dwellers/models/dweller'
import { useVaultStore } from '@/modules/vault/stores/vault'

enableAutoUnmount(afterEach)

vi.mock('@/modules/rooms/api/barbershop', () => ({
  barbershopApi: { getStatus: vi.fn(), changeAppearance: vi.fn() },
}))

vi.mock('@/modules/auth/stores/auth', () => ({
  useAuthStore: () => ({ token: 'test-token' }),
}))

const store = vi.hoisted(() => ({
  filter: {
    allDwellers: [] as DwellerShort[],
    dwellers: [] as DwellerShort[],
    detailedDwellers: {} as Record<string, Dweller>,
    fetchDwellerDetails: vi.fn(),
    fetchAllDwellers: vi.fn(),
  },
  management: { assignDwellerToRoom: vi.fn(), unassignDwellerFromRoom: vi.fn() },
  generation: { generateDwellerPortrait: vi.fn() },
}))

vi.mock('@/modules/dwellers/stores/dweller', async () => {
  const { reactive } = await import('vue')
  store.filter = reactive(store.filter)
  return {
    useDwellerStore: () => ({
      filter: store.filter,
      generation: store.generation,
      management: store.management,
    }),
  }
})

const BARBER_ID = '99999999-9999-4999-8999-999999999999'
const ADULT_ID = '11111111-1111-4111-8111-111111111111'
const ELDER_ID = '22222222-2222-4222-8222-222222222222'
const CHILD_ID = '33333333-3333-4333-8333-333333333333'
const GHOUL_ID = '44444444-4444-4444-8444-444444444444'
const DEAD_ID = '55555555-5555-4555-8555-555555555555'

const room = (overrides: Partial<Room> = {}): Room =>
  ({
    id: 'room-1',
    name: 'Barbershop',
    category: 'misc.',
    size: 6,
    ability: 'charisma',
    tier: 1,
    ...overrides,
  }) as Room

const dweller = (overrides: Partial<DwellerShort> = {}): DwellerShort =>
  ({
    id: ADULT_ID,
    first_name: 'Ada',
    last_name: 'Adult',
    thumbnail_url: '/static/dweller_thumbnails/FOS_Dw_Default_Human_Male.webp',
    level: 5,
    status: 'idle',
    room_id: 'room-1',
    age_group: 'adult',
    gender: 'male',
    rarity: 'common',
    is_default_portrait: true,
    visual_attributes: { race: 'human', skin_tone: 'Pale', hair_color: 'Blonde' },
    ...overrides,
  }) as DwellerShort

const barberDweller = (): DwellerShort =>
  dweller({ id: BARBER_ID, first_name: 'Boris', last_name: 'Barber', gender: 'female' })

const elder = () =>
  dweller({
    id: ELDER_ID,
    first_name: 'Eve',
    last_name: 'Elder',
    age_group: 'elder',
    gender: 'female',
  })

const status = (overrides: Partial<BarbershopStatus> = {}): BarbershopStatus => ({
  room_id: 'room-1',
  built: true,
  staffed: true,
  fee: 350,
  skin_fee: 200,
  hair_fee: 150,
  dye_surcharge: 150,
  vault_caps: 1000,
  skin_tones: ['Pale', 'Tan', 'Brown', 'Ebony'],
  hair_colors: ['blonde', 'brunette', 'black', 'brown', 'red', 'gray', 'violet', 'aurora'],
  ...overrides,
})

const changeResponse = (
  updated: DwellerShort,
  overrides: Partial<BarbershopChangeResponse> = {}
): BarbershopChangeResponse => ({
  dweller: updated as Dweller,
  portrait_updated: true,
  fee: 200,
  remaining_caps: 800,
  ...overrides,
})

const seedRoster = (dwellers: DwellerShort[]) => {
  store.filter.allDwellers = [...dwellers]
  store.filter.dwellers = [...dwellers]
}

const mountPanel = (clients: DwellerShort[] = [dweller()], barber = barberDweller()) => {
  const assigned = [barber, ...clients]
  seedRoster(assigned)
  return mountWithSetup(BarbershopPanel, {
    props: { vaultId: 'vault-1', room: room(), assignedDwellers: assigned },
  })
}

/** An unstaffed panel whose picker reads from `roster`. */
const mountEmpty = (roster: DwellerShort[] = []) => {
  store.filter.dwellers = roster
  return mountWithSetup(BarbershopPanel, {
    props: { vaultId: 'vault-1', room: room(), assignedDwellers: [] },
  })
}

const openPicker = async (wrapper: VueWrapper, slot: 'worker' | 'client') => {
  await wrapper.get(`button[aria-label^="Choose ${slot}"]`).trigger('click')
  await flushPromises()
}

const pick = async (wrapper: VueWrapper, testId: string) => {
  await wrapper.get(`[data-testid="${testId}"]`).trigger('click')
  await flushPromises()
}

const slot = (wrapper: VueWrapper, name: 'Worker' | 'Client') =>
  wrapper.get(`[aria-label="${name} slot"]`).text()

const feeText = (wrapper: VueWrapper) => wrapper.get('[data-testid="barbershop-change-fee"]').text()

const portraitSrc = (wrapper: VueWrapper): string =>
  wrapper.get('[data-testid="barbershop-portrait"] img').attributes('src') ?? ''

const saveButton = (wrapper: VueWrapper) =>
  wrapper.get('[data-testid="barbershop-save"]').element as HTMLButtonElement

const waitingIds = (wrapper: VueWrapper) =>
  wrapper
    .findAll('[data-testid="barbershop-waiting-row"]')
    .map((row) => row.attributes('data-dweller-id'))

describe('BarbershopPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    store.management.assignDwellerToRoom.mockReset()
    store.management.unassignDwellerFromRoom.mockReset()
    store.filter.allDwellers = []
    store.filter.dwellers = []
    store.filter.detailedDwellers = {}
    store.filter.fetchDwellerDetails.mockResolvedValue(null)
    store.filter.fetchAllDwellers.mockImplementation(async () => {
      store.filter.allDwellers = [...store.filter.dwellers]
    })
    store.generation.generateDwellerPortrait.mockResolvedValue(null)
    vi.mocked(barbershopApi.getStatus).mockResolvedValue(status())
  })

  it('keeps the barber on their feet at every tier, since the client has the only chair', async () => {
    const wrapper = mountPanel()
    await flushPromises()
    const worker = () => wrapper.getComponent({ name: 'RoomDwellerSlot' }).props('clip')
    expect(worker()).toBe('workFactoryMend')
    await wrapper.setProps({ room: room({ tier: 2 }) })
    expect(worker()).toBe('workFactoryMend')
  })

  it('shows worker and client slots even when the room is empty', async () => {
    vi.mocked(barbershopApi.getStatus).mockResolvedValue(status({ staffed: false }))
    const wrapper = mountEmpty()
    await flushPromises()

    expect(wrapper.get('button[aria-label^="Choose worker"]').text()).toContain('Add worker')
    expect(wrapper.get('button[aria-label^="Choose client"]').text()).toContain('Add client')
  })

  it('assigns a client directly from its slot without also filling the worker slot', async () => {
    const client = dweller({ room_id: null })
    store.management.assignDwellerToRoom.mockResolvedValue({ ...client, room_id: 'room-1' })
    const wrapper = mountEmpty([client])
    await flushPromises()

    await openPicker(wrapper, 'client')
    await pick(wrapper, 'barbershop-client-option')

    expect(store.management.assignDwellerToRoom).toHaveBeenCalledWith(ADULT_ID, 'room-1')
    expect(slot(wrapper, 'Client')).toContain('Ada')
    expect(wrapper.get('button[aria-label^="Choose worker"]').text()).toContain('Add worker')
    expect(wrapper.emitted('changed')).toHaveLength(1)
  })

  it('keeps an empty slot and the picker open when assignment fails', async () => {
    store.management.assignDwellerToRoom.mockRejectedValueOnce(new Error('Room is full'))
    const wrapper = mountEmpty([dweller({ room_id: null })])
    await flushPromises()

    await openPicker(wrapper, 'worker')
    await pick(wrapper, 'barbershop-barber-option')

    expect(wrapper.get('button[aria-label^="Choose worker"]').text()).toContain('Add worker')
    expect(wrapper.get('[role="alert"]').text()).toContain('Room is full')
    expect(wrapper.find('[data-testid="barbershop-barber-option"]').exists()).toBe(true)
    expect(wrapper.emitted('changed')).toBeUndefined()
  })

  it('ignores an assignment completion after switching rooms', async () => {
    const client = dweller({ room_id: null })
    let finish!: (value: Dweller) => void
    store.management.assignDwellerToRoom.mockImplementationOnce(
      () => new Promise((resolve) => (finish = resolve))
    )
    const wrapper = mountEmpty([client])
    await flushPromises()

    await openPicker(wrapper, 'client')
    await pick(wrapper, 'barbershop-client-option')
    await wrapper.setProps({ room: room({ id: 'room-2' }), assignedDwellers: [] })
    finish({ ...client, room_id: 'room-1' } as Dweller)
    await flushPromises()

    expect(wrapper.get('button[aria-label^="Choose client"]').text()).toContain('Add client')
    expect(wrapper.get('button[aria-label^="Choose worker"]').text()).toContain('Add worker')
    expect(wrapper.emitted('changed')).toBeUndefined()
  })

  it('ignores old status after switching rooms', async () => {
    let finish!: (value: BarbershopStatus) => void
    vi.mocked(barbershopApi.getStatus).mockImplementationOnce(
      () => new Promise((resolve) => (finish = resolve))
    )
    const wrapper = mountPanel()
    vi.mocked(barbershopApi.getStatus).mockResolvedValue(
      status({ room_id: 'room-2', vault_caps: 250 })
    )

    await wrapper.setProps({ room: room({ id: 'room-2' }), assignedDwellers: [] })
    await flushPromises()
    finish(status({ vault_caps: 9999 }))
    await flushPromises()

    expect(wrapper.get('[data-testid="barbershop-caps"]').text()).toBe('250')
  })

  it('unassigns a worker without putting the client into the worker slot', async () => {
    store.management.unassignDwellerFromRoom.mockResolvedValue({})
    const wrapper = mountPanel()
    await flushPromises()

    await wrapper.get('button[aria-label="Unassign Boris Barber from Barbershop"]').trigger('click')
    await flushPromises()

    expect(store.management.unassignDwellerFromRoom).toHaveBeenCalledWith(BARBER_ID)
    expect(wrapper.get('button[aria-label^="Choose worker"]').text()).toContain('Add worker')
    expect(slot(wrapper, 'Client')).toContain('Ada')
  })

  it('shows roster-load errors with a retry instead of an empty-picker message', async () => {
    const wrapper = mountPanel()
    await flushPromises()
    store.filter.fetchAllDwellers.mockRejectedValueOnce(new Error('Roster unavailable'))

    await openPicker(wrapper, 'worker')
    expect(wrapper.get('[role="alert"]').text()).toContain('Roster unavailable')

    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Retry dwellers')!
      .trigger('click')
    await flushPromises()

    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-testid="barbershop-barber-option"]')).toHaveLength(2)
  })

  it('keeps a worker outside the sidebar filter when the visible client is assigned', async () => {
    const worker = barberDweller()
    const client = dweller({ room_id: null })
    store.filter.dwellers = [client]
    store.filter.fetchAllDwellers.mockImplementation(async () => {
      store.filter.allDwellers = [worker, client]
    })
    const wrapper = mountEmpty([client])
    await flushPromises()

    await openPicker(wrapper, 'worker')
    await pick(wrapper, 'barbershop-barber-option')
    await wrapper.setProps({ assignedDwellers: [{ ...client, room_id: 'room-1' }] })

    expect(slot(wrapper, 'Worker')).toContain('Boris')
  })

  it('keeps the worker selected when unassignment is rejected', async () => {
    store.management.unassignDwellerFromRoom.mockRejectedValueOnce(new Error('Worker is busy'))
    const wrapper = mountPanel()
    await flushPromises()

    await wrapper.get('button[aria-label="Unassign Boris Barber from Barbershop"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toContain('Worker is busy')
    expect(slot(wrapper, 'Worker')).toContain('Boris')
    expect(wrapper.emitted('changed')).toBeUndefined()
  })

  it('shows neutral status placeholders until the Barbershop status loads', async () => {
    vi.mocked(barbershopApi.getStatus).mockReturnValue(new Promise<BarbershopStatus>(() => {}))
    const wrapper = mountPanel()
    await flushPromises()

    expect(wrapper.get('[data-testid="barbershop-staffing"]').text()).toBe('—')
    expect(wrapper.get('[data-testid="barbershop-chair"]').text()).toBe('—')
  })

  it('shows the assignment hint and disables saving while unstaffed', async () => {
    vi.mocked(barbershopApi.getStatus).mockResolvedValue(status({ staffed: false }))
    const wrapper = mountPanel()
    await flushPromises()

    expect(wrapper.get('[data-testid="barbershop-unstaffed"]').text()).toContain(
      'Assign at least one dweller to the Barbershop first.'
    )
    expect(saveButton(wrapper).disabled).toBe(true)
  })

  it('puts the barber and customer in exclusive chairs and leaves everyone else waiting', async () => {
    const wrapper = mountPanel([dweller({ id: ADULT_ID, first_name: 'Ada' }), elder()])
    await flushPromises()

    expect(slot(wrapper, 'Worker')).toContain('Boris')
    expect(slot(wrapper, 'Client')).toContain('Ada')
    expect(wrapper.get('[data-testid="barbershop-waiting-row"]').text()).toContain('Eve Elder')
    expect(waitingIds(wrapper)).toEqual([ELDER_ID])
  })

  it('never offers the barber as a customer in the waiting room', async () => {
    const wrapper = mountPanel([dweller({ id: ADULT_ID, first_name: 'Ada' }), elder()])
    await flushPromises()

    await openPicker(wrapper, 'worker')
    await wrapper
      .get(`[data-testid="barbershop-barber-option"][data-dweller-id="${ADULT_ID}"]`)
      .trigger('click')
    await flushPromises()

    expect(slot(wrapper, 'Worker')).toContain('Ada')
    expect(slot(wrapper, 'Client')).toContain('Eve')
    expect(wrapper.get('[data-testid="barbershop-waiting-row"]').text()).toContain('Boris Barber')
    expect(waitingIds(wrapper)).not.toContain(ADULT_ID)
  })

  it('does not allow children, non-humans or the dead into customer chairs', async () => {
    const wrapper = mountPanel([
      dweller({ id: ADULT_ID, first_name: 'Ada' }),
      dweller({ id: CHILD_ID, first_name: 'Kid', age_group: 'child' }),
      dweller({
        id: GHOUL_ID,
        first_name: 'Ghoul',
        visual_attributes: { race: 'ghoul', skin_tone: 'Pale', hair_color: 'Blonde' },
      }),
      dweller({ id: DEAD_ID, first_name: 'Gone', status: 'dead' }),
    ])
    await flushPromises()

    expect(waitingIds(wrapper)).not.toContain(CHILD_ID)
    expect(waitingIds(wrapper)).not.toContain(GHOUL_ID)
    expect(waitingIds(wrapper)).not.toContain(DEAD_ID)

    await openPicker(wrapper, 'worker')
    const barberIds = wrapper
      .findAll('[data-testid="barbershop-barber-option"]')
      .map((row) => row.attributes('data-dweller-id'))
    expect(barberIds).toContain(GHOUL_ID)
    expect(barberIds).not.toContain(CHILD_ID)
    expect(barberIds).not.toContain(DEAD_ID)
  })

  it('allows a Gen-3 synth into a customer chair', async () => {
    const synthId = '66666666-6666-4666-8666-666666666666'
    const waitingSynthId = '77777777-7777-4777-8777-777777777777'
    const synth = {
      race: 'synth',
      state_of_being: 'gen_3',
      skin_tone: 'Pale',
      hair_color: 'Blonde',
    }
    const wrapper = mountPanel([
      dweller({ id: synthId, first_name: 'Synth', visual_attributes: synth }),
      dweller({ id: waitingSynthId, first_name: 'Waiting Synth', visual_attributes: synth }),
    ])
    await flushPromises()

    expect(waitingIds(wrapper)).toContain(waitingSynthId)
  })

  it('keeps saving disabled until an appearance value actually changes', async () => {
    const wrapper = mountPanel()
    await flushPromises()

    expect(saveButton(wrapper).disabled).toBe(true)
    expect(feeText(wrapper)).toBe('0 caps')
    expect(wrapper.get('[data-testid="barbershop-save"]').text()).toContain('No changes to save')

    await wrapper.get('[data-testid="barbershop-skin-swatch"][data-value="Tan"]').trigger('click')

    expect(saveButton(wrapper).disabled).toBe(false)
    expect(feeText(wrapper)).toBe('200 caps')
    expect(wrapper.get('[data-testid="barbershop-save"]').text()).toContain(
      'Save appearance (200 caps)'
    )
  })

  it('charges hair and combined changes at their separate prices', async () => {
    const wrapper = mountPanel()
    await flushPromises()

    await wrapper.get('[data-testid="barbershop-hair-swatch"][data-value="Black"]').trigger('click')
    expect(feeText(wrapper)).toBe('150 caps')

    await wrapper.get('[data-testid="barbershop-skin-swatch"][data-value="Brown"]').trigger('click')
    expect(feeText(wrapper)).toBe('350 caps')
    expect(wrapper.get('[data-testid="barbershop-save"]').text()).toContain(
      'Save appearance (350 caps)'
    )
  })

  it('saves only the changed skin tone and disables saving afterwards', async () => {
    const updated = dweller({
      visual_attributes: { race: 'human', skin_tone: 'Tan', hair_color: 'Blonde' },
      thumbnail_url:
        '/static/dweller_thumbnails/variants/adult/FOS_Dw_Default_Human_Male_SkinTan_HairBlonde.webp',
    })
    vi.mocked(barbershopApi.changeAppearance).mockResolvedValue(changeResponse(updated))

    const wrapper = mountPanel()
    await flushPromises()
    const applyCaps = vi.spyOn(useVaultStore(), 'applyCaps')

    await wrapper.get('[data-testid="barbershop-skin-swatch"][data-value="Tan"]').trigger('click')
    await wrapper.get('[data-testid="barbershop-save"]').trigger('click')
    await flushPromises()

    expect(barbershopApi.changeAppearance).toHaveBeenCalledWith('room-1', ADULT_ID, {
      skin_tone: 'Tan',
      hair_color: 'Blonde',
    })
    expect(applyCaps).toHaveBeenCalledWith('vault-1', 800)
    expect(wrapper.get('[data-testid="barbershop-caps"]').text()).toBe('800')
    expect(feeText(wrapper)).toBe('0 caps')
    expect(saveButton(wrapper).disabled).toBe(true)
    expect(wrapper.emitted('changed')).toHaveLength(1)
  })

  it('does not apply caps when the session changed while saving', async () => {
    const updated = dweller({
      visual_attributes: { race: 'human', skin_tone: 'Tan', hair_color: 'Blonde' },
    })
    let resolveChange!: (value: unknown) => void
    vi.mocked(barbershopApi.changeAppearance).mockReturnValueOnce(
      new Promise((resolve) => (resolveChange = resolve)) as never
    )

    const wrapper = mountPanel()
    await flushPromises()
    const applyCaps = vi.spyOn(useVaultStore(), 'applyCaps')

    await wrapper.get('[data-testid="barbershop-skin-swatch"][data-value="Tan"]').trigger('click')
    await wrapper.get('[data-testid="barbershop-save"]').trigger('click')
    useVaultStore().clearSession()
    resolveChange(changeResponse(updated))
    await flushPromises()

    expect(applyCaps).not.toHaveBeenCalled()
  })

  it.each([
    [true, '/static/dweller_thumbnails/base/FOS_Dw_Default_Human_Female.webp', 'HairAurora.webp'],
    [false, '/static/legendary_dweller_images/FOS_Dw_Piper.png', '/aurora/FOS_Dw_Piper.webp'],
    [
      false,
      '/static/legendary_dweller_images/violet/FOS_Dw_Lucy_MacLean.webp',
      '/aurora/FOS_Dw_Lucy_MacLean.webp',
    ],
  ] as const)('previews both dyes on %s %s', async (standard, url, expected) => {
    const wrapper = mountPanel([dweller({ is_default_portrait: standard, thumbnail_url: url })])
    await flushPromises()
    expect(wrapper.text()).toContain('Nuka Violet')
    await wrapper.get('[data-value="Aurora"]').trigger('click')
    expect(feeText(wrapper)).toBe('300 caps')
    expect(portraitSrc(wrapper)).toContain(expected)
  })

  it('applies a standard mohawk and restores the color swatches after reload', async () => {
    const client = dweller()
    const styled = dweller({
      thumbnail_url:
        '/static/dweller_thumbnails/variants/cuts/FOS_Dw_Default_Human_Male_SkinPale_CutMohawk.webp',
      visual_attributes: { ...client.visual_attributes, hair_style: 'mohawk' },
    })
    vi.mocked(barbershopApi.changeAppearance).mockResolvedValue(changeResponse(styled))
    const wrapper = mountPanel([client])
    await flushPromises()
    await wrapper.get('[aria-label="Raider mohawk"]').trigger('click')
    expect(portraitSrc(wrapper)).toContain('CutMohawk.webp')
    await wrapper.get('[data-testid="barbershop-save"]').trigger('click')
    await flushPromises()
    expect(barbershopApi.changeAppearance).toHaveBeenCalledWith('room-1', ADULT_ID, {
      skin_tone: 'Pale',
      hair_color: 'Blonde',
      hair_cut: 'mohawk',
    })
    expect(saveButton(wrapper).disabled).toBe(true)
    wrapper.unmount()
    const reopened = mountPanel([styled])
    await flushPromises()
    expect(reopened.get('[aria-label="Raider mohawk"]').attributes('aria-pressed')).toBe('true')
    await reopened.get('[data-value="Red"]').trigger('click')
    expect(portraitSrc(reopened)).toContain('HairRed.webp')
    expect(feeText(reopened)).toBe('150 caps')
  })

  it('does not offer paid hair changes on unsupported legendary art', async () => {
    const wrapper = mountPanel([
      dweller({
        is_default_portrait: false,
        thumbnail_url: '/static/legendary_dweller_images/FOS_Dw_Sarah_Lyons.png',
      }),
    ])
    await flushPromises()
    expect(wrapper.find('[data-testid="barbershop-hair-swatch"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Hair changes unavailable')
  })

  it('previews a standard shade in the chair as well as the portrait', async () => {
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('[data-value="Red"]').trigger('click')
    expect(
      wrapper.getComponent({ name: 'RoomPreviewSection' }).props('clientSlot').thumbnail_url
    ).toContain('HairRed.webp')
    expect(
      wrapper.getComponent({ name: 'RoomPreviewSection' }).props('clientSlot').visual_attributes
        .hair_color
    ).toBe('Red')
  })

  it('tints original legendary hair and restores the unmodified portrait', async () => {
    const original = '/static/legendary_dweller_images/FOS_Dw_Piper.png'
    const tinted = original.replace('FOS_', 'red/FOS_')
    const client = dweller({ is_default_portrait: false, thumbnail_url: original })
    vi.mocked(barbershopApi.changeAppearance).mockResolvedValue(
      changeResponse({
        ...client,
        thumbnail_url: tinted,
        visual_attributes: { ...client.visual_attributes, hair_color: 'red' },
      })
    )
    const wrapper = mountPanel([client])
    await flushPromises()
    await wrapper.get('[data-value="Red"]').trigger('click')
    expect(portraitSrc(wrapper)).toContain(tinted)
    await wrapper.get('[data-testid="barbershop-save"]').trigger('click')
    await flushPromises()
    expect(barbershopApi.changeAppearance).toHaveBeenCalledWith('room-1', ADULT_ID, {
      skin_tone: 'Pale',
      hair_color: 'Red',
      tint_hair: true,
    })
    expect(saveButton(wrapper).disabled).toBe(true)
    await wrapper.get('[aria-label="Original hair"]').trigger('click')
    expect(portraitSrc(wrapper)).toContain(original)
    expect(feeText(wrapper)).toBe('150 caps')
  })

  it('previews, saves and restores the female cut for one hair fee', async () => {
    const base = '/static/legendary_dweller_images/'
    const original = base + 'FOS_Dw_Bittercup.png'
    const styled = base + 'spikes/FOS_Dw_Bittercup.webp'
    const client = dweller({ is_default_portrait: false, thumbnail_url: original })
    vi.mocked(barbershopApi.changeAppearance).mockResolvedValue(
      changeResponse({ ...client, thumbnail_url: styled })
    )
    const wrapper = mountPanel([client])
    await flushPromises()
    const cut = wrapper.get('[aria-label="Spiked ponytail"]')
    expect(cut.text()).toBe('Spiked ponytail')
    expect(wrapper.find('[aria-label="Mohawk + beard"]').exists()).toBe(false)
    await cut.trigger('click')
    expect(feeText(wrapper)).toBe('150 caps')
    expect(portraitSrc(wrapper)).toContain(styled)
    await wrapper.get('[data-testid="barbershop-save"]').trigger('click')
    await flushPromises()
    expect(barbershopApi.changeAppearance).toHaveBeenCalledWith('room-1', ADULT_ID, {
      skin_tone: 'Pale',
      hair_color: 'Blonde',
      hair_cut: 'spikes',
    })
    expect(saveButton(wrapper).disabled).toBe(true)
    await wrapper.get('[aria-label="Original hair"]').trigger('click')
    expect(portraitSrc(wrapper)).toContain(original)
    expect(feeText(wrapper)).toBe('150 caps')
  })

  it('clears a selected haircut when regeneration drops legendary support', async () => {
    const base = '/static/legendary_dweller_images/'
    const client = dweller({
      is_default_portrait: false,
      thumbnail_url: base + 'FOS_Dw_Bittercup.png',
    })
    const regenerated = dweller({
      is_default_portrait: false,
      thumbnail_url: '/static/dweller_images/custom/ada-gen.webp',
    })
    vi.mocked(store.generation.generateDwellerPortrait).mockResolvedValue(regenerated)
    vi.mocked(store.filter.fetchDwellerDetails).mockImplementation(async (id: string) => {
      store.filter.detailedDwellers[id] = regenerated
      return regenerated
    })
    vi.mocked(barbershopApi.changeAppearance).mockResolvedValue(changeResponse(regenerated))

    const wrapper = mountPanel([client]) as VueWrapper
    await flushPromises()
    await wrapper.get('[aria-label="Spiked ponytail"]').trigger('click')
    expect(feeText(wrapper)).toBe('150 caps')

    await wrapper.get('[data-testid="barbershop-regenerate"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[aria-label="Spiked ponytail"]').exists()).toBe(false)
    expect(saveButton(wrapper).disabled).toBe(true)

    await wrapper.get('[data-testid="barbershop-skin-swatch"][data-value="Tan"]').trigger('click')
    await wrapper.get('[data-testid="barbershop-save"]').trigger('click')
    await flushPromises()
    expect(barbershopApi.changeAppearance).toHaveBeenCalledWith('room-1', ADULT_ID, {
      skin_tone: 'Tan',
      hair_color: 'Blonde',
    })
  })

  it('preserves custom art and reports it after a real change', async () => {
    const custom = dweller({
      is_default_portrait: false,
      thumbnail_url: '/static/dweller_images/custom/ada.webp',
    })
    const updated = dweller({
      is_default_portrait: false,
      thumbnail_url: '/static/dweller_images/custom/ada-new.webp',
      visual_attributes: { race: 'human', skin_tone: 'Ebony', hair_color: 'Black' },
    })
    vi.mocked(barbershopApi.changeAppearance).mockResolvedValue(
      changeResponse(updated, { portrait_updated: false, remaining_caps: 650 })
    )

    const wrapper = mountPanel([custom])
    await flushPromises()

    expect(wrapper.find('[data-value="Aurora"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Custom portrait preserved when saving.')

    await wrapper.get('[data-testid="barbershop-skin-swatch"][data-value="Ebony"]').trigger('click')
    await wrapper.get('[data-testid="barbershop-hair-swatch"][data-value="Black"]').trigger('click')
    await wrapper.get('[data-testid="barbershop-save"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="barbershop-caps"]').text()).toBe('650')
    expect(wrapper.emitted('changed')).toHaveLength(1)
    expect(store.filter.allDwellers.find((entry) => entry.id === ADULT_ID)?.thumbnail_url).toBe(
      '/static/dweller_images/custom/ada-new.webp'
    )
    expect(store.filter.detailedDwellers[ADULT_ID]).toEqual(updated)
  })

  it.each([
    {
      label: 'a curated dweller',
      expectedAction: 'Generate custom portrait',
      start: () => dweller(),
      refreshedId: ADULT_ID,
      asserts: (wrapper: VueWrapper) => {
        expect(wrapper.emitted('changed')).toHaveLength(1)
      },
    },
    {
      label: 'an existing custom portrait',
      expectedAction: 'Regenerate custom portrait',
      start: () =>
        dweller({
          is_default_portrait: false,
          thumbnail_url: '/static/dweller_images/custom/ada.webp',
        }),
      refreshedId: ADULT_ID,
      asserts: (wrapper: VueWrapper) => {
        expect(store.generation.generateDwellerPortrait).toHaveBeenCalledWith(ADULT_ID)
        expect(store.filter.fetchDwellerDetails).toHaveBeenCalledWith(ADULT_ID, true)
        expect(wrapper.emitted('changed')).toHaveLength(1)
      },
    },
  ])(
    'generates a custom portrait for $label, refreshes details and cache-busts the preview',
    async (row) => {
      const start = row.start()
      const generated = {
        ...start,
        thumbnail_url: '/static/dweller_images/custom/ada-gen.webp',
        is_default_portrait: false,
      } as Dweller
      const refreshed = {
        ...start,
        thumbnail_url: '/static/dweller_images/custom/ada-fresh.webp',
        is_default_portrait: false,
      } as Dweller
      store.generation.generateDwellerPortrait.mockResolvedValue(generated)
      store.filter.fetchDwellerDetails.mockImplementation(async (id: string) => {
        store.filter.detailedDwellers[id] = refreshed
        return refreshed
      })

      const wrapper = mountPanel([start])
      await flushPromises()

      const action = wrapper.get('[data-testid="barbershop-regenerate"]')
      expect(action.text()).toBe(row.expectedAction)
      await action.trigger('click')
      await flushPromises()

      expect(portraitSrc(wrapper)).toContain('ada-fresh.webp?v=1')
      expect(
        store.filter.allDwellers.find((entry) => entry.id === row.refreshedId)?.thumbnail_url
      ).toBe('/static/dweller_images/custom/ada-fresh.webp')
      expect(
        store.filter.allDwellers.find((entry) => entry.id === row.refreshedId)?.is_default_portrait
      ).toBe(false)
      row.asserts(wrapper)
    }
  )
})
