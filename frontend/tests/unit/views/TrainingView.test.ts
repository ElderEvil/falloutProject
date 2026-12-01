import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import TrainingView from '@/modules/progression/views/TrainingView.vue'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useRoomStore } from '@/modules/rooms/stores/room'
import { useVaultStore } from '@/modules/vault/stores/vault'

vi.mock('@/core/plugins/axios', () => ({
  default: { get: vi.fn().mockResolvedValue({ data: [] }) },
}))

const trainingRoom = (id: string, ability: string) => ({
  id,
  ability,
  category: 'training',
  capacity: null,
  size: 3,
})

describe('TrainingView', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  async function mountView(
    stubs: Record<string, unknown> = {},
    ensureVaultLoaded: () => Promise<void> = async () => {}
  ) {
    useAuthStore().token = 'test-token'
    vi.spyOn(useVaultStore(), 'ensureVaultLoaded').mockImplementation(ensureVaultLoaded)

    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/vault/:id/training', component: TrainingView }],
    })
    await router.push('/vault/vault-1/training')
    await router.isReady()

    const wrapper = mount(TrainingView, {
      global: { plugins: [router], stubs: { Icon: true, SidePanel: true, ...stubs } },
    })
    await flushPromises()
    return wrapper
  }

  it('renders the real training queue without a page-level tooltip provider', async () => {
    const wrapper = await mountView()

    expect(wrapper.text()).toContain('Training Center')
    expect(wrapper.text()).toContain('Training Queue')
    expect(wrapper.text().indexOf('Training Queue')).toBeLessThan(
      wrapper.text().indexOf('Apprentices')
    )
    expect(wrapper.get('button[aria-label="Repeat training"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('renders the training shell and offers optional page help', async () => {
    const wrapper = await mountView({
      Teleport: { template: '<div><slot /></div>' },
      SidePanel: { template: '<aside data-testid="side-panel" />' },
      TrainingQueuePanel: { template: '<section data-testid="training-queue" />' },
    })

    expect(wrapper.find('[data-testid="side-panel"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="training-queue"]').exists()).toBe(true)
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)

    await vi.waitFor(() =>
      expect(wrapper.find('button[aria-label="About Training Center"]').exists()).toBe(true)
    )
    await wrapper.find('button[aria-label="About Training Center"]').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('About Training Center')
    expect(wrapper.text()).toContain('Training Duration')
  })

  it('groups rooms by SPECIAL stat and keeps the shared overall capacity', async () => {
    const roomStore = useRoomStore()
    roomStore.rooms = [
      trainingRoom('agility-room', 'agility'),
      trainingRoom('strength-room-2', 'strength'),
      { id: 'production-room', ability: 'strength', category: 'production', capacity: 2, size: 3 },
      trainingRoom('training-room-1', 'strength'),
    ] as typeof roomStore.rooms
    vi.spyOn(roomStore, 'fetchRooms').mockResolvedValue('loaded')

    const wrapper = await mountView({ TrainingQueuePanel: true, TrainingRoomCard: true })

    expect(wrapper.text()).toContain('0 / 6')
    expect(wrapper.findAll('.page-header-metric-value').map((metric) => metric.text())).toEqual([
      '0',
      '0 / 3',
    ])

    const capacity = wrapper.get('[role="group"][aria-label="Overall training capacity"]')
    expect(capacity.text()).toContain('0 / 6')
    expect(capacity.find('[role="progressbar"]').exists()).toBe(false)

    const rows = wrapper.findAll('section[aria-label$="training rooms"]')
    expect(rows.map((row) => row.attributes('aria-label'))).toEqual([
      'Strength training rooms',
      'Agility training rooms',
    ])
    expect(rows[0]!.findAll('training-room-card-stub')).toHaveLength(2)
    expect(rows[1]!.findAll('training-room-card-stub')).toHaveLength(1)
  })

  it('offers a retry instead of the build-a-room copy when the rooms read fails', async () => {
    const roomStore = useRoomStore()
    const fetchRooms = vi.spyOn(roomStore, 'fetchRooms').mockResolvedValue('failed')

    const wrapper = await mountView({ TrainingQueuePanel: true })

    expect(wrapper.text()).toContain('Training rooms unavailable')
    expect(wrapper.text()).not.toContain('No training rooms built yet')

    fetchRooms.mockResolvedValue('loaded')
    await wrapper.get('button[aria-label="Retry loading training rooms"]').trigger('click')
    await flushPromises()

    expect(fetchRooms).toHaveBeenCalledTimes(2)
  })

  it('keeps the genuine empty copy when the rooms read succeeds with nothing built', async () => {
    vi.spyOn(useRoomStore(), 'fetchRooms').mockResolvedValue('loaded')

    const wrapper = await mountView({ TrainingQueuePanel: true })

    expect(wrapper.text()).toContain('No training rooms built yet')
    expect(wrapper.text()).not.toContain('Training rooms unavailable')
  })

  it('offers the retry panel when the vault read fails instead of an empty training center', async () => {
    const fetchRooms = vi.spyOn(useRoomStore(), 'fetchRooms').mockResolvedValue('loaded')

    const wrapper = await mountView({ TrainingQueuePanel: true }, () =>
      Promise.reject(new Error('vault offline'))
    )

    expect(wrapper.text()).toContain('Training rooms unavailable')
    expect(wrapper.text()).not.toContain('No training rooms built yet')
    expect(fetchRooms).not.toHaveBeenCalled()

    vi.mocked(useVaultStore().ensureVaultLoaded).mockResolvedValue()
    await wrapper.get('button[aria-label="Retry loading training rooms"]').trigger('click')
    await flushPromises()

    expect(fetchRooms).toHaveBeenCalledWith('vault-1')
    expect(wrapper.text()).not.toContain('Training rooms unavailable')
    wrapper.unmount()
  })
})
