import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createIconifyMock } from '../../helpers/mocks'

const getDeletedDwellers = vi.hoisted(() => vi.fn())

vi.mock('@/modules/dwellers/api/management', () => ({ getDeletedDwellers }))
vi.mock('@iconify/vue', () => createIconifyMock())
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
})
