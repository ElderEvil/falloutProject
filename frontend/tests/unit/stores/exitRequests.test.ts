import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createAxiosMock, createIconifyMock, createToastMock } from '../helpers/mocks'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import axios from '@/core/plugins/axios'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useExitRequestStore } from '@/modules/dwellers/stores/exitRequests'
import ExitRequestModal from '@/modules/dwellers/components/modals/ExitRequestModal.vue'

const toastMock = createToastMock()

vi.mock('@/core/plugins/axios', () => createAxiosMock())

vi.mock('@/core/composables/useToast', () => ({
  useToast: () => toastMock,
}))

vi.mock('@iconify/vue/offline', () =>
  createIconifyMock({ template: '<div class="mock-icon" :data-icon="icon"></div>' })
)

const vault = vi.hoisted(() => ({ activeVaultId: 'vault-1' }))
vi.mock('@/modules/vault/stores/vault', () => ({
  useVaultStore: () => vault,
}))

const pendingRequest = {
  dweller_id: 'dweller-1',
  dweller_name: 'Alice Smith',
  level: 5,
  happiness: 30,
  refusal_happiness_penalty: 10,
}

describe('useExitRequestStore', () => {
  beforeEach(() => {
    vault.activeVaultId = 'vault-1'
    setActivePinia(createPinia())
    vi.clearAllMocks()
  })

  it('loads the pending exit requests for the vault', async () => {
    const store = useExitRequestStore()
    vi.mocked(axios.get).mockResolvedValue({
      data: [pendingRequest],
    })

    await store.load('vault-1')
    expect(axios.get).toHaveBeenCalledWith('/api/v1/dwellers/vault/vault-1/exit-requests')
    expect(store.requests).toEqual([pendingRequest])
    expect(store.isLoading).toBe(false)
  })

  it('shows an error toast when loading fails', async () => {
    const store = useExitRequestStore()
    vi.mocked(axios.get).mockRejectedValue(new Error('boom'))

    await store.load('vault-1')
    expect(store.requests).toEqual([])
    expect(toastMock.error).toHaveBeenCalledWith(
      expect.stringContaining('Failed to load exit requests')
    )
  })

  it.each(['vault', 'account'])('discards a grant after switching %s', async (context) => {
    const store = useExitRequestStore()
    vi.mocked(axios.post).mockResolvedValue({ data: pendingRequest })
    const grant = store.grant(pendingRequest.dweller_id)
    if (context === 'vault') vault.activeVaultId = 'vault-2'
    else useAuthStore().sessionGeneration++
    expect(await grant).toBe(false)
    expect(axios.get).not.toHaveBeenCalled()
    expect(toastMock.warning).not.toHaveBeenCalled()
  })

  it('grants an exit request and removes the dweller from the pending list', async () => {
    const store = useExitRequestStore()
    store.requests = [pendingRequest]
    vi.mocked(axios.post).mockResolvedValue({
      data: { dweller_id: 'dweller-1', dweller_name: 'Alice Smith', granted: true, happiness: 30 },
    })

    const refreshing: (string | null)[] = []
    vi.mocked(axios.get).mockImplementation(async () => {
      refreshing.push(store.grantedExitId)
      return { data: [] }
    })
    const result = await store.grant('dweller-1')
    expect(refreshing).toContain('dweller-1')
    expect(store.grantedExitId).toBeNull()
    expect(axios.post).toHaveBeenCalledWith('/api/v1/dwellers/dweller-1/grant-exit')
    expect(result).toBe(true)
    expect(store.requests).toEqual([])
    expect(toastMock.warning).toHaveBeenCalledWith(expect.stringContaining('walked out'))
  })

  it('refuses an exit request, resolving it and warning about the cost', async () => {
    const store = useExitRequestStore()
    store.requests = [pendingRequest]
    vi.mocked(axios.post).mockResolvedValue({
      data: { dweller_id: 'dweller-1', dweller_name: 'Alice Smith', granted: false, happiness: 20 },
    })

    const result = await store.refuse('dweller-1', 10)
    expect(axios.post).toHaveBeenCalledWith('/api/v1/dwellers/dweller-1/refuse-exit')
    expect(result).toBe(true)
    expect(store.requests).toEqual([])
    expect(toastMock.warning).toHaveBeenCalledWith(expect.stringContaining('loses 10 happiness'))
  })

  it('drops the requests of the previous vault even when the next load fails', async () => {
    const store = useExitRequestStore()
    vi.mocked(axios.get).mockResolvedValueOnce({ data: [pendingRequest] })
    await store.load('vault-1')
    vi.mocked(axios.get).mockRejectedValueOnce(new Error('boom'))
    await store.load('vault-2')
    expect(store.requests).toEqual([])
  })

  it('ignores a poll that was read before the answer', async () => {
    const store = useExitRequestStore()
    vi.mocked(axios.get).mockResolvedValueOnce({ data: [pendingRequest] })
    await store.load('vault-1')
    let answer!: (value: { data: (typeof pendingRequest)[] }) => void
    vi.mocked(axios.get).mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const poll = store.load('vault-1')
    vi.mocked(axios.post).mockResolvedValue({ data: pendingRequest })
    await store.refuse('dweller-1', 10)
    answer({ data: [pendingRequest] })
    await poll
    expect(store.requests).toEqual([])
    expect(store.isLoading).toBe(false)
  })

  it('drops an answered request from a load started after switching away and back', async () => {
    const other = { ...pendingRequest, dweller_id: 'dweller-2' }
    const store = useExitRequestStore()
    vi.mocked(axios.get).mockResolvedValueOnce({ data: [pendingRequest] })
    await store.load('vault-1')
    let refused!: (value: unknown) => void
    vi.mocked(axios.post).mockReturnValueOnce(new Promise((resolve) => (refused = resolve)))
    const refusal = store.refuse('dweller-1', 10)
    vi.mocked(axios.get).mockResolvedValueOnce({ data: [] })
    await store.load('vault-2')
    let answer!: (value: unknown) => void
    vi.mocked(axios.get).mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    const back = store.load('vault-1')
    refused({ data: pendingRequest })
    await refusal
    answer({ data: [pendingRequest, other] })
    await back
    expect(store.requests).toEqual([other])

    // A request made again later is a new one.
    vi.mocked(axios.get).mockResolvedValueOnce({ data: [pendingRequest] })
    await store.load('vault-1')
    expect(store.requests).toEqual([pendingRequest])
  })

  it('keeps the request standing when refusing fails', async () => {
    const store = useExitRequestStore()
    store.requests = [pendingRequest]
    vi.mocked(axios.post).mockRejectedValue(new Error('boom'))

    const result = await store.refuse('dweller-1', 10)
    expect(result).toBe(false)
    expect(store.requests).toEqual([pendingRequest])
    expect(toastMock.error).toHaveBeenCalledWith(expect.stringContaining('Failed to refuse'))
  })
})

