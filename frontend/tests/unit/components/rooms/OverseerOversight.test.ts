import { describe, it, expect, beforeEach, vi } from 'vite-plus/test'
import { createIconifyMock, createToastMock } from '../../helpers/mocks'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import OverseerOversight from '@/modules/rooms/components/OverseerOversight.vue'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import type { PetitionBoard, PetitionCase } from '@/modules/social/models/petition'

vi.mock('@iconify/vue/offline', () => createIconifyMock())

const { getBoard, recall, rule } = vi.hoisted(() => ({
  getBoard: vi.fn(),
  recall: vi.fn(),
  rule: vi.fn(),
}))

vi.mock('@/modules/social/api/petition', () => ({ petitionApi: { getBoard, rule } }))
vi.mock('@/modules/social/api/overseer', () => ({ overseerApi: { appoint: vi.fn(), recall } }))

const mockToast = createToastMock()
vi.mock('@/core/composables/useToast', () => ({ useToast: () => mockToast }))

const petitionCase = (id: string, requester: string, subject: string): PetitionCase => ({
  relationship_id: id,
  requester_id: requester,
  subject_id: subject,
  tier: 'rivalry',
  quote: 'They cannot share a room.',
  neglected_ticks: 0,
  options: [
    { key: 'separate', label: 'Separate them', detail: 'Pull them out.', cost_caps: 0 },
    { key: 'reconcile', label: 'Reconcile', detail: 'Warm them up.', cost_caps: 50 },
  ],
})

const board = (seated: boolean, cases: PetitionCase[]): PetitionBoard => ({
  capacity: seated ? 2 : 1,
  grace_ticks: 3,
  souring_decays_affinity: true,
  overseer: seated ? { dweller_id: 'holder', name: 'Nora', authority: 9 } : null,
  cases,
})

describe('OverseerOversight', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    getBoard.mockResolvedValue(board(false, []))
    const { filter } = useDwellerStore()
    filter.allDwellers = [
      { id: 'd1', first_name: 'Alice' },
      { id: 'd2', first_name: 'Bob' },
    ] as never
  })

  const mountPanel = () => mount(OverseerOversight, { props: { vaultId: 'vault-1' } })

  it('reads the board for the room it is opened in', async () => {
    mountPanel()
    await flushPromises()

    expect(getBoard).toHaveBeenCalledWith('vault-1')
  })

  it('states the oversight line in the Office', async () => {
    getBoard.mockResolvedValue(board(true, []))
    const wrapper = mountPanel()
    await flushPromises()

    expect(wrapper.find('.overseer-label').text()).toBe('OVERSIGHT · Nora · authority 9 · 2 cases')
  })

  it('renders one petition panel per case on the desk', async () => {
    getBoard.mockResolvedValue(
      board(true, [petitionCase('rel-1', 'd1', 'd2'), petitionCase('rel-2', 'd2', 'd1')])
    )
    const wrapper = mountPanel()
    await flushPromises()

    expect(wrapper.findAll('.petition-panel')).toHaveLength(2)
    expect(wrapper.text()).toContain('Alice vs Bob')
  })

  it('says the desk is empty rather than showing nothing', async () => {
    const wrapper = mountPanel()
    await flushPromises()

    expect(wrapper.find('.petition-empty').text()).toContain('No petition on the desk')
  })

  it('recalls the seat and re-reads the desk', async () => {
    getBoard.mockResolvedValue(board(true, []))
    recall.mockResolvedValue(undefined)
    const wrapper = mountPanel()
    await flushPromises()

    await wrapper.find('.overseer-recall').trigger('click')
    await flushPromises()

    expect(recall).toHaveBeenCalledWith('vault-1')
    expect(mockToast.success).toHaveBeenCalledWith(expect.stringContaining('chair is vacant'))
  })

  it('offers a retry in place when the board read fails', async () => {
    getBoard.mockRejectedValueOnce(new Error('board unavailable'))
    const wrapper = mountPanel()
    await flushPromises()

    expect(wrapper.find('.overseer-header').exists()).toBe(false)
    expect(wrapper.find('.petition-failed').text()).toContain('The desk did not load')

    getBoard.mockResolvedValue(board(true, []))
    await wrapper.find('[aria-label="Retry loading the petition desk"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('.petition-failed').exists()).toBe(false)
    expect(wrapper.find('.overseer-header').exists()).toBe(true)
  })
})
