import { describe, it, expect, beforeEach, vi } from 'vite-plus/test'
import { createIconifyMock, createToastMock } from '../../helpers/mocks'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import OverseerOversight from '@/modules/rooms/components/OverseerOversight.vue'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { ApiError } from '@/core/utils/api'
import { withBottomBar } from '../../helpers/roomPanel'
import type { PetitionBoard, PetitionCase } from '@/modules/social/models/petition'

vi.mock('@iconify/vue/offline', () => createIconifyMock())

const { appoint, candidates, getBoard, issueOrder, recall, rule } = vi.hoisted(() => ({
  appoint: vi.fn(),
  candidates: vi.fn(),
  getBoard: vi.fn(),
  issueOrder: vi.fn(),
  recall: vi.fn(),
  rule: vi.fn(),
}))

vi.mock('@/modules/social/api/petition', () => ({ petitionApi: { getBoard, rule } }))
vi.mock('@/modules/social/api/overseer', () => ({
  overseerApi: { appoint, candidates, issueOrder, recall },
}))

const mockToast = createToastMock()
vi.mock('@/core/composables/useToast', () => ({ useToast: () => mockToast }))

vi.mock('@/modules/dwellers/components/DwellerFigure.vue', () => ({
  default: { props: ['alt'], template: '<i>{{ alt }}</i>' },
}))

const petitionCase = (extra: Partial<PetitionCase> = {}): PetitionCase => ({
  relationship_id: 'rel-1',
  requester_id: 'd1',
  subject_id: 'd2',
  tier: 'rivalry',
  quote: "Alice can't work beside Bob any longer.",
  neglected_ticks: 0,
  options: [
    { key: 'separate', label: 'Separate them', detail: 'One of them leaves.', cost_caps: 0 },
    { key: 'reconcile', label: 'Help them get along', detail: 'They stay.', cost_caps: 50 },
  ],
  ...extra,
})
const effect = (gain: boolean, rising: boolean, text: string, amount: string) => ({
  gain,
  rising,
  text,
  amount,
})
const orders = (extra: Partial<NonNullable<PetitionBoard['orders']>> = {}) => ({
  active_key: null,
  next_order_at: null,
  paused: false,
  options: [
    {
      key: 'rest_day',
      label: 'Rest day',
      for_anyone: true,
      effects: [
        effect(true, true, 'Happiness rises', '+8'),
        effect(false, false, 'Make fewer supplies', '-10%'),
      ],
      locked_reason: null,
    },
    {
      key: 'optimised_rota',
      label: 'Optimised rota',
      for_anyone: false,
      effects: [effect(true, true, 'Make more supplies', '+15%')],
      locked_reason: 'Needs a synth Overseer',
    },
  ],
  ...extra,
})
const running = () =>
  orders({
    active_key: 'rest_day',
    next_order_at: new Date(Date.now() + 3_600_000).toISOString(),
  })
const nora = { dweller_id: 'holder', name: 'Nora Vance', authority: 9 }
const board = (extra: Partial<PetitionBoard> = {}): PetitionBoard => ({
  capacity: 2,
  grace_ticks: 3,
  souring_decays_affinity: true,
  overseer: nora,
  cases: [],
  orders: orders(),
  ...extra,
})
const sol = {
  dweller_id: 'sol',
  name: 'Sol Park',
  race: 'Synth',
  order_keys: ['optimised_rota'],
  capacity: 1,
}

