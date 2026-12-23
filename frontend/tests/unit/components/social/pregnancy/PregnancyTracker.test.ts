import { describe, it, expect, vi, beforeEach } from 'vite-plus/test'
import { createIconifyMock } from '../../../helpers/mocks'
import { mount, flushPromises } from '@vue/test-utils'
import PregnancyTracker from '@/modules/social/components/pregnancy/PregnancyTracker.vue'

vi.mock('@iconify/vue/offline', () => createIconifyMock())

const {
  activePregnancies,
  allDwellers,
  dwellers,
  fetchVaultPregnancies,
  deliverBaby,
  refreshDwellerProjections,
} = vi.hoisted(() => ({
  activePregnancies: [] as Record<string, unknown>[],
  allDwellers: [] as Record<string, unknown>[],
  dwellers: [] as Record<string, unknown>[],
  fetchVaultPregnancies: vi.fn(),
  deliverBaby: vi.fn(),
  refreshDwellerProjections: vi.fn(),
}))

vi.mock('@/modules/social/stores/pregnancy', () => ({
  usePregnancyStore: () => ({
    activePregnancies,
    isLoading: false,
    fetchVaultPregnancies,
    deliverBaby,
    formatTimeRemaining: (seconds: number) => `${seconds}s`,
  }),
}))

vi.mock('@/modules/dwellers/stores/dweller', () => ({
  useDwellerStore: () => ({
    filter: {
      allDwellers,
      dwellers,
      refreshDwellerProjections,
    },
  }),
}))

vi.mock('@/modules/auth/stores/auth', () => ({
  useAuthStore: () => ({ token: 'mock-token' }),
}))

vi.mock('@/core/composables/usePolling', () => ({
  usePolling: () => ({ pause: vi.fn() }),
}))

vi.mock('@/modules/social/components/pregnancy/PregnancyCard.vue', () => ({
  default: {
    name: 'PregnancyCard',
    template: '<button class="deliver" @click="$emit(\'deliver\')" />',
    props: ['pregnancy', 'mother', 'father', 'isDelivering'],
    emits: ['deliver', 'recheck'],
  },
}))

function mountTracker() {
  return mount(PregnancyTracker, {
    props: { vaultId: 'v1', autoRefresh: false },
  })
}

describe('PregnancyTracker', () => {
  beforeEach(() => {
    activePregnancies.length = 0
    allDwellers.length = 0
    dwellers.length = 0
    fetchVaultPregnancies.mockReset()
    deliverBaby.mockReset()
    refreshDwellerProjections.mockReset()
  })

  it('resolves parent dwellers from allDwellers and passes objects to PregnancyCard', async () => {
    allDwellers.push(
      { id: 'm1', first_name: 'Alice', last_name: 'Smith' },
      { id: 'f1', first_name: 'Bob', last_name: 'Jones' }
    )
    activePregnancies.push({
      id: 'p1',
      mother_id: 'm1',
      father_id: 'f1',
      status: 'pregnant',
      progress_percentage: 50,
      time_remaining_seconds: 5400,
      is_due: false,
    })
    fetchVaultPregnancies.mockResolvedValue(undefined)

    const wrapper = mountTracker()
    await flushPromises()

    const card = wrapper.findComponent({ name: 'PregnancyCard' })
    expect(card.exists()).toBe(true)
    expect(card.props('mother')).toEqual({ id: 'm1', first_name: 'Alice', last_name: 'Smith' })
    expect(card.props('father')).toEqual({ id: 'f1', first_name: 'Bob', last_name: 'Jones' })
  })

  it('falls back to dwellers when allDwellers is empty', async () => {
    dwellers.push({ id: 'm1', first_name: 'Alice', last_name: 'Smith' })
    activePregnancies.push({
      id: 'p1',
      mother_id: 'm1',
      father_id: 'f1',
      status: 'pregnant',
      progress_percentage: 50,
      time_remaining_seconds: 5400,
      is_due: false,
    })
    fetchVaultPregnancies.mockResolvedValue(undefined)

    const wrapper = mountTracker()
    await flushPromises()

    const card = wrapper.findComponent({ name: 'PregnancyCard' })
    expect(card.props('mother')).toEqual({ id: 'm1', first_name: 'Alice', last_name: 'Smith' })
  })

  it('fetches vault pregnancies on mount', async () => {
    fetchVaultPregnancies.mockResolvedValue(undefined)

    mountTracker()
    await flushPromises()

    expect(fetchVaultPregnancies).toHaveBeenCalledWith('v1')
  })

  it.each([false, true])(
    'refreshes rosters only for the delivering vault (switched %s)',
    async (switched) => {
      activePregnancies.push({
        id: 'p1',
        mother_id: 'm1',
        father_id: 'f1',
        status: 'pregnant',
        progress_percentage: 100,
        time_remaining_seconds: 0,
        is_due: true,
      })
      fetchVaultPregnancies.mockResolvedValue(undefined)
      deliverBaby.mockImplementation(async () => {
        if (switched) await wrapper.setProps({ vaultId: 'v2' })
        return { pregnancy_id: 'p1', children: [], message: 'Delivered' }
      })
      refreshDwellerProjections.mockResolvedValue(undefined)

      const wrapper = mountTracker()
      await flushPromises()
      await wrapper.get('.deliver').trigger('click')
      await flushPromises()

      expect(deliverBaby).toHaveBeenCalledWith('p1')
      expect(refreshDwellerProjections.mock.calls).toEqual(switched ? [] : [['v1']])
      expect(wrapper.emitted('delivered')?.length ?? 0).toBe(switched ? 0 : 1)
    }
  )

  it('passes undefined parents when dwellers are not loaded yet', async () => {
    activePregnancies.push({
      id: 'p1',
      mother_id: 'm1',
      father_id: 'f1',
      status: 'pregnant',
      progress_percentage: 50,
      time_remaining_seconds: 5400,
      is_due: false,
    })
    fetchVaultPregnancies.mockResolvedValue(undefined)

    const wrapper = mountTracker()
    await flushPromises()

    const card = wrapper.findComponent({ name: 'PregnancyCard' })
    expect(card.exists()).toBe(true)
    expect(card.props('mother')).toBeUndefined()
    expect(card.props('father')).toBeUndefined()
  })
})
