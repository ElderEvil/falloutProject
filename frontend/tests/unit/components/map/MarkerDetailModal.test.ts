import { describe, it, expect, vi, beforeEach } from 'vite-plus/test'
import { createRouterMock } from '../../helpers/mocks'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import MarkerDetailModal from '@/modules/map/components/MarkerDetailModal.vue'
import SupplySliders from '@/modules/progression/components/party/SupplySliders.vue'
import { useGroupColors } from '@/core/composables/useGroupColors'
import { placeGlyphKey, placeGlyphSrc } from '@/modules/map/models/placeGlyphs'
import { useMapStore } from '@/modules/map/stores/map'
import { createCabinet, createLocation, createVaultMarker } from '../../helpers/mapFixtures'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'
import type {
  ExpeditionSiteMarkerRead,
  WastelandLocationWithDwellers,
} from '@/modules/map/models/map'

// Pictograms bake their accent into a data URL from resolved tokens (cached per token), so set them first.
for (const family of ['civil', 'industry', 'threat', 'knowledge', 'spectacle']) {
  document.documentElement.style.setProperty(`--color-family-${family}`, '#cc3311')
}
document.documentElement.style.setProperty('--color-terminal-green', '#00ff00')

// Mock vue-router
const mockPush = vi.hoisted(() => vi.fn())
vi.mock('vue-router', () =>
  createRouterMock({ params: { id: 'vault-1' }, query: {}, push: mockPush })
)

const TELEPORT = { template: '<div><slot /></div>' }

function loc(overrides: Partial<WastelandLocationWithDwellers> = {}) {
  return createLocation({
    id: 'loc-1',
    name: 'Megaton',
    normalized_name: 'megaton',
    type: 'origin',
    description: 'A town built around an unexploded atomic bomb.',
    dwellers: [
      {
        dweller_id: 'dweller-1',
        first_name: 'John',
        last_name: 'Doe',
        relation: 'origin',
        is_unlocked: true,
      },
      {
        dweller_id: 'dweller-2',
        first_name: 'Jane',
        last_name: null,
        relation: 'visited',
        is_unlocked: true,
      },
    ],
    is_unlocked: true,
    ...overrides,
  })
}

function mountModal(props: Record<string, unknown> = {}) {
  return mount(MarkerDetailModal, {
    props: { modelValue: true, location: null, vaultMarker: null, ...props },
    global: { stubs: { Teleport: TELEPORT } },
  })
}

const findButton = (wrapper: ReturnType<typeof mountModal>, label: string) =>
  wrapper.findAll('button').find((b) => b.text().includes(label))

beforeEach(() => {
  setActivePinia(createPinia())
  mockPush.mockClear()
})

