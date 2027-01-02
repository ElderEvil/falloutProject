import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { mountWithSetup } from '../../helpers/mountWithSetup'
import BarbershopPanel from '@/modules/rooms/components/BarbershopPanel.vue'
import { barbershopApi } from '@/modules/rooms/api/barbershop'
import type { BarbershopChangeResponse, BarbershopStatus } from '@/modules/rooms/models/barbershop'
import type { Room } from '@/modules/rooms/models/room'
import type { RoomMainAction } from '@/modules/rooms/models/roomParts'
import type { Dweller, DwellerShort } from '@/modules/dwellers/models/dweller'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { audioManager } from '@/core/audio/audioManager'

enableAutoUnmount(afterEach)

vi.mock('@/modules/rooms/api/barbershop', () => ({
  barbershopApi: { getStatus: vi.fn(), changeAppearance: vi.fn() },
}))

vi.mock('@/core/audio/audioManager', () => ({ audioManager: { play: vi.fn() } }))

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
  generation: { generateDwellerPortrait: vi.fn() },
}))

vi.mock('@/modules/dwellers/stores/dweller', async () => {
  const { reactive } = await import('vue')
  store.filter = reactive(store.filter)
  return {
    useDwellerStore: () => ({
      filter: store.filter,
      generation: store.generation,
    }),
  }
})

const ADULT_ID = '11111111-1111-4111-8111-111111111111'
const ELDER_ID = '22222222-2222-4222-8222-222222222222'
const CHILD_ID = '33333333-3333-4333-8333-333333333333'
const GHOUL_ID = '44444444-4444-4444-8444-444444444444'
const DEAD_ID = '55555555-5555-4555-8555-555555555555'
const AWAY_ID = '77777777-7777-4777-8777-777777777777'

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

const mountEmpty = (roster: DwellerShort[] = []) => {
  seedRoster(roster)
  return mountWithSetup(BarbershopPanel, { props: { vaultId: 'vault-1', room: room() } })
}

const openPicker = async (wrapper: VueWrapper) => {
  await wrapper.get('button[aria-label^="Choose client"]').trigger('click')
  await flushPromises()
}

/** A panel with `client` already in the chair. */
const mountPanel = async (client: DwellerShort = dweller()) => {
  const wrapper = mountEmpty([client])
  await flushPromises()
  await openPicker(wrapper)
  await wrapper.get(`[data-dweller-id="${client.id}"]`).trigger('click')
  await flushPromises()
  return wrapper
}

const chair = (wrapper: VueWrapper) => wrapper.get('[aria-label="Client slot"]').text()
const offered = (wrapper: VueWrapper) =>
  wrapper
    .findAll('[data-testid="barbershop-client-option"]')
    .map((row) => row.attributes('data-dweller-id'))

const feeText = (wrapper: VueWrapper) => wrapper.get('[data-testid="barbershop-change-fee"]').text()

const portraitSrc = (wrapper: VueWrapper): string =>
  wrapper.get('[data-testid="barbershop-portrait"] img').attributes('src') ?? ''

/** The window's bottom bar shows this as its first button. */
const mainAction = (wrapper: VueWrapper) =>
  (wrapper.vm as unknown as { mainAction: RoomMainAction | null }).mainAction!
const save = async (wrapper: VueWrapper) => {
  mainAction(wrapper).run()
  await flushPromises()
}

