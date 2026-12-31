import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { createIconifyMock } from '../../helpers/mocks'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import PartySelectionModal from '@/modules/progression/components/PartySelectionModal.vue'
import { Slider } from '@/core/components/ui/slider'
import { useQuestStore, type EligibleDweller } from '@/modules/progression/stores/quest'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'
import type { VaultQuest } from '@/modules/progression/models/quest'

vi.mock('@iconify/vue/offline', () => createIconifyMock({ template: '<i />', props: [] }))

const socializingDweller = {
  id: 'dweller-1',
  first_name: 'Lucy',
  last_name: 'MacLean',
  level: 1,
  status: 'resting',
} as DwellerShort

const socializingEligibleDweller: EligibleDweller = {
  id: 'dweller-1',
  first_name: 'Lucy',
  last_name: 'MacLean',
  level: 1,
  rarity: 'common',
}

describe('PartySelectionModal', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('labels resting dwellers as Socializing', async () => {
    const questStore = useQuestStore()
    vi.spyOn(questStore, 'getEligibleDwellers').mockResolvedValue([socializingEligibleDweller])
    const wrapper = mount(PartySelectionModal, {
      props: {
        modelValue: false,
        quest: {
          id: 'quest-1',
          title: 'Test Quest',
          duration_minutes: 1,
          quest_rewards: [
            {
              id: 'reward-1',
              quest_id: 'quest-1',
              reward_type: 'item',
              reward_data: { item_name: 'Laser rifle', quantity: 2 },
              item_data: { rarity: 'rare' },
              reward_chance: 0.5,
            },
          ],
        } as VaultQuest,
        vaultId: 'vault-1',
        dwellers: [socializingDweller],
        currentParty: [],
      },
      global: {
        stubs: {
          Teleport: { template: '<div><slot /></div>' },
        },
      },
    })

    await wrapper.setProps({ modelValue: true })
    await flushPromises()

    expect(wrapper.text()).toContain('2 × Laser rifle (rare)')
    expect(wrapper.text()).toContain('50%')
    expect(wrapper.find('.dweller-status').text()).toBe('Socializing')
  })

  // Golden list captured from the pre-migration picker: the roster's own records in the
  // shared order, the cleared-but-away row with its reason, and no fabricated record.
  const questRoster = [
    { id: 'dweller-ada', first_name: 'Ada', last_name: 'Vance', level: 5, status: 'idle' },
    { id: 'dweller-ben', first_name: 'Ben', last_name: 'Ware', level: 3, status: 'working' },
    { id: 'dweller-cy', first_name: 'Cy', last_name: 'Jones', level: 9, status: 'questing' },
  ] as DwellerShort[]

  const clearedForQuest: EligibleDweller[] = [
    { id: 'dweller-ada', first_name: 'Ada', last_name: 'Vance', level: 5, rarity: 'common' },
    { id: 'dweller-ben', first_name: 'Ben', last_name: 'Ware', level: 3, rarity: 'common' },
    { id: 'dweller-cy', first_name: 'Cy', last_name: 'Jones', level: 9, rarity: 'common' },
    // Cleared by the server, absent from the roster: it must not become a placeholder row.
    { id: 'dweller-ghost', first_name: 'Ghost', last_name: 'Record', level: 7, rarity: 'rare' },
  ]

  const mountQuestPicker = async (eligible: EligibleDweller[]) => {
    const questStore = useQuestStore()
    vi.spyOn(questStore, 'getEligibleDwellers').mockResolvedValue(eligible)
    const wrapper = mount(PartySelectionModal, {
      props: {
        modelValue: false,
        quest: { id: 'quest-1', title: 'Test Quest' } as VaultQuest,
        vaultId: 'vault-1',
        dwellers: questRoster,
        currentParty: [],
        maxPartySize: 3,
      },
      global: {
        stubs: {
          Teleport: { template: '<div><slot /></div>' },
        },
      },
    })
    await wrapper.setProps({ modelValue: true })
    await flushPromises()
    return wrapper
  }

  it('ignores late clearance after closing and opening another quest', async () => {
    const wrapper = await mountQuestPicker([])
    const check = vi.mocked(useQuestStore().getEligibleDwellers)
    let finish!: (value: EligibleDweller[]) => void
    check.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    await wrapper.setProps({ modelValue: false })
    await wrapper.setProps({ modelValue: true })
    await wrapper.setProps({ modelValue: false })
    await wrapper.setProps({
      modelValue: true,
      quest: { id: 'second', title: 'Second' } as VaultQuest,
    })
    await flushPromises()
    finish(clearedForQuest)
    await flushPromises()
    expect(wrapper.findAll('.dweller-item')).toHaveLength(0)
  })

  it('keeps dispatch disabled after a failed read and allows retry without closing', async () => {
    const wrapper = await mountQuestPicker(clearedForQuest)
    await wrapper.setProps({ modelValue: false })
    vi.mocked(useQuestStore().getEligibleDwellers).mockRejectedValueOnce(new Error('Offline'))
    await wrapper.setProps({ modelValue: true })
    await flushPromises()
    expect(wrapper.find('.confirm').attributes('disabled')).toBeDefined()
    expect(wrapper.findAll('.dweller-item')).toHaveLength(0)
    await wrapper
      .findAll('button')
      .find((b) => b.text().includes('Retry loading party'))!
      .trigger('click')
    await flushPromises()
    expect(wrapper.findAll('.dweller-item')).toHaveLength(2)
    expect(wrapper.emitted('assign')).toBeUndefined()
  })

  it('renders the cleared roster records and the blocked reason it always showed', async () => {
    const wrapper = await mountQuestPicker(clearedForQuest)

    expect(wrapper.findAll('.dweller-item .dweller-name').map((name) => name.text())).toEqual([
      'Ada Vance',
      'Ben Ware',
    ])
    expect(wrapper.findAll('.dweller-blocked-reason').map((reason) => reason.text())).toEqual([
      'On a quest',
    ])
    expect(wrapper.text()).toContain('Level Requirements Met')
  })

  it('renders no placeholder for a cleared id the roster does not hold', async () => {
    const wrapper = await mountQuestPicker(clearedForQuest)

    expect(wrapper.text()).not.toContain('Ghost')
    expect(wrapper.findAll('.dweller-item')).toHaveLength(2)
    expect(wrapper.findAll('.dweller-blocked')).toHaveLength(1)
  })

  it('offers nothing when the server clears nobody, even with a loaded roster', async () => {
    const wrapper = await mountQuestPicker([])

    expect(wrapper.findAll('.dweller-item')).toHaveLength(0)
    expect(wrapper.text()).toContain('No available dwellers found')
  })

  it('lists the dwellers prop directly and emits assign without start when quest is absent', async () => {
    const questStore = useQuestStore()
    const getEligibleSpy = vi.spyOn(questStore, 'getEligibleDwellers')
    const wrapper = mount(PartySelectionModal, {
      props: {
        modelValue: false,
        quest: null,
        vaultId: 'vault-1',
        dwellers: [socializingDweller],
        currentParty: [],
        maxPartySize: 1,
      },
      global: {
        stubs: {
          Teleport: { template: '<div><slot /></div>' },
        },
      },
    })

    await wrapper.setProps({ modelValue: true })
    await flushPromises()

    // Dispatch mode skips the eligibility fetch and lists the caller's dwellers.
    expect(getEligibleSpy).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Lucy MacLean')
    expect(wrapper.text()).not.toContain('Level Requirements Met')

    // Select the dweller and confirm the dispatch.
    await wrapper.find('.dweller-item').trigger('click')
    const dispatchButton = wrapper.findAll('button').find((b) => b.text().includes('Dispatch'))
    expect(dispatchButton?.attributes('disabled')).toBeUndefined()
    await dispatchButton!.trigger('click')

    expect(wrapper.emitted('assign')).toEqual([[['dweller-1'], { stimpaks: 0, radaways: 0 }]])
    expect(wrapper.emitted('start')).toBeUndefined()
  })

  const mountDispatchWithSupplies = (maxStimpaks: number, maxRadaways: number) =>
    mount(PartySelectionModal, {
      props: {
        modelValue: false,
        quest: null,
        vaultId: 'vault-1',
        dwellers: [socializingDweller],
        currentParty: [],
        maxPartySize: 1,
        showSupplies: true,
        maxStimpaks,
        maxRadaways,
      },
      global: {
        stubs: {
          Teleport: { template: '<div><slot /></div>' },
        },
      },
    })

  const mountWithSubtitle = (props: Record<string, unknown>) =>
    mount(PartySelectionModal, {
      props: {
        modelValue: true,
        quest: null,
        vaultId: 'vault-1',
        dwellers: [],
        currentParty: [],
        ...props,
      },
      global: {
        stubs: {
          Teleport: { template: '<div><slot /></div>' },
        },
      },
    })

  const supplyTexts = (wrapper: ReturnType<typeof mountDispatchWithSupplies>) =>
    wrapper.findAll('.w-14').map((el) => el.text())

  it('resets supply selections to zero each time the picker opens', async () => {
    const wrapper = mountDispatchWithSupplies(5, 4)

    await wrapper.setProps({ modelValue: true })
    await flushPromises()

    const sliders = wrapper.findAllComponents(Slider)
    sliders[0].vm.$emit('update:modelValue', [3])
    sliders[1].vm.$emit('update:modelValue', [2])
    await flushPromises()
    expect(supplyTexts(wrapper)).toEqual(['3 / 5', '2 / 4'])

    await wrapper.setProps({ modelValue: false })
    await wrapper.setProps({ modelValue: true })
    await flushPromises()

    expect(supplyTexts(wrapper)).toEqual(['0 / 5', '0 / 4'])
  })

  it('clamps supply selections when availability shrinks while open', async () => {
    const wrapper = mountDispatchWithSupplies(5, 5)

    await wrapper.setProps({ modelValue: true })
    await flushPromises()

    const sliders = wrapper.findAllComponents(Slider)
    sliders[0].vm.$emit('update:modelValue', [4])
    sliders[1].vm.$emit('update:modelValue', [4])
    await flushPromises()
    expect(supplyTexts(wrapper)).toEqual(['4 / 5', '4 / 5'])

    await wrapper.setProps({ maxStimpaks: 2, maxRadaways: 1 })
    await flushPromises()
    expect(supplyTexts(wrapper)).toEqual(['2 / 2', '1 / 1'])

    await wrapper.setProps({ maxStimpaks: 0 })
    await flushPromises()
    expect(supplyTexts(wrapper)).toEqual(['0 / 0', '1 / 1'])
  })

  it('disables supply sliders at zero availability and keeps the payload at zero', async () => {
    const wrapper = mountDispatchWithSupplies(0, 0)

    await wrapper.setProps({ modelValue: true })
    await flushPromises()

    const sliders = wrapper.findAllComponents(Slider)
    expect(sliders.map((s) => s.props('disabled'))).toEqual([true, true])
    expect(sliders.map((s) => s.props('max'))).toEqual([0, 0])
    expect(supplyTexts(wrapper)).toEqual(['0 / 0', '0 / 0'])

    // A forced update must not push either count above availability.
    sliders[0].vm.$emit('update:modelValue', [1])
    sliders[1].vm.$emit('update:modelValue', [1])
    await flushPromises()
    expect(supplyTexts(wrapper)).toEqual(['0 / 0', '0 / 0'])

    await wrapper.find('.dweller-item').trigger('click')
    const dispatchButton = wrapper.findAll('button').find((b) => b.text().includes('Dispatch'))
    await dispatchButton!.trigger('click')
    expect(wrapper.emitted('assign')).toEqual([[['dweller-1'], { stimpaks: 0, radaways: 0 }]])
  })

  it('emits assign then start through the shared footer confirm in quest mode', async () => {
    const questStore = useQuestStore()
    vi.spyOn(questStore, 'getEligibleDwellers').mockResolvedValue([socializingEligibleDweller])
    const wrapper = mount(PartySelectionModal, {
      props: {
        modelValue: false,
        quest: { id: 'quest-1', title: 'Test Quest', duration_minutes: 1 } as VaultQuest,
        vaultId: 'vault-1',
        dwellers: [socializingDweller],
        currentParty: [],
        maxPartySize: 1,
      },
      global: {
        stubs: {
          Teleport: { template: '<div><slot /></div>' },
        },
      },
    })
    await wrapper.setProps({ modelValue: true })
    await flushPromises()

    const footer = wrapper.get('[data-slot="dialog-footer"]')
    const status = footer.get('[role="status"]')
    const startButton = footer.get('button.confirm')
    expect(status.text()).toBe('Select a dweller to continue.')
    expect(startButton.attributes('disabled')).toBeDefined()

    await wrapper.find('.dweller-item').trigger('click')
    expect(status.text()).toBe('')
    await startButton.trigger('click')

    expect(wrapper.emitted('assign')).toEqual([[['dweller-1'], { stimpaks: 0, radaways: 0 }]])
    expect(wrapper.emitted('start')).toEqual([[]])
  })

  it('closes the picker via the shared footer cancel', async () => {
    const wrapper = mount(PartySelectionModal, {
      props: {
        modelValue: true,
        quest: null,
        vaultId: 'vault-1',
        dwellers: [],
        currentParty: [],
      },
      global: {
        stubs: {
          Teleport: { template: '<div><slot /></div>' },
        },
      },
    })

    const cancelButton = wrapper.findAll('button').find((b) => b.text().includes('Cancel'))
    expect(cancelButton).toBeDefined()
    await cancelButton!.trigger('click')
    expect(wrapper.emitted('update:modelValue')).toEqual([[false]])
  })

  it('renders a cleared status badge above the description', () => {
    const wrapper = mountWithSubtitle({
      subtitle: 'A quiet ruin of the old world',
      subtitleStatus: 'cleared',
      subtitleLabel: 'Cleared ×2',
    })

    const badge = wrapper.find('[data-slot="badge"]')
    expect(badge.exists()).toBe(true)
    expect(badge.text()).toBe('Cleared ×2')
    expect(badge.find('i').attributes('icon')).toBe('mdi:shield-check')
    expect(wrapper.text()).toContain('A quiet ruin of the old world')
  })

  it('renders a pending status badge above the description', () => {
    const wrapper = mountWithSubtitle({
      subtitle: 'An unmapped ruin of the old world',
      subtitleStatus: 'pending',
      subtitleLabel: 'Not cleared',
    })

    const badge = wrapper.find('[data-slot="badge"]')
    expect(badge.exists()).toBe(true)
    expect(badge.text()).toBe('Not cleared')
    expect(badge.find('i').attributes('icon')).toBe('mdi:shield-outline')
    expect(wrapper.text()).toContain('An unmapped ruin of the old world')
  })

  it('shows the status badge even when the location has no description', () => {
    const wrapper = mountWithSubtitle({ subtitleStatus: 'pending', subtitleLabel: 'Not cleared' })

    const badge = wrapper.find('[data-slot="badge"]')
    expect(badge.exists()).toBe(true)
    expect(badge.text()).toBe('Not cleared')
  })

  it('falls back to a plain-text subtitle when no status is supplied', () => {
    const wrapper = mountWithSubtitle({ subtitle: 'Just some flavour text' })

    expect(wrapper.find('[data-slot="badge"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Just some flavour text')
  })

  describe('quest outlook', () => {
    const fighter = (combatPower: number) =>
      ({ ...questRoster[0], combat_power: combatPower }) as DwellerShort
    const encounter = { min_party: 1, required_power: 10, complete_power: 13 }

    const mountWithParty = async (
      party: DwellerShort[],
      questEncounter: typeof encounter | null
    ) => {
      const questStore = useQuestStore()
      vi.spyOn(questStore, 'getEligibleDwellers').mockResolvedValue(clearedForQuest)
      const wrapper = mount(PartySelectionModal, {
        props: {
          modelValue: false,
          quest: { id: 'quest-1', title: 'Raid', encounter: questEncounter } as VaultQuest,
          vaultId: 'vault-1',
          dwellers: party,
          currentParty: party,
        },
        global: { stubs: { Teleport: { template: '<div><slot /></div>' } } },
      })
      await wrapper.setProps({ modelValue: true })
      await flushPromises()
      return wrapper
    }

    // Only a clean band completes a quest, so anything below the clean line reads as a failure.
    it.each([
      [13, 'CLEAN', 'Expected to succeed'],
      [11, 'COSTLY', 'the quest fails and the party comes home injured'],
      [4, 'REPELLED', 'the quest fails and the party comes home badly hurt'],
    ])('reads a party of power %s as %s', async (power, band, message) => {
      const text = (await mountWithParty([fighter(power)], encounter)).text()

      expect(text).toContain('QUEST OUTLOOK')
      expect(text).toContain(`${band} — `)
      expect(text).toContain(message)
      expect(text).toContain('Succeeds at ~13')
      expect(text).not.toContain('Required')
    })

    it('stays hidden for a quest that cannot fail on strength', async () => {
      const wrapper = await mountWithParty([fighter(1)], null)

      expect(wrapper.text()).not.toContain('QUEST OUTLOOK')
    })
  })
})
