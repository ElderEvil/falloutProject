import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { flushPromises, mount } from '@vue/test-utils'
import { createIconifyMock, createToastMock } from '../../helpers/mocks'
import { ApiError } from '@/core/utils/api'
import type { PetitionCase, PetitionRuling } from '@/modules/social/models/petition'

const { rule } = vi.hoisted(() => ({ rule: vi.fn() }))
const mockToast = createToastMock()

vi.mock('@/modules/social/api/petition', () => ({ petitionApi: { rule } }))
vi.mock('@/core/composables/useToast', () => ({ useToast: () => mockToast }))
vi.mock('@iconify/vue/offline', () => createIconifyMock())

import PetitionPanel from '@/modules/social/components/relationships/PetitionPanel.vue'

const openCase: PetitionCase = {
  relationship_id: 'rel-1',
  requester_id: 'd1',
  subject_id: 'd2',
  tier: 'rivalry',
  quote: "Alice can't work beside them any longer.",
  neglected_ticks: 0,
  options: [
    {
      key: 'separate',
      label: 'Separate them',
      detail: 'Pull the dweller out of the room. Free.',
      cost_caps: 0,
    },
    {
      key: 'reconcile',
      label: 'Reconcile',
      detail: 'Spend 50 caps to warm them to each other.',
      cost_caps: 50,
    },
  ],
}

const mountPanel = (
  petitionCase: PetitionCase = openCase,
  graceTicks = 3,
  souringDecaysAffinity = true
) =>
  mount(PetitionPanel, {
    props: {
      vaultId: 'vault-1',
      petitionCase,
      graceTicks,
      souringDecaysAffinity,
      requesterName: 'Alice',
      subjectName: 'Bob',
    },
  })

const ruleButtons = (wrapper: ReturnType<typeof mount>) =>
  wrapper.findAll('.petition-option button')

describe('PetitionPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    rule.mockReset()
  })

  it('renders both rulings with the priced cost chips', () => {
    const wrapper = mountPanel()

    expect(wrapper.text()).toContain('Alice vs Bob')
    expect(wrapper.text()).toContain("Alice can't work beside them any longer.")
    expect(wrapper.text()).toContain('Separate them')
    expect(wrapper.text()).toContain('FREE')
    expect(wrapper.text()).toContain('Reconcile')
    expect(wrapper.text()).toContain('50 caps')
  })

  it.each([
    ['stays silent while the case is fresh', 0, 3, true, null],
    ['counts one tick in the singular', 1, 3, true, 'Ignored 1 tick'],
    ['counts the ticks inside the grace', 3, 3, true, 'Ignored 3 ticks'],
    ['warns once the grace is spent', 4, 3, true, 'Souring — affinity is falling'],
    ['warns from the first tick when the grace is 0', 1, 0, true, 'Souring — affinity is falling'],
    ['counts without warning when decay is off', 4, 3, false, 'Ignored 4 ticks'],
  ] as const)(
    'neglect line %s',
    (_name, neglectedTicks, graceTicks, souringDecaysAffinity, expected) => {
      const wrapper = mountPanel(
        { ...openCase, neglected_ticks: neglectedTicks },
        graceTicks,
        souringDecaysAffinity
      )
      const line = wrapper.get('.petition-neglect')

      expect(line.text()).toBe(expected ?? '')
    }
  )

  it('disables both rulings while the request is in flight', async () => {
    rule.mockReturnValue(new Promise<PetitionRuling>(() => {}))
    const wrapper = mountPanel()

    await ruleButtons(wrapper)[0].trigger('click')
    await flushPromises()

    for (const button of ruleButtons(wrapper)) {
      expect(button.attributes('disabled')).toBeDefined()
    }
  })

  it('emits refresh and toasts the outcome after a successful ruling', async () => {
    rule.mockResolvedValue({
      option_key: 'reconcile',
      caps_spent: 50,
      affinity: 15,
      relationship_type: 'acquaintance',
    })
    const wrapper = mountPanel()

    await ruleButtons(wrapper)[1].trigger('click')
    await flushPromises()

    expect(rule).toHaveBeenCalledWith('vault-1', 'rel-1', 'reconcile')
    expect(wrapper.emitted('refresh')).toHaveLength(1)
    expect(mockToast.success).toHaveBeenCalledWith(
      expect.stringContaining('−50 caps, affinity now 15')
    )
  })

  it('toasts a 409 instead of crashing when the case is no longer open', async () => {
    rule.mockRejectedValue(new ApiError({ status: 409, detail: 'Case is no longer open' }))
    const wrapper = mountPanel()

    await ruleButtons(wrapper)[0].trigger('click')
    await flushPromises()

    expect(mockToast.warning).toHaveBeenCalledWith(expect.stringContaining('no longer open'))
    expect(mockToast.error).not.toHaveBeenCalled()
    expect(ruleButtons(wrapper)[0].attributes('disabled')).toBeUndefined()
  })
})