const mountModal = () =>
  mount(ExitRequestModal, {
    global: {
      plugins: [createPinia()],
      stubs: { Teleport: { template: '<div class="mock-modal"><slot /></div>' } },
    },
  })

describe('ExitRequestModal', () => {
  beforeEach(() => {
    vault.activeVaultId = 'vault-1'
    setActivePinia(createPinia())
    vi.clearAllMocks()
    localStorage.clear()
  })

  it('closes the modal after a successful refusal', async () => {
    vi.mocked(axios.get).mockResolvedValue({ data: [pendingRequest] })
    vi.mocked(axios.post).mockResolvedValue({
      data: { dweller_id: 'dweller-1', dweller_name: 'Alice Smith', granted: false, happiness: 20 },
    })

    const wrapper = mountModal()
    await flushPromises()
    const refuse = wrapper.findAll('button').find((button) => button.text().includes('Refuse'))
    await refuse!.trigger('click')
    await flushPromises()
    expect(axios.post).toHaveBeenCalledWith('/api/v1/dwellers/dweller-1/refuse-exit')
    expect(wrapper.findComponent({ name: 'Dialog' }).props('open')).toBe(false)
  })

  it('closes after deciding even when more requests are queued', async () => {
    const second = { ...pendingRequest, dweller_id: 'dweller-2', dweller_name: 'Bob Jones' }
    vi.mocked(axios.get).mockResolvedValue({ data: [pendingRequest, second] })
    vi.mocked(axios.post).mockResolvedValue({
      data: { dweller_id: 'dweller-1', dweller_name: 'Alice Smith', granted: false, happiness: 20 },
    })

    const wrapper = mountModal()
    await flushPromises()
    const refuse = wrapper.findAll('button').find((button) => button.text().includes('Refuse'))
    await refuse!.trigger('click')
    await flushPromises()
    expect(wrapper.findComponent({ name: 'Dialog' }).props('open')).toBe(false)
  })

  it('re-checks for a raised ask on an interval', async () => {
    localStorage.setItem('token', 'test-token')
    vi.useFakeTimers()
    try {
      vi.mocked(axios.get).mockResolvedValue({ data: [] })

      const wrapper = mountModal()
      await flushPromises()
      vi.mocked(axios.get).mockClear()
      vi.advanceTimersByTime(60_000)
      await flushPromises()
      expect(axios.get).toHaveBeenCalledWith(expect.stringContaining('/exit-requests'))
      wrapper.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('opens for a pending request and closes without deciding when dismissed', async () => {
    vi.mocked(axios.get).mockResolvedValue({
      data: [pendingRequest],
    })

    const wrapper = mountModal()
    await flushPromises()
    expect(wrapper.find('.mock-modal').exists()).toBe(true)
    expect(wrapper.text()).toContain('Alice Smith')
    expect(wrapper.text()).toContain('the whole vault loses 10 happiness')
    expect(wrapper.text()).toContain('Refuse — vault −10')
    const decideLater = wrapper
      .findAll('button')
      .find((button) => button.text().includes('Decide Later'))
    await decideLater!.trigger('click')
    await flushPromises()
    expect(wrapper.findComponent({ name: 'Dialog' }).props('open')).toBe(false)
    expect(useExitRequestStore().requests).toEqual([pendingRequest])
    expect(Number(localStorage.getItem('exitRequestSnoozedUntil'))).toBeGreaterThan(Date.now())
  })
})