describe('OverseerOversight', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.resetAllMocks()
    getBoard.mockResolvedValue(board())
    candidates.mockResolvedValue([sol, { ...sol, dweller_id: 'holder', name: 'Nora Vance' }])
    const { filter } = useDwellerStore()
    filter.allDwellers = [
      { id: 'd1', first_name: 'Alice' },
      { id: 'd2', first_name: 'Bob' },
      { id: 'sol', first_name: 'Sol' },
      { id: 'holder', first_name: 'Nora' },
    ] as never
    useVaultStore().loadedVaults = { 'vault-1': { bottle_caps: 200 } } as never
  })

  const mountOffice = async () => {
    const wrapper = mount(withBottomBar(OverseerOversight), {
      props: {
        vaultId: 'vault-1',
        tabs: [{ value: 'work', label: 'Vault briefing' }],
        modelValue: 'order',
        'onUpdate:modelValue': (modelValue: string) => wrapper.setProps({ modelValue }),
      } as never,
    })
    await flushPromises()
    return wrapper
  }
  type Office = Awaited<ReturnType<typeof mountOffice>>
  const press = async (wrapper: Office, name: string) => {
    const button = wrapper
      .findAll('button')
      .find((entry) => (entry.attributes('aria-label') ?? entry.text()).startsWith(name))
    if (!button) throw new Error(`No button "${name}"`)
    await button.trigger('click')
    await flushPromises()
  }

  it('appoints a first Overseer after showing what they bring', async () => {
    getBoard.mockResolvedValue(board({ overseer: null }))
    const wrapper = await mountOffice()
    expect(wrapper.text()).toContain('Who should lead the vault?')

    await press(wrapper, 'Choose an Overseer')
    expect(wrapper.text()).toContain('Everyone can give Rest day.')
    expect(wrapper.text()).toContain('Optimised rota')
    await press(wrapper, 'Choose Sol Park')
    expect(wrapper.text()).toContain(
      'Sol adds Optimised rota, and can hear one complaint at a time.'
    )
    expect(appoint).not.toHaveBeenCalled()

    await press(wrapper, 'Appoint Sol')
    expect(appoint).toHaveBeenCalledWith('vault-1', 'sol')
    expect(mockToast.success).toHaveBeenCalledWith('Sol Park is now Overseer.')
  })

  it('warns what changing or removing the Overseer costs', async () => {
    getBoard.mockResolvedValue(board({ orders: running() }))
    const wrapper = await mountOffice()

    await press(wrapper, 'Change Overseer')
    // The holder is not offered as their own replacement.
    expect(wrapper.findAll('.candidate')).toHaveLength(1)
    await press(wrapper, 'Choose Sol Park')
    expect(wrapper.text()).toContain('Replace Nora Vance with Sol Park?')
    expect(wrapper.text()).toContain('Rest day will stop immediately.')

    await press(wrapper, 'Back')
    await press(wrapper, 'Leave the job empty')
    expect(wrapper.text()).toContain('Rest day will stop immediately.')
    getBoard.mockResolvedValue(board({ overseer: null, orders: running() }))
    await press(wrapper, 'Remove Nora')
    expect(recall).toHaveBeenCalledWith('vault-1')
    // The wait outlives the job.
    expect(wrapper.find('.order-status').text()).toMatch(/^Next order in/)
  })

  it('finds a candidate by name and retries a failed list', async () => {
    candidates.mockRejectedValueOnce(new Error('offline'))
    const wrapper = await mountOffice()
    await press(wrapper, 'Change Overseer')
    expect(wrapper.find('[role="alert"]').exists()).toBe(true)

    await press(wrapper, 'Try again')
    await wrapper.find('input[type="search"]').setValue('zed')
    expect(wrapper.text()).toContain('No matching dwellers.')
  })

  it('gives a reviewed order in the Overseer’s name and shows it in force', async () => {
    issueOrder.mockResolvedValue(running())
    const wrapper = await mountOffice()
    // Orders this Overseer cannot give are not offered.
    expect(wrapper.findAll('.order-option')).toHaveLength(1)

    await press(wrapper, 'Review Rest day')
    expect(issueOrder).not.toHaveBeenCalled()
    await press(wrapper, 'Give order')

    expect(issueOrder).toHaveBeenCalledWith('vault-1', 'rest_day', 'holder')
    expect(wrapper.find('.order-active').text()).toContain('In force')
    expect(wrapper.find('.order-status').text()).toMatch(/left$/)
    expect(wrapper.find('.order-option').exists()).toBe(false)
  })

  it('does not announce an order that already ended before the reply', async () => {
    issueOrder.mockResolvedValue({ ...running(), active_key: null })
    const wrapper = await mountOffice()
    await press(wrapper, 'Review Rest day')
    await press(wrapper, 'Give order')
    expect(mockToast.success).not.toHaveBeenCalledWith('Rest day is in force.')
    expect(mockToast.warning).toHaveBeenCalled()
  })

  it('never claims a rejected ruling was saved when refresh fails', async () => {
    getBoard
      .mockResolvedValueOnce(board({ cases: [petitionCase({ neglected_ticks: 4 })] }))
      .mockRejectedValueOnce(new Error('offline'))
    rule.mockRejectedValue(new ApiError({ status: 409, detail: 'Already settled' }))
    const wrapper = await mountOffice()
    await press(wrapper, 'Review Separate them')
    await press(wrapper, 'Move Bob')
    expect(getBoard).toHaveBeenCalledTimes(2)
    expect(mockToast.warning).not.toHaveBeenCalledWith(expect.stringContaining('saved'))
  })

  it('ignores a ruling after leaving the complaint desk', async () => {
    getBoard.mockResolvedValue(board({ cases: [petitionCase({ neglected_ticks: 4 })] }))
    const wrapper = await mountOffice()
    let finish!: () => void
    rule.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve({ option_key: 'separate', caps_spent: 0 })
      })
    )
    await press(wrapper, 'Review Separate them')
    await press(wrapper, 'Move Bob')
    wrapper.unmount()
    finish()
    await flushPromises()
    expect(getBoard).toHaveBeenCalledTimes(1)
    expect(mockToast.success).not.toHaveBeenCalled()
  })

  it('re-reads the board and reports a refused order', async () => {
    issueOrder.mockRejectedValue(new Error('The Overseer has changed.'))
    const wrapper = await mountOffice()
    await press(wrapper, 'Review Rest day')
    await press(wrapper, 'Give order')

    expect(mockToast.error).toHaveBeenCalled()
    expect(getBoard).toHaveBeenCalledTimes(2)
  })

  it('re-reads the board when the order runs out', async () => {
    vi.useFakeTimers()
    try {
      getBoard.mockResolvedValueOnce(board({ orders: running() }))
      // Even a failed refresh must not leave an expired order on screen.
      getBoard.mockRejectedValue(new Error('offline'))
      const wrapper = await mountOffice()
      expect(wrapper.find('.order-active').exists()).toBe(true)

      await vi.advanceTimersByTimeAsync(3_660_000)
      await flushPromises()

      expect(getBoard).toHaveBeenCalledTimes(2)
      expect(wrapper.find('.order-active').exists()).toBe(false)
      expect(wrapper.find('.order-option').exists()).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('offers orders again once a paused vault resumes', async () => {
    const vaultStore = useVaultStore()
    vaultStore.gameState = { is_paused: true } as never
    getBoard.mockResolvedValueOnce(board({ orders: orders({ paused: true }) }))
    const wrapper = await mountOffice()
    expect(wrapper.find('.order-status').text()).toContain('Vault paused.')
    expect(wrapper.find('.order-option').exists()).toBe(false)

    vaultStore.gameState = { is_paused: false } as never
    await flushPromises()
    expect(wrapper.find('.order-option').exists()).toBe(true)
  })

  it('opens on a worsening complaint and spends caps only after review', async () => {
    getBoard.mockResolvedValue(board({ cases: [petitionCase({ neglected_ticks: 4 })] }))
    rule.mockResolvedValue({ option_key: 'reconcile', caps_spent: 50, affinity: 15 })
    const refreshVault = vi.spyOn(useVaultStore(), 'refreshVault').mockResolvedValue(undefined)
    const wrapper = await mountOffice()

    expect(wrapper.text()).toContain('Complaints (1)')
    expect(wrapper.find('.petition-worsening').exists()).toBe(true)
    await press(wrapper, 'Review Help them get along')
    expect(wrapper.text()).toContain('Spend 50 caps to help Alice and Bob?')
    expect(rule).not.toHaveBeenCalled()

    await press(wrapper, 'Spend 50 caps')
    expect(rule).toHaveBeenCalledWith('vault-1', 'rel-1', 'reconcile')
    expect(mockToast.success).toHaveBeenCalledWith(
      'Alice and Bob get along better. You spent 50 caps.'
    )
    expect(refreshVault).toHaveBeenCalledWith('vault-1')
  })

  it('says how many caps are missing', async () => {
    useVaultStore().loadedVaults = { 'vault-1': { bottle_caps: 12 } } as never
    getBoard.mockResolvedValue(board({ cases: [petitionCase({ neglected_ticks: 4 })] }))
    const wrapper = await mountOffice()

    const paid = wrapper.findAll('.petition-option')[1]!
    expect(paid.text()).toContain('You need 50 caps. You have 12.')
    expect(paid.attributes('disabled')).toBeDefined()
  })

  it('re-reads the board when the complaint is already settled', async () => {
    getBoard.mockResolvedValue(board({ cases: [petitionCase({ neglected_ticks: 4 })] }))
    rule.mockRejectedValue(new ApiError({ status: 409, detail: 'Case is no longer open' }))
    const wrapper = await mountOffice()
    await press(wrapper, 'Review Separate them')
    await press(wrapper, 'Move Bob')

    expect(mockToast.warning).toHaveBeenCalledWith('Things changed. Review the latest choices.')
    expect(getBoard).toHaveBeenCalledTimes(2)
    expect(wrapper.find('.petition-option').exists()).toBe(true)
  })

  it('keeps the review open when a decision could not be saved', async () => {
    getBoard.mockResolvedValue(board({ cases: [petitionCase({ neglected_ticks: 4 })] }))
    rule.mockRejectedValue(new Error('offline'))
    const wrapper = await mountOffice()
    await press(wrapper, 'Review Separate them')
    await press(wrapper, 'Move Bob')

    expect(mockToast.error).toHaveBeenCalled()
    expect(wrapper.text()).toContain('Move Bob out of the room?')
  })

  it('shows Vault 99’s election with no way to change the Overseer', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-17T12:00:00Z') })
    try {
      const election = {
        held_at: '2026-12-17T06:00:00Z',
        next_election_at: '2026-12-18T06:00:00Z',
        voters: 7,
        tally: [
          { name: 'Nora', votes: 4 },
          { name: 'Alice', votes: 3 },
        ],
      }
      getBoard.mockResolvedValue(board({ election }))
      const wrapper = await mountOffice()

      expect(wrapper.text()).not.toContain('Change Overseer')
      expect(wrapper.find('.governance').text()).toContain('Next election in 18h 0m')
      expect(wrapper.find('.governance').text()).toContain('Nora 4 · Alice 3 · 7 voters')
      await press(wrapper, 'Review Rest day')
      expect(wrapper.text()).toContain('If someone else wins the election, this order ends.')
    } finally {
      vi.useRealTimers()
    }
  })

  it('waits for Vault 99’s first vote', async () => {
    getBoard.mockResolvedValue(
      board({
        overseer: null,
        election: { held_at: null, next_election_at: null, voters: 0, tally: [] },
      })
    )
    const wrapper = await mountOffice()
    expect(wrapper.text()).toContain('Waiting for the election.')
    expect(wrapper.text()).toContain('First election once')
    expect(wrapper.text()).not.toContain('Choose an Overseer')
  })

  it('has no order desk in Vault 66', async () => {
    getBoard.mockResolvedValue(
      board({
        overseer: null,
        orders: null,
        assembly: {
          held_at: '2026-12-17T06:00:00Z',
          next_session_at: null,
          voters: 5,
          ruling: 'reconcile',
          case: 'Ada Vance and Bea Cole',
          separate: 2,
          reconcile: 3,
          unaffordable: false,
        },
      })
    )
    const wrapper = await mountOffice()
    expect(wrapper.text()).not.toContain('Daily order')
    expect(wrapper.text()).toContain('No complaints right now.')
    expect(wrapper.find('.governance').text()).toContain(
      'Last vote: reconciled Ada Vance and Bea Cole, 3–2 · 5 voters'
    )
  })

  it('offers a retry in place when the Office does not load', async () => {
    getBoard.mockRejectedValueOnce(new Error('offline'))
    const wrapper = await mountOffice()
    expect(wrapper.find('.office-failed').exists()).toBe(true)

    await press(wrapper, 'Try again')
    expect(wrapper.find('.office-failed').exists()).toBe(false)
    expect(wrapper.find('.order-desk').exists()).toBe(true)
  })
})
