import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

const route = vi.hoisted(() => ({ params: { id: 'vault-1' }, query: {} }))

vi.mock('vue-router', () => ({
  useRoute: () => route,
}))

import RoomMenu from '@/modules/rooms/components/RoomMenu.vue'
import { roomApi } from '@/modules/rooms/api/room'
import { useRoomStore } from '@/modules/rooms/stores/room'

const stubs = {
  RoomMenuItem: { template: '<li class="room-item" />' },
  Input: { props: ['modelValue'], template: '<input />' },
  Button: { template: '<button v-bind="$attrs"><slot /></button>' },
}

function mountMenu() {
  return mount(RoomMenu, { global: { stubs } })
}

describe('RoomMenu', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    route.params.id = 'vault-1'
  })

  it('offers a retry instead of the no-match copy when the buildable read fails', async () => {
    const roomStore = useRoomStore()
    roomStore.availableRooms = []
    roomStore.buildableRoomsFailed = true
    const retry = vi.spyOn(roomStore, 'fetchBuildableRooms').mockResolvedValue()

    const wrapper = mountMenu()

    expect(wrapper.text()).toContain('Buildable rooms could not be loaded')
    expect(wrapper.text()).not.toContain('No rooms match your search')

    await wrapper.get('button[aria-label="Retry loading buildable rooms"]').trigger('click')

    expect(retry).toHaveBeenCalledWith('vault-1')
  })

  it('keeps the retry alert and disables the retry while the request is in flight', async () => {
    const roomStore = useRoomStore()
    roomStore.availableRooms = []
    roomStore.buildableRoomsFailed = true
    let settle!: (rooms: []) => void
    const buildable = vi.spyOn(roomApi, 'getBuildable').mockImplementation(
      () =>
        new Promise((resolve) => {
          settle = resolve
        })
    )

    const wrapper = mountMenu()
    await wrapper.get('button[aria-label="Retry loading buildable rooms"]').trigger('click')
    await flushPromises()

    expect(buildable).toHaveBeenCalledWith('vault-1')
    expect(wrapper.text()).toContain('Buildable rooms could not be loaded')
    expect(wrapper.text()).not.toContain('No rooms match your search')
    const retryButton = wrapper.get('button[aria-label="Retry loading buildable rooms"]')
    expect(retryButton.attributes('disabled')).toBeDefined()
    expect(retryButton.text()).toContain('Retrying…')

    settle([])
    await flushPromises()
  })

  it('shows the empty copy only after a successful load with no matches', async () => {
    const roomStore = useRoomStore()
    roomStore.availableRooms = []
    roomStore.buildableRoomsFailed = true
    let settle!: (rooms: []) => void
    vi.spyOn(roomApi, 'getBuildable').mockImplementation(
      () =>
        new Promise((resolve) => {
          settle = resolve
        })
    )

    const wrapper = mountMenu()
    await wrapper.get('button[aria-label="Retry loading buildable rooms"]').trigger('click')
    await flushPromises()

    expect(wrapper.text()).not.toContain('No rooms match your search')
    expect(wrapper.text()).toContain('Buildable rooms could not be loaded')

    settle([])
    await flushPromises()

    expect(wrapper.text()).toContain('No rooms match your search')
    expect(wrapper.text()).not.toContain('Buildable rooms could not be loaded')
  })

  it('keeps the search copy when the buildable read succeeded with nothing to build', () => {
    const roomStore = useRoomStore()
    roomStore.availableRooms = []
    roomStore.buildableRoomsFailed = false

    const wrapper = mountMenu()

    expect(wrapper.text()).toContain('No rooms match your search')
    expect(wrapper.text()).not.toContain('Buildable rooms could not be loaded')
  })

  it('lists the buildable rooms without either message when the read succeeded', () => {
    const roomStore = useRoomStore()
    roomStore.availableRooms = [
      { name: 'Power Generator', category: 'production' },
      { name: 'Weight Room', category: 'training' },
    ] as typeof roomStore.availableRooms

    const wrapper = mountMenu()

    expect(wrapper.findAll('.room-item')).toHaveLength(2)
    expect(wrapper.text()).not.toContain('Buildable rooms could not be loaded')
    expect(wrapper.text()).not.toContain('No rooms match your search')
  })
})
