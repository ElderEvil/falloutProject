import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createIconifyMock } from '../../helpers/mocks'

const getDeletedDwellers = vi.hoisted(() => vi.fn())

vi.mock('@/modules/dwellers/api/management', () => ({ getDeletedDwellers }))
vi.mock('@iconify/vue/offline', () => createIconifyMock())
vi.mock('@/core/components/common/TerminalModal.vue', () => ({
  default: {
    props: ['open', 'title'],
    template: '<section v-if="open" :data-title="title"><slot /></section>',
  },
}))
vi.mock('@/modules/dwellers/components/DwellerPortrait.vue', () => ({
  default: { props: ['thumbnailUrl', 'alt'], template: '<span class="portrait-mock" />' },
}))

import RecentlyDepartedDialog from '@/modules/dwellers/components/RecentlyDepartedDialog.vue'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'

const departed = [
  { id: 'd1', first_name: 'Ada', last_name: 'Lovelace', level: 7, thumbnail_url: '/static/a.png' },
  { id: 'd2', first_name: 'Bram', last_name: null, level: 3, thumbnail_url: null },
]

function mountDialog() {
  return mount(RecentlyDepartedDialog, {
    props: { open: true, vaultId: 'vault-1' },
  })
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('RecentlyDepartedDialog', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    getDeletedDwellers.mockResolvedValue(departed)
  })

  it('lists soft-deleted dwellers and restores one through the roster owner', async () => {
    const restore = vi
      .spyOn(useDwellerStore().management, 'restoreDeletedDweller')
      .mockResolvedValue(true)

    const wrapper = mountDialog()
    await flushPromises()

    expect(getDeletedDwellers).toHaveBeenCalledWith('vault-1')
    expect(wrapper.text()).toContain('Ada Lovelace')
    expect(wrapper.text()).toContain('Bram')

    await wrapper.get('button[aria-label="Restore Ada Lovelace"]').trigger('click')
    await flushPromises()

    expect(restore).toHaveBeenCalledWith('d1', 'vault-1')
    expect(wrapper.text()).not.toContain('Ada Lovelace')
    expect(wrapper.text()).toContain('Bram')
  })

  it('shows the empty state when nobody has departed', async () => {
    getDeletedDwellers.mockResolvedValue([])

    const wrapper = mountDialog()
    await flushPromises()

    expect(wrapper.text()).toContain('No recently departed')
  })

  it('offers a retry instead of the empty state when the list read fails', async () => {
    getDeletedDwellers.mockRejectedValueOnce(new Error('boom'))

    const wrapper = mountDialog()
    await flushPromises()

    expect(wrapper.text()).toContain('could not be loaded')
    expect(wrapper.text()).not.toContain('No recently departed')

    await wrapper.get('button[aria-label="Retry loading departed dwellers"]').trigger('click')
    await flushPromises()

    expect(getDeletedDwellers).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('Ada Lovelace')
  })

  it('ignores a list response that a newer load superseded', async () => {
    const stale = deferred<typeof departed>()
    const fresh = deferred<typeof departed>()
    getDeletedDwellers.mockReturnValueOnce(stale.promise).mockReturnValueOnce(fresh.promise)

    const wrapper = mountDialog()
    await wrapper.setProps({ vaultId: 'vault-2' })

    fresh.resolve([
      { id: 'd9', first_name: 'Cara', last_name: null, level: 2, thumbnail_url: null },
    ])
    await flushPromises()
    stale.resolve(departed)
    await flushPromises()

    expect(getDeletedDwellers).toHaveBeenLastCalledWith('vault-2')
    expect(wrapper.text()).toContain('Cara')
    expect(wrapper.text()).not.toContain('Ada Lovelace')
  })

  it('ignores a superseded failure instead of clearing the newer list', async () => {
    const stale = deferred<typeof departed>()
    getDeletedDwellers.mockReturnValueOnce(stale.promise).mockResolvedValueOnce(departed)

    const wrapper = mountDialog()
    await wrapper.setProps({ vaultId: 'vault-2' })
    await flushPromises()
    expect(wrapper.text()).toContain('Ada Lovelace')

    stale.reject(new Error('boom'))
    await flushPromises()

    expect(wrapper.text()).toContain('Ada Lovelace')
    expect(wrapper.text()).not.toContain('could not be loaded')
  })

  it('clears the previous vault rows before reloading after a vault switch', async () => {
    const pending = deferred<typeof departed>()
    getDeletedDwellers.mockResolvedValueOnce(departed).mockReturnValueOnce(pending.promise)

    const wrapper = mountDialog()
    await flushPromises()
    expect(wrapper.text()).toContain('Ada Lovelace')

    await wrapper.setProps({ vaultId: 'vault-2' })
    await flushPromises()

    expect(getDeletedDwellers).toHaveBeenLastCalledWith('vault-2')
    expect(wrapper.text()).not.toContain('Ada Lovelace')

    pending.resolve([
      { id: 'd9', first_name: 'Cara', last_name: null, level: 2, thumbnail_url: null },
    ])
    await flushPromises()

    expect(wrapper.text()).toContain('Cara')
  })
})