describe('MarkerDetailModal', () => {
  describe('Location marker display', () => {
    it.each([
      [true, true],
      [false, false],
    ])('renders the dialog only when modelValue=%s', (modelValue, open) => {
      expect(mountModal({ modelValue, location: loc() }).find('[role="dialog"]').exists()).toBe(
        open
      )
    })

    it('names a missing piece only on its discovered site and removes it on claim', async () => {
      const store = useMapStore()
      store.collectibleSets = [createCabinet()]
      const wrapper = mountModal({ location: loc({ is_unlocked: false }) })
      expect(wrapper.text()).not.toContain('Missing collectible')
      await wrapper.setProps({ location: loc() })
      expect(wrapper.text()).toContain('Missing collectible · Strength Bobblehead')
      store.collectibleSets[0]!.items[0]!.found = true
      await wrapper.vm.$nextTick()
      expect(wrapper.text()).not.toContain('Missing collectible')
    })

    it('renders the place name, badge, description and linked dwellers', () => {
      const wrapper = mountModal({ location: loc() })
      expect(wrapper.text()).toContain('Megaton')
      expect(wrapper.text()).toContain('Origin')
      expect(wrapper.text()).toContain('A town built around an unexploded atomic bomb')
      expect(wrapper.text()).toContain('KNOWN DWELLERS')
      expect(wrapper.text()).toContain('John Doe')

      const buttons = wrapper.findAll('button.dweller-entry')
      expect(buttons).toHaveLength(2)
      expect(buttons[0].text()).toContain('John Doe')
      expect(buttons[0].text()).toContain('Origin')
      expect(buttons[1].text()).toContain('Jane')
      expect(buttons[1].text()).toContain('Visited')
    })

    it('should render the site-type group when the catalog has it', () => {
      useMapStore().placeGroups = [
        {
          key: 'gas_station',
          label: 'Gas Station',
          icon: 'mdi:gas-station',
          risk: 'low',
          description: 'A roadside fuel stop.',
        },
      ]
      const wrapper = mountModal({ location: loc({ group_key: 'gas_station' }) })
      expect(wrapper.text()).toContain('Gas Station')
      expect(wrapper.text()).toContain('Low risk')
    })

    it("heads the card with the place's inked pictogram, the same one printed on the map", () => {
      const wrapper = mountModal({ location: loc({ group_key: 'gas_station' }) })
      const art = wrapper.find('img.place-pictogram')
      expect(art.exists()).toBe(true)
      expect(art.attributes('src')).toMatch(/^data:image\/svg\+xml/)
    })

    it('inks the pictogram in terminal green unless colourful map markers are on', () => {
      const { setGroupColors } = useGroupColors()
      const location = loc({ group_key: 'gas_station' })
      const green = placeGlyphSrc(
        placeGlyphKey(location.type, location.group_key, location.name),
        'var(--color-terminal-green)'
      )
      const src = () => mountModal({ location }).get('img.place-pictogram').attributes('src')
      setGroupColors(false)
      expect(src()).toBe(green)
      setGroupColors(true)
      expect(src()).not.toBe(green)
      setGroupColors(false)
    })

    it('lists linked dwellers as keyboard-operable buttons', () => {
      const wrapper = mountModal({ location: loc() })
      const buttons = wrapper.findAll('button.dweller-entry')
      expect(buttons).toHaveLength(2)
      expect(buttons[0].text()).toContain('John Doe')
      expect(buttons[1].text()).toContain('Jane')
      expect(wrapper.text()).toContain('KNOWN DWELLERS')
    })
  })

  describe('Vault marker display', () => {
    it('renders the vault record and explains that a signal is not a destination', () => {
      const wrapper = mountModal({
        location: null,
        vaultMarker: createVaultMarker({
          description: 'A weak carrier wave out of the north.',
        }),
      })
      expect(wrapper.text()).toContain('Vault 88')
      expect(wrapper.text()).toContain('A weak carrier wave out of the north.')
      expect(wrapper.text()).toContain('vault')
      expect(wrapper.text()).toContain('No overseer is recorded')
      expect(wrapper.text()).toContain('raids launch')
      expect(wrapper.text()).not.toContain('KNOWN DWELLERS')
    })
  })

  describe('Dweller navigation', () => {
    it('closes the modal and pushes the dweller route on dweller click', async () => {
      const wrapper = mountModal({ location: loc() })
      ;(wrapper.vm as unknown as { goToDweller: (id: string) => void }).goToDweller('dweller-1')
      await wrapper.vm.$nextTick()

      expect(mockPush).toHaveBeenCalledWith('/vault/vault-1/dwellers/dweller-1')
      expect(wrapper.emitted('update:modelValue')![0][0]).toBe(false)
    })
  })

  describe('Empty/missing dwellers (failure case)', () => {
    it('should NOT render dweller section when dwellers array is empty', () => {
      expect(mountModal({ location: loc({ dwellers: [] }) }).text()).not.toContain('KNOWN DWELLERS')
    })

    it('should show fallback description when location description is null', () => {
      expect(mountModal({ location: loc({ description: null }) }).text()).toContain(
        'No description available'
      )
    })
  })

  describe('Locked location placeholder', () => {
    it('should show the locked placeholder with contact-only dwellers', () => {
      const wrapper = mountModal({ location: loc({ is_unlocked: false }) })
      expect(wrapper.text()).toContain('Unknown Location')
      expect(wrapper.text()).toContain(
        'Chat with a dweller who has been here to uncover this place.'
      )
      expect(wrapper.text()).toContain('John Doe')
      expect(wrapper.findAll('button.dweller-contact')).toHaveLength(2)
      expect(wrapper.text()).not.toContain('origin')
      expect(wrapper.text()).not.toContain('Dispatch')
    })

    it('opens a linked dweller chat from a locked location', async () => {
      const wrapper = mountModal({ location: loc({ is_unlocked: false }) })
      await wrapper.find('button.dweller-contact').trigger('click')

      // Chat opens as a global modal via ?chat= on the map route; the marker
      // modal closes first so the two dialogs do not stack.
      expect(mockPush).toHaveBeenCalledWith({ query: { chat: 'dweller-1' } })
      expect(wrapper.emitted('update:modelValue')![0][0]).toBe(false)
    })

    it('should NOT show locked placeholder when location is unlocked', () => {
      const wrapper = mountModal({ location: loc({ is_unlocked: true }) })
      expect(wrapper.text()).not.toContain('Unknown Location')
      expect(wrapper.text()).toContain('Origin')
    })
  })

  describe('Clear state (issue 772)', () => {
    const clearableState = {
      clearable: true,
      cleared: false,
      clear_count: 0,
      tier: 2,
      time_remaining_seconds: 0,
      loot_table: 'raider_camp_loot',
      danger: 1,
      min_party: 1,
      required_power: 1,
      complete_power: 2,
    }

    function mountWithClearState(
      clearState: unknown,
      overrides: Partial<WastelandLocationWithDwellers> = {}
    ) {
      return mountModal({ location: loc({ clear_state: clearState, ...overrides }) })
    }

    it('renders no clear status without clear_state', () => {
      const text = mountWithClearState(null).text()
      expect(text).not.toContain('POSSIBLE LOOT')
      expect(text).not.toContain('CLEARED')
      expect(text).not.toContain('Dispatch')
    })

    it('shows a Dispatch button for a clearable, not-yet-cleared point', () => {
      const wrapper = mountWithClearState(clearableState)
      expect(wrapper.text()).toContain('UNCLAIMED')
      expect(wrapper.text()).toContain('Reinforced +2')
      expect(findButton(wrapper, 'Dispatch')).toBeDefined()
      expect(wrapper.text()).not.toContain('CLEARED')
    })

    it('says nothing about reinforcement before the first clear', () => {
      const text = mountWithClearState({ ...clearableState, tier: 0 }).text()
      expect(text).not.toContain('Reinforced')
      expect(text).not.toContain('Tier')
    })

    it('lists the possible loot as separate entries, rarer ones labelled, with XP per survivor', () => {
      const wrapper = mountWithClearState({
        ...clearableState,
        xp_per_survivor: 34,
        loot_preview: [
          {
            item_type: 'junk',
            rarity: 'common',
            junk_types: ['adhesive'],
            weapon_types: [],
            signature: true,
          },
          {
            item_type: 'junk',
            rarity: 'common',
            junk_types: ['steel', 'leather'],
            weapon_types: [],
            signature: false,
          },
          {
            item_type: 'outfit',
            rarity: 'rare',
            junk_types: [],
            weapon_types: [],
            signature: false,
          },
        ],
      })
      expect(wrapper.text()).toContain('POSSIBLE LOOT')
      expect(wrapper.findAll('li.loot-entry').map((li) => li.text())).toEqual([
        'Adhesive',
        'Steel / Leather',
        'Rare Outfit',
      ])
      expect(wrapper.text()).toContain('34 XP per survivor')
    })

    it('hides dispatch and explains while a party is en route', () => {
      const wrapper = mountWithClearState(clearableState, { dispatch_in_progress: true })
      expect(findButton(wrapper, 'Dispatch')).toBeUndefined()
      expect(wrapper.text()).toContain('Party en route')
    })

    it('explains an en-route party at a salvage site, where clear_state is null', () => {
      const wrapper = mountWithClearState(null, { dispatch_in_progress: true, action: 'salvage' })
      expect(wrapper.text()).toContain('Party en route')
      expect(
        wrapper.findAll('button').filter((b) => /Dispatch|Search/.test(b.text()))
      ).toHaveLength(0)
    })

    it('offers Search with a one-dweller party for a salvage point', () => {
      const wrapper = mountModal({
        location: loc({ action: 'salvage' }),
        dwellers: [],
        maxPartySize: 3,
      })
      expect(wrapper.text()).toContain('SEND A SCAVENGER')
      expect(findButton(wrapper, 'Search')).toBeDefined()
      expect(wrapper.text()).not.toContain('Dispatch')
    })

    it('keeps the dispatch footer on one row like the pre-wrapper layout', () => {
      const footer = mountWithClearState(clearableState).find('[data-slot="dialog-footer"]')
      expect(footer.attributes('class')).toContain('flex-row')
    })

    it('shows a CLEARED badge with the clear count and a reclear countdown while cooling down', () => {
      const wrapper = mountWithClearState({
        ...clearableState,
        cleared: true,
        clear_count: 3,
        time_remaining_seconds: 3600,
      })
      expect(wrapper.text()).toContain('CLEARED ×3')
      expect(wrapper.text()).toContain('Re-clear available: 1h 0m remaining')
      expect(wrapper.text()).not.toContain('Dispatch')
    })

    it('advances the reclear countdown while the modal stays open', async () => {
      vi.useFakeTimers()
      try {
        const wrapper = mountWithClearState({
          ...clearableState,
          cleared: true,
          clear_count: 3,
          time_remaining_seconds: 5,
        })
        expect(wrapper.text()).toContain('Re-clear available')
        expect(findButton(wrapper, 'Dispatch')).toBeUndefined()

        await vi.advanceTimersByTimeAsync(5000)

        expect(wrapper.text()).not.toContain('Re-clear available')
        expect(findButton(wrapper, 'Dispatch')).toBeDefined()
      } finally {
        vi.useRealTimers()
      }
    })

    it('shows a Dispatch button again once the reclear window has elapsed', () => {
      const wrapper = mountWithClearState({
        ...clearableState,
        cleared: true,
        clear_count: 3,
        time_remaining_seconds: 0,
      })
      expect(wrapper.text()).toContain('CLEARED ×3')
      expect(wrapper.text()).not.toContain('Re-clear available')
      expect(findButton(wrapper, 'Dispatch')).toBeDefined()
    })

    it('emits dispatch when the Dispatch button is clicked', async () => {
      const wrapper = mountModal({
        location: loc({ clear_state: clearableState }),
        dwellers: [
          { id: 'dweller-1', first_name: 'Ada', last_name: null, level: 1, status: 'idle' },
        ] as DwellerShort[],
      })
      await wrapper.find('.dweller-item').trigger('click')
      await findButton(wrapper, 'Dispatch')!.trigger('click')
      expect(wrapper.emitted('dispatch')).toBeTruthy()
    })
  })

  describe('Expedition site display', () => {
    function site(overrides: Partial<ExpeditionSiteMarkerRead> = {}): ExpeditionSiteMarkerRead {
      return {
        id: 'site-1',
        name: 'Red Rocket Gas Station',
        flavor: 'A roadside fuel stop with a working pump.',
        coord_x: 60,
        coord_y: 70,
        min_dweller_level: 5,
        room_total: 3,
        cleared: false,
        cooldown_remaining_seconds: 0,
        block_reason: null,
        ...overrides,
      }
    }

    const mountSite = (marker: ExpeditionSiteMarkerRead) => mountModal({ site: marker })

    it('does not render the site section when the site prop is omitted', () => {
      expect(mountModal({ location: null }).text()).not.toContain('EXPEDITION SITE')
    })

    it('renders the site name, flavor, level and room count', () => {
      const text = mountSite(site()).text()
      expect(text).toContain('Red Rocket Gas Station')
      expect(text).toContain('A roadside fuel stop with a working pump.')
      expect(text).toContain('Min Lv 5+')
      expect(text).toContain('3 rooms')
    })

    it.each([
      ['READY', {}, ['READY'], ['CLEARED', 'IN PROGRESS']],
      ['IN PROGRESS', { block_reason: 'open' }, ['IN PROGRESS'], []],
      [
        'CLEARED with a cooldown',
        { cleared: true, block_reason: 'cooldown', cooldown_remaining_seconds: 3600 },
        ['CLEARED', 'Cooldown: 1h 0m remaining'],
        [],
      ],
      [
        'READY for a cooldown-only site that was not cleared',
        { cleared: false, block_reason: 'cooldown', cooldown_remaining_seconds: 3600 },
        ['READY'],
        ['CLEARED', 'CLEAR STATUS'],
      ],
    ])('shows %s status', (_, overrides, present, absent) => {
      const text = mountSite(site(overrides as Partial<ExpeditionSiteMarkerRead>)).text()
      for (const value of present) expect(text).toContain(value)
      for (const value of absent) expect(text).not.toContain(value)
    })

    it('advances the site cooldown countdown while the modal stays open', async () => {
      vi.useFakeTimers()
      try {
        const wrapper = mountSite(
          site({ cleared: true, block_reason: 'cooldown', cooldown_remaining_seconds: 5 })
        )
        expect(wrapper.text()).toContain('Cooldown:')

        await vi.advanceTimersByTimeAsync(5000)

        expect(wrapper.text()).not.toContain('Cooldown:')
      } finally {
        vi.useRealTimers()
      }
    })

    it('does not offer a Dispatch or Enter action for sites', () => {
      const buttons = mountSite(site())
        .findAll('button')
        .filter((b) => /Dispatch|Enter/.test(b.text()))
      expect(buttons).toHaveLength(0)
    })
  })

  it('credits the first vault to find a shared place', () => {
    expect(mountModal({ location: loc({ found_first: true }) }).text()).toContain(
      'You found it first'
    )
    expect(mountModal({ location: loc({ first_found_by: 7 }) }).text()).toContain(
      'First found by Vault 007'
    )
    expect(mountModal({ location: loc() }).text()).not.toMatch(/found it first|First found by/)
  })

  describe('Send-team section (issue 772 phase 2)', () => {
    const clearableState = {
      clearable: true,
      cleared: false,
      clear_count: 0,
      tier: 2,
      time_remaining_seconds: 0,
      loot_table: 'raider_camp_loot',
      danger: 1,
      min_party: 1,
      required_power: 1,
      complete_power: 2,
    }

    const candidates: DwellerShort[] = [
      { id: 'dweller-1', first_name: 'Ada', last_name: 'Lovelace', level: 3, status: 'idle' },
      { id: 'dweller-2', first_name: 'Max', last_name: null, level: 1, status: 'idle' },
    ] as DwellerShort[]

    function mountActionable(overrides: Record<string, unknown> = {}) {
      return mountModal({
        location: loc({ clear_state: clearableState }),
        dwellers: candidates,
        maxPartySize: 3,
        maxStimpaks: 8,
        maxRadaways: 4,
        ...overrides,
      })
    }

    it('offers a roaming explorer the point, and only when one dweller can take it', async () => {
      const roamers = [{ explorationId: 'exp-9', name: 'Lucy MacLean' }]
      const wrapper = mountActionable({ roamers })
      const send = findButton(wrapper, 'Send Lucy MacLean here')
      expect(send).toBeTruthy()
      await send!.trigger('click')
      expect(wrapper.emitted('redirect')).toEqual([['exp-9']])

      const team = mountActionable({
        roamers,
        location: loc({ clear_state: { ...clearableState, min_party: 2 } }),
      })
      expect(findButton(team, 'Send Lucy MacLean here')).toBeUndefined()
    })

    it('says how long the dispatch takes and whether it goes by road', async () => {
      const wrapper = mountActionable({ travel: { hours: 3, on_road: true } })
      expect(wrapper.text()).toContain('3 h to get there, by road')
      await wrapper.setProps({ travel: { hours: 5, on_road: false } })
      expect(wrapper.text()).toContain('5 h to get there')
      expect(wrapper.text()).not.toContain('by road')
      await wrapper.setProps({ travel: null })
      expect(wrapper.text()).not.toContain('to get there')
    })

    it('warns of the found tollbooths a dispatch would pass and what they ask', async () => {
      const wrapper = mountActionable({
        travel: { hours: 3, on_road: true, tollbooths: ['booth-a'], toll: 20 },
      })
      expect(wrapper.text()).toContain('A raider tollbooth on the way: 20 caps')
      await wrapper.setProps({
        travel: { hours: 3, on_road: true, tollbooths: ['booth-a', 'booth-b'], toll: 25 },
      })
      expect(wrapper.text()).toContain('2 raider tollbooths on the way: 25 caps')
      await wrapper.setProps({ travel: { hours: 3, on_road: true, tollbooths: [], toll: 0 } })
      expect(wrapper.text()).not.toContain('tollbooth')
    })

    it('renders the party slots, dweller list and supply sliders when actionable', () => {
      const wrapper = mountActionable()
      expect(wrapper.text()).toContain('SEND TEAM')
      expect(wrapper.find('.party-slots').exists()).toBe(true)
      expect(wrapper.find('.available-dwellers').exists()).toBe(true)
      expect(wrapper.findAllComponents(SupplySliders)).toHaveLength(1)
      expect(wrapper.find('.dweller-item').text()).toContain('Ada Lovelace')
    })

    it('pre-fills the suggested 5/5 dispatch loadout, clamped to vault stock', () => {
      // mountActionable passes maxStimpaks: 8, maxRadaways: 4.
      const sliders = mountActionable().findComponent(SupplySliders)
      expect(sliders.props('selectedStimpaks')).toBe(5)
      expect(sliders.props('selectedRadaways')).toBe(4)
    })

    it.each([
      [
        'while the re-clear cooldown runs',
        {
          location: loc({
            clear_state: {
              ...clearableState,
              cleared: true,
              clear_count: 1,
              time_remaining_seconds: 3600,
            },
          }),
        },
      ],
      ['for a non-clearable location', { location: loc() }],
    ])('hides the section and confirm %s', (_, overrides) => {
      const wrapper = mountActionable(overrides)
      expect(wrapper.find('.party-slots').exists()).toBe(false)
      expect(findButton(wrapper, 'Dispatch')).toBeUndefined()
    })

    it('emits dispatch with the selected team and supplies on confirm', async () => {
      const wrapper = mountActionable()
      await wrapper.find('.dweller-item').trigger('click')
      wrapper.findComponent(SupplySliders).vm.$emit('update:stimpaks', [3])
      wrapper.findComponent(SupplySliders).vm.$emit('update:radaways', [1])
      await wrapper.vm.$nextTick()
      await findButton(wrapper, 'Dispatch')!.trigger('click')

      expect(wrapper.emitted('dispatch')).toEqual([
        [{ dwellerIds: ['dweller-1'], supplies: { stimpaks: 3, radaways: 1 }, purpose: 'clear' }],
      ])
    })

    it('disables the confirm until a dweller is selected', async () => {
      const wrapper = mountActionable()
      expect(findButton(wrapper, 'Dispatch')!.attributes('disabled')).toBeDefined()

      await wrapper.find('.dweller-item').trigger('click')

      expect(findButton(wrapper, 'Dispatch')!.attributes('disabled')).toBeUndefined()
    })

    it('closes the modal from Cancel without dispatching', async () => {
      const wrapper = mountActionable()
      await findButton(wrapper, 'Cancel')!.trigger('click')
      expect(wrapper.emitted('dispatch')).toBeFalsy()
      expect(wrapper.emitted('update:modelValue')![0][0]).toBe(false)
    })
  })

  describe('Clearance outlook (design §7)', () => {
    const dangerState = {
      clearable: true,
      cleared: false,
      clear_count: 0,
      tier: 2,
      time_remaining_seconds: 0,
      loot_table: 'raider_camp_loot',
      danger: 3,
      min_party: 2,
      required_power: 10,
      complete_power: 13,
    }

    const party = [
      { id: 'ada', first_name: 'Ada', last_name: null, level: 1, status: 'idle', combat_power: 4 },
      { id: 'max', first_name: 'Max', last_name: null, level: 1, status: 'idle', combat_power: 5 },
      {
        id: 'ruth',
        first_name: 'Ruth',
        last_name: null,
        level: 1,
        status: 'idle',
        combat_power: 6,
      },
      { id: 'zed', first_name: 'Zed', last_name: null, level: 1, status: 'idle', combat_power: 8 },
      {
        id: 'nine',
        first_name: 'Nine',
        last_name: null,
        level: 1,
        status: 'idle',
        combat_power: 8.99,
      },
      {
        id: 'float',
        first_name: 'Float',
        last_name: null,
        level: 1,
        status: 'idle',
        combat_power: 3.8,
      },
    ] as DwellerShort[]

    function mountOutlook(
      overrides: { clearState?: Record<string, unknown>; dwellers?: DwellerShort[] } = {}
    ) {
      return mountModal({
        location: loc({ clear_state: overrides.clearState ?? dangerState }),
        dwellers: overrides.dwellers ?? party,
        maxPartySize: 3,
        maxStimpaks: 8,
        maxRadaways: 4,
      })
    }

    async function pick(wrapper: ReturnType<typeof mountModal>, ...names: string[]) {
      for (const name of names) {
        const item = wrapper
          .findAll('.dweller-item')
          .find((candidate) => candidate.text().includes(name))
        await item!.trigger('click')
      }
    }

    const dispatchButton = (wrapper: ReturnType<typeof mountModal>) =>
      findButton(wrapper, 'Dispatch')!

    it('shows the thresholds and BLOCKED with an empty party', () => {
      const wrapper = mountOutlook()
      const text = wrapper.text()
      expect(text).toContain('CLEARANCE OUTLOOK')
      expect(text).toContain('BLOCKED')
      expect(wrapper.get('[data-slot="dialog-footer"] [role="status"]').text()).toContain(
        'Need 2 more dwellers to dispatch.'
      )
      expect(text).toContain('Estimated power')
      expect(text).toContain('~10')
      expect(text).toContain('~13')
      expect(dispatchButton(wrapper).attributes('disabled')).toBeDefined()
    })

    it('blocks an undersized party and refuses to dispatch it', async () => {
      const wrapper = mountOutlook()
      await pick(wrapper, 'Ada')

      expect(wrapper.text()).toContain('BLOCKED')
      expect(wrapper.text()).toContain('Need 1 more dweller to dispatch.')
      expect(dispatchButton(wrapper).attributes('disabled')).toBeDefined()

      ;(wrapper.vm as unknown as { confirmDispatch: () => void }).confirmDispatch()
      expect(wrapper.emitted('dispatch')).toBeFalsy()
    })

    it('shows REPELLED and still dispatches a party at or above the minimum', async () => {
      const wrapper = mountOutlook()
      await pick(wrapper, 'Ada', 'Max')

      expect(wrapper.text()).toContain('REPELLED')
      expect(wrapper.text()).toContain('Turned back')
      expect(dispatchButton(wrapper).attributes('disabled')).toBeUndefined()

      await dispatchButton(wrapper).trigger('click')
      expect(wrapper.emitted('dispatch')).toHaveLength(1)
    })

    it('shows COSTLY and CLEAN at their respective thresholds', async () => {
      const costly = mountOutlook()
      await pick(costly, 'Max', 'Ruth')
      expect(costly.text()).toContain('COSTLY')
      expect(costly.text()).toContain('if the party survives')

      const clean = mountOutlook()
      await pick(clean, 'Max', 'Zed')
      expect(clean.text()).toContain('CLEAN')
      expect(clean.text()).toContain('No casualties expected.')
    })

    it('shows an approximate power just below the clean threshold', async () => {
      const wrapper = mountOutlook()
      await pick(wrapper, 'Ada', 'Nine')

      expect(wrapper.text()).toContain('COSTLY')
      expect(wrapper.text()).toContain('~12.99')
      expect(wrapper.text()).toContain('~13')
    })

    it('keeps a float-noise party below the clean threshold costly', async () => {
      const wrapper = mountOutlook({
        clearState: { ...dangerState, required_power: 6, complete_power: 6 * 1.3 },
      })
      await pick(wrapper, 'Ada', 'Float')

      expect(wrapper.text()).toContain('COSTLY')
      expect(wrapper.text()).toContain('~7.8')
    })

    it('still blocks an undersized party when power data is missing', async () => {
      const wrapper = mountOutlook({
        dwellers: [
          { id: 'ghost', first_name: 'Ghost', last_name: null, level: 1, status: 'idle' },
        ] as DwellerShort[],
      })
      await pick(wrapper, 'Ghost')

      expect(wrapper.text()).toContain('BLOCKED')
      expect(wrapper.text()).toContain('Need 1 more dweller to dispatch.')
      expect(wrapper.text()).toContain('—')
      expect(dispatchButton(wrapper).attributes('disabled')).toBeDefined()

      ;(wrapper.vm as unknown as { confirmDispatch: () => void }).confirmDispatch()
      expect(wrapper.emitted('dispatch')).toBeFalsy()
    })

    it('hides the outlook for an invalid profile but leaves the server gate', async () => {
      const wrapper = mountOutlook({
        clearState: { ...dangerState, complete_power: 9 },
      })
      await pick(wrapper, 'Max', 'Zed')

      expect(wrapper.text()).not.toContain('CLEARANCE OUTLOOK')
      expect(dispatchButton(wrapper).attributes('disabled')).toBeUndefined()
    })

    it('matches the resolver compensated sum at a band boundary', async () => {
      const wrapper = mountOutlook({
        clearState: { ...dangerState, min_party: 3, required_power: 10, complete_power: 13 },
        dwellers: [
          {
            id: 'two',
            first_name: 'Two',
            last_name: null,
            level: 1,
            status: 'idle',
            combat_power: 2.8,
          },
          {
            id: 'five',
            first_name: 'Five',
            last_name: null,
            level: 1,
            status: 'idle',
            combat_power: 5.6,
          },
          {
            id: 'four',
            first_name: 'Four',
            last_name: null,
            level: 1,
            status: 'idle',
            combat_power: 4.6,
          },
        ] as DwellerShort[],
      })
      await pick(wrapper, 'Two', 'Five', 'Four')

      expect(wrapper.text()).toContain('CLEAN')
      expect(wrapper.text()).not.toContain('COSTLY')
    })

    it('shows an em dash for invalid thresholds while still blocking a short party', async () => {
      const wrapper = mountOutlook({
        clearState: { ...dangerState, required_power: 0, complete_power: 9 },
      })
      await pick(wrapper, 'Ada')

      const text = wrapper.text()
      expect(text).toContain('BLOCKED')
      expect(text).toContain('Need 1 more dweller to dispatch.')
      expect(text).toContain('—')
      expect(dispatchButton(wrapper).attributes('disabled')).toBeDefined()
    })

    it('announces the band change politely', () => {
      const wrapper = mountOutlook()
      const status = wrapper.find('[role="status"]')
      expect(status.exists()).toBe(true)
      expect(status.attributes('aria-live')).toBe('polite')
      expect(status.attributes('aria-atomic')).toBe('true')
      expect(status.text()).toContain('BLOCKED')
    })

    it('does not show the outlook for salvage or trade actions', () => {
      const salvage = mountModal({
        location: loc({ action: 'salvage', clear_state: dangerState }),
        dwellers: party,
        maxPartySize: 3,
      })
      expect(salvage.text()).not.toContain('CLEARANCE OUTLOOK')

      const trade = mountModal({
        location: loc({
          action: 'trade',
          shopping: {
            material: 'scrap',
            band: [2, 3],
            caps_cost: 150,
            party_cap: 2,
            merchant_id: 'crazy_wolfgang',
            merchant_name: 'Crazy Wolfgang',
            merchant_title: 'junk',
            specialty: 'junk',
            stock: [{ item_name: 'Scrap metal', rarity: 'common', quantity: 3, unit_value: 4 }],
            cooldown_remaining_seconds: 0,
            cooldown_total_seconds: 86400,
            refusal_reason: null,
          },
        }),
        dwellers: party,
        maxPartySize: 3,
      })
      expect(trade.text()).not.toContain('CLEARANCE OUTLOOK')
    })
  })

  describe('Shopping-trip section (issue 1493)', () => {
    const shoppingState = {
      material: 'scrap',
      band: [2, 3],
      caps_cost: 150,
      party_cap: 2,
      merchant_id: 'crazy_wolfgang',
      merchant_name: 'Crazy Wolfgang',
      merchant_title: 'junk',
      specialty: 'junk',
      stock: [{ item_name: 'Scrap metal', rarity: 'common', quantity: 3, unit_value: 4 }],
      cooldown_remaining_seconds: 0,
      cooldown_total_seconds: 86400,
      refusal_reason: null as string | null,
    }

    function mountTrade(overrides: Partial<WastelandLocationWithDwellers> = {}) {
      return mountModal({
        location: loc({ action: 'trade', shopping: shoppingState, ...overrides }),
        dwellers: [
          {
            dweller_id: 'dweller-1',
            first_name: 'John',
            last_name: 'Doe',
            relation: 'visited',
            is_unlocked: true,
          },
          {
            dweller_id: 'dweller-2',
            first_name: 'Jane',
            last_name: null,
            relation: 'visited',
            is_unlocked: true,
          },
        ],
        maxPartySize: 3,
        maxStimpaks: 8,
        maxRadaways: 4,
      })
    }

    it('shows the visiting trader, the haul, the flat fee and the shopping action', () => {
      const text = mountTrade().text()
      expect(text).toContain('SHOPPING TRIP')
      expect(text).toContain('Crazy Wolfgang')
      expect(text).toContain('junk')
      expect(text).toContain('3 × Scrap metal')
      expect(text).toContain('150 caps')
      expect(text).toContain('SEND A PARTY TO SHOP')
      expect(text).not.toContain('SEND TEAM')
    })

    it('drops the supplies sliders a shopping party cannot carry and caps it at the payload', () => {
      const wrapper = mountTrade()
      expect(wrapper.findAllComponents(SupplySliders)).toHaveLength(0)
      expect(wrapper.text()).toContain('2')
    })

    it('emits trade as the purpose', async () => {
      const wrapper = mountTrade()
      await wrapper.find('.dweller-item').trigger('click')
      await findButton(wrapper, 'Send party')!.trigger('click')
      expect(wrapper.emitted('dispatch')![0][0]).toMatchObject({ purpose: 'trade' })
    })

    it('offers no party section while the settlement is cooling down, and says why', () => {
      const text = mountTrade({
        action: 'none',
        shopping: {
          ...shoppingState,
          cooldown_remaining_seconds: 3600,
          refusal_reason: 'No shopping trip ready yet',
        },
      }).text()
      expect(text).toContain('Next trip')
      expect(text).toContain('1h')
      expect(text).not.toContain('SEND A PARTY TO SHOP')
    })

    it('prints a readable badge instead of the raw marker type', () => {
      const text = mountTrade({ type: 'visited' }).text()
      expect(text).toContain('Visited')
      expect(text).not.toContain('home_vault')
      expect(text).not.toContain('discovery')
    })
  })
})
