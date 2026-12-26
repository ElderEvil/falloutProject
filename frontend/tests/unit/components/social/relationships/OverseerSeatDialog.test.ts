import { describe, it, expect, beforeEach, vi } from 'vite-plus/test'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createToastMock } from '../../../helpers/mocks'
import OverseerSeatDialog from '@/modules/social/components/relationships/OverseerSeatDialog.vue'
import { usePetitionBoardStore } from '@/modules/social/stores/petitionBoard'

const { appoint, getBoard } = vi.hoisted(() => ({ appoint: vi.fn(), getBoard: vi.fn() }))
const mockToast = createToastMock()

vi.mock('@/modules/social/api/overseer', () => ({
  overseerApi: { appoint, recall: vi.fn() },
}))
vi.mock('@/modules/social/api/petition', () => ({ petitionApi: { getBoard, rule: vi.fn() } }))
vi.mock('@/core/composables/useToast', () => ({ useToast: () => mockToast }))
// The prompt is about copy and outcome; TerminalConfirmation is covered on its own.
vi.mock('@/core/components/common/TerminalConfirmation.vue', () => ({
  default: {
    name: 'TerminalConfirmation',
    props: ['open', 'title', 'message', 'confirmLabel', 'error'],
    emits: ['confirm', 'cancel'],
    template:
      '<div v-if="open" class="mock-confirm"><p class="mock-title">{{ title }}</p><p class="mock-message">{{ message }}</p><button class="mock-confirm-btn" @click="$emit(\'confirm\')">confirm</button><button class="mock-cancel-btn" @click="$emit(\'cancel\')">cancel</button></div>',
  },
}))

const mountDialog = () => mount(OverseerSeatDialog)

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
  getBoard.mockResolvedValue({ capacity: 2, overseer: null, cases: [] })
})

describe('OverseerSeatDialog', () => {
  it('stays closed until an assignment offers the chair', () => {
    expect(mountDialog().find('.mock-confirm').exists()).toBe(false)
  })

  it('names the offered dweller and what the chair buys', async () => {
    usePetitionBoardStore().offerSeat('vault-1', 'd1', 'Nora Vance')
    const wrapper = mountDialog()
    await flushPromises()

    expect(wrapper.find('.mock-title').text()).toBe('Appoint Nora Vance as Overseer?')
    expect(wrapper.find('.mock-message').text()).toContain('one order a day')
  })

  it('warns that replacing the Overseer ends today’s order', async () => {
    getBoard.mockResolvedValue({
      capacity: 1,
      overseer: { dweller_id: 'd9', name: 'Ada Lee', authority: 3 },
      cases: [],
      orders: { active_key: 'rest_day', options: [] },
    })
    const boardStore = usePetitionBoardStore()
    await boardStore.fetchBoard('vault-1')
    boardStore.offerSeat('vault-1', 'd1', 'Nora Vance')
    const wrapper = mountDialog()

    expect(wrapper.find('.mock-message').text()).toContain('They will replace Ada Lee.')
    expect(wrapper.find('.mock-message').text()).toContain('Today’s order will stop immediately.')
  })

  it('seats the dweller and clears the offer', async () => {
    appoint.mockResolvedValue({ dweller_id: 'd1', name: 'Nora Vance', authority: 9 })
    const boardStore = usePetitionBoardStore()
    boardStore.offerSeat('vault-1', 'd1', 'Nora Vance')
    const wrapper = mountDialog()
    await flushPromises()

    await wrapper.find('.mock-confirm-btn').trigger('click')
    await flushPromises()

    expect(appoint).toHaveBeenCalledWith('vault-1', 'd1')
    expect(mockToast.success).toHaveBeenCalledWith('Nora Vance is now Overseer.')
    expect(boardStore.seatOffer).toBeNull()
    expect(wrapper.find('.mock-confirm').exists()).toBe(false)
  })

  it('keeps the offer open and shows why the seat was refused', async () => {
    appoint.mockRejectedValue(new Error('Only an adult can oversee the vault'))
    const boardStore = usePetitionBoardStore()
    boardStore.offerSeat('vault-1', 'd1', 'Nora Vance')
    const wrapper = mountDialog()
    await flushPromises()

    await wrapper.find('.mock-confirm-btn').trigger('click')
    await flushPromises()

    expect(wrapper.find('.mock-confirm').exists()).toBe(true)
    expect(wrapper.findComponent({ name: 'TerminalConfirmation' }).props('error')).toBe(
      'Only an adult can oversee the vault'
    )
    expect(boardStore.seatOffer).not.toBeNull()
  })

  it('keeps a refusal off a replacement offer', async () => {
    let rejectAppoint!: (reason?: unknown) => void
    appoint.mockReturnValue(
      new Promise((_resolve, reject) => {
        rejectAppoint = reject
      })
    )
    const boardStore = usePetitionBoardStore()
    boardStore.offerSeat('vault-1', 'd1', 'Nora Vance')
    const wrapper = mountDialog()
    await flushPromises()

    await wrapper.find('.mock-confirm-btn').trigger('click')
    // Another Office drop replaces the offer while the first appointment is still in flight.
    boardStore.offerSeat('vault-1', 'd2', 'Hank')
    await flushPromises()
    rejectAppoint(new Error('Only an adult can oversee the vault'))
    await flushPromises()

    expect(wrapper.findComponent({ name: 'TerminalConfirmation' }).props('error')).toBeNull()
    expect(wrapper.find('.mock-title').text()).toBe('Appoint Hank as Overseer?')
  })

  it('drops the offer on cancel so the drop stays a plain assignment', async () => {
    const boardStore = usePetitionBoardStore()
    boardStore.offerSeat('vault-1', 'd1', 'Nora Vance')
    const wrapper = mountDialog()
    await flushPromises()

    await wrapper.find('.mock-cancel-btn').trigger('click')
    await flushPromises()

    expect(appoint).not.toHaveBeenCalled()
    expect(boardStore.seatOffer).toBeNull()
  })
})