describe('BarbershopPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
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

  it('has one chair and asks for a client', async () => {
    const wrapper = mountEmpty()
    await flushPromises()

    expect(wrapper.findAllComponents({ name: 'RoomDwellerSlot' })).toHaveLength(1)
    expect(wrapper.text()).toContain('choose a client')
    expect(mainAction(wrapper).label).toBe('Choose a client')
    mainAction(wrapper).run()
    await flushPromises()
    // The list is open: no second button for the same thing.
    expect(mainAction(wrapper)).toBeNull()
    expect(wrapper.text()).toContain('Nobody in the vault can take the chair now.')
  })

  it('seats someone who works elsewhere, and empties the chair again', async () => {
    const wrapper = await mountPanel(dweller({ room_id: 'diner', status: 'working' }))

    expect(chair(wrapper)).toContain('Ada')
    expect(store.filter.allDwellers[0]!.room_id).toBe('diner')
    await wrapper.get('button[aria-label="Clear the chair: Ada Adult"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('button[aria-label="Choose client"]').text()).toContain('Add client')
    expect(store.filter.allDwellers[0]!.room_id).toBe('diner')
  })

  it('offers no save while someone else is being chosen', async () => {
    const wrapper = await mountPanel()
    await wrapper.get('[data-value="Tan"]').trigger('click')
    expect(mainAction(wrapper).label).toContain('Save appearance')

    await openPicker(wrapper)
    expect(mainAction(wrapper)).toBeNull()
    await wrapper.get('button[aria-label="Close client list"]').trigger('click')
    await flushPromises()
    expect(mainAction(wrapper).label).toContain('Save appearance')
  })

  it('offers only human-looking adults who are in the vault', async () => {
    const synthId = '66666666-6666-4666-8666-666666666666'
    const wrapper = mountEmpty([
      dweller(),
      elder(),
      dweller({ id: synthId, visual_attributes: { race: 'synth', state_of_being: 'gen_3' } }),
      dweller({ id: CHILD_ID, age_group: 'child' }),
      dweller({ id: GHOUL_ID, visual_attributes: { race: 'ghoul' } }),
      dweller({ id: DEAD_ID, status: 'dead' }),
      dweller({ id: AWAY_ID, status: 'exploring' }),
    ])
    await flushPromises()
    await openPicker(wrapper)
    expect(offered(wrapper)).toEqual([ADULT_ID, ELDER_ID, synthId])

    await wrapper.get('input[type="search"]').setValue('eve')
    expect(offered(wrapper)).toEqual([ELDER_ID])
    await wrapper.get('input[type="search"]').setValue('nobody')
    expect(wrapper.text()).toContain('No clients match this search.')
  })

  it('ignores old status and empties the chair after switching rooms', async () => {
    let finish!: (value: BarbershopStatus) => void
    vi.mocked(barbershopApi.getStatus).mockImplementationOnce(
      () => new Promise((resolve) => (finish = resolve))
    )
    const wrapper = await mountPanel()
    vi.mocked(barbershopApi.getStatus).mockResolvedValue(
      status({ room_id: 'room-2', vault_caps: 250 })
    )

    await wrapper.setProps({ room: room({ id: 'room-2' }) })
    await flushPromises()
    finish(status({ vault_caps: 9999 }))
    await flushPromises()

    expect(wrapper.get('[data-testid="barbershop-caps"]').text()).toBe('250 caps')
    expect(chair(wrapper)).toContain('Add client')
  })

  it('shows roster-load errors with a retry instead of an empty-picker message', async () => {
    const wrapper = mountEmpty()
    await flushPromises()
    store.filter.fetchAllDwellers.mockRejectedValueOnce(new Error('Roster unavailable'))

    await openPicker(wrapper)
    expect(wrapper.get('[role="alert"]').text()).toContain('Roster unavailable')

    await wrapper
      .findAll('button')
      .find((button) => button.text() === 'Retry dwellers')!
      .trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('shows neutral prices until the Barbershop status loads', async () => {
    vi.mocked(barbershopApi.getStatus).mockReturnValue(new Promise<BarbershopStatus>(() => {}))
    const wrapper = mountEmpty()
    await flushPromises()
    expect(wrapper.get('[data-testid="barbershop-skin-fee"]').text()).toBe('—')
  })

  it('keeps saving disabled until an appearance value actually changes', async () => {
    const wrapper = await mountPanel()
    await flushPromises()

    expect(mainAction(wrapper).disabled).toBe(true)
    expect(feeText(wrapper)).toBe('0 caps')
    expect(mainAction(wrapper).label).toContain('No changes to save')

    await wrapper.get('[data-testid="barbershop-skin-swatch"][data-value="Tan"]').trigger('click')

    expect(mainAction(wrapper).disabled).toBe(false)
    expect(feeText(wrapper)).toBe('200 caps')
    expect(mainAction(wrapper).label).toContain('Save appearance (200 caps)')
  })

  it('charges hair and combined changes at their separate prices', async () => {
    const wrapper = await mountPanel()
    await flushPromises()

    await wrapper.get('[data-testid="barbershop-hair-swatch"][data-value="Black"]').trigger('click')
    expect(feeText(wrapper)).toBe('150 caps')

    await wrapper.get('[data-testid="barbershop-skin-swatch"][data-value="Brown"]').trigger('click')
    expect(feeText(wrapper)).toBe('350 caps')
    expect(mainAction(wrapper).label).toContain('Save appearance (350 caps)')
  })

  it('saves only the changed skin tone and disables saving afterwards', async () => {
    const updated = dweller({
      visual_attributes: { race: 'human', skin_tone: 'Tan', hair_color: 'Blonde' },
      thumbnail_url:
        '/static/dweller_thumbnails/variants/adult/FOS_Dw_Default_Human_Male_SkinTan_HairBlonde.webp',
    })
    vi.mocked(barbershopApi.changeAppearance).mockResolvedValue(changeResponse(updated))

    const wrapper = await mountPanel()
    await flushPromises()
    const applyCaps = vi.spyOn(useVaultStore(), 'applyCaps')

    await wrapper.get('[data-testid="barbershop-skin-swatch"][data-value="Tan"]').trigger('click')
    await save(wrapper)

    expect(barbershopApi.changeAppearance).toHaveBeenCalledWith('room-1', ADULT_ID, {
      skin_tone: 'Tan',
      hair_color: 'Blonde',
    })
    expect(applyCaps).toHaveBeenCalledWith('vault-1', 800)
    expect(wrapper.get('[data-testid="barbershop-caps"]').text()).toBe('800 caps')
    expect(feeText(wrapper)).toBe('0 caps')
    expect(mainAction(wrapper).disabled).toBe(true)
    expect(wrapper.emitted('changed')).toHaveLength(1)
    expect(audioManager.play).toHaveBeenCalledWith('barbershopConfirm', 'ui')
  })

  it('does not apply caps when the session changed while saving', async () => {
    const updated = dweller({
      visual_attributes: { race: 'human', skin_tone: 'Tan', hair_color: 'Blonde' },
    })
    let resolveChange!: (value: unknown) => void
    vi.mocked(barbershopApi.changeAppearance).mockReturnValueOnce(
      new Promise((resolve) => (resolveChange = resolve)) as never
    )

    const wrapper = await mountPanel()
    await flushPromises()
    const applyCaps = vi.spyOn(useVaultStore(), 'applyCaps')

    await wrapper.get('[data-testid="barbershop-skin-swatch"][data-value="Tan"]').trigger('click')
    mainAction(wrapper).run()
    useVaultStore().clearSession()
    resolveChange(changeResponse(updated))
    await flushPromises()

    expect(applyCaps).not.toHaveBeenCalled()
    expect(audioManager.play).not.toHaveBeenCalled()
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
    const wrapper = await mountPanel(dweller({ is_default_portrait: standard, thumbnail_url: url }))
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
    const wrapper = await mountPanel(client)
    await flushPromises()
    await wrapper.get('[aria-label="Raider mohawk"]').trigger('click')
    expect(portraitSrc(wrapper)).toContain('CutMohawk.webp')
    await save(wrapper)
    expect(barbershopApi.changeAppearance).toHaveBeenCalledWith('room-1', ADULT_ID, {
      skin_tone: 'Pale',
      hair_color: 'Blonde',
      hair_cut: 'mohawk',
    })
    expect(mainAction(wrapper).disabled).toBe(true)
    wrapper.unmount()
    const reopened = await mountPanel(styled)
    await flushPromises()
    expect(reopened.get('[aria-label="Raider mohawk"]').attributes('aria-pressed')).toBe('true')
    await reopened.get('[data-value="Red"]').trigger('click')
    expect(portraitSrc(reopened)).toContain('HairRed.webp')
    expect(feeText(reopened)).toBe('150 caps')
  })

  it('does not offer paid hair changes on unsupported legendary art', async () => {
    const wrapper = await mountPanel(
      dweller({
        is_default_portrait: false,
        thumbnail_url: '/static/legendary_dweller_images/FOS_Dw_Sarah_Lyons.png',
      })
    )
    await flushPromises()
    expect(wrapper.find('[data-testid="barbershop-hair-swatch"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Hair changes unavailable')
  })

  it('previews a standard shade in the chair as well as the portrait', async () => {
    const wrapper = await mountPanel()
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
    const wrapper = await mountPanel(client)
    await flushPromises()
    await wrapper.get('[data-value="Red"]').trigger('click')
    expect(portraitSrc(wrapper)).toContain(tinted)
    await save(wrapper)
    expect(barbershopApi.changeAppearance).toHaveBeenCalledWith('room-1', ADULT_ID, {
      skin_tone: 'Pale',
      hair_color: 'Red',
      tint_hair: true,
    })
    expect(mainAction(wrapper).disabled).toBe(true)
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
    const wrapper = await mountPanel(client)
    await flushPromises()
    const cut = wrapper.get('[aria-label="Spiked ponytail"]')
    expect(cut.text()).toBe('Spiked ponytail')
    expect(wrapper.find('[aria-label="Mohawk + beard"]').exists()).toBe(false)
    await cut.trigger('click')
    expect(feeText(wrapper)).toBe('150 caps')
    expect(portraitSrc(wrapper)).toContain(styled)
    await save(wrapper)
    expect(barbershopApi.changeAppearance).toHaveBeenCalledWith('room-1', ADULT_ID, {
      skin_tone: 'Pale',
      hair_color: 'Blonde',
      hair_cut: 'spikes',
    })
    expect(mainAction(wrapper).disabled).toBe(true)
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

    const wrapper = await mountPanel(client)
    await flushPromises()
    await wrapper.get('[aria-label="Spiked ponytail"]').trigger('click')
    expect(feeText(wrapper)).toBe('150 caps')

    await wrapper.get('[data-testid="barbershop-regenerate"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[aria-label="Spiked ponytail"]').exists()).toBe(false)
    expect(mainAction(wrapper).disabled).toBe(true)

    await wrapper.get('[data-testid="barbershop-skin-swatch"][data-value="Tan"]').trigger('click')
    await save(wrapper)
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

    const wrapper = await mountPanel(custom)
    await flushPromises()

    expect(wrapper.find('[data-value="Aurora"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Custom portrait preserved when saving.')

    await wrapper.get('[data-testid="barbershop-skin-swatch"][data-value="Ebony"]').trigger('click')
    await wrapper.get('[data-testid="barbershop-hair-swatch"][data-value="Black"]').trigger('click')
    await save(wrapper)

    expect(wrapper.get('[data-testid="barbershop-caps"]').text()).toBe('650 caps')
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

      const wrapper = await mountPanel(start)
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
