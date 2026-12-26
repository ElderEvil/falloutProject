import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent } from 'vue'
import type { RoomPanel } from '@/modules/rooms/models/roomParts'
import { useArenaStore } from '@/modules/rooms/stores/arena'
import { mount, flushPromises } from '@vue/test-utils'
import { withBottomBar } from '../../helpers/roomPanel'
import ArenaRoomDetail from '@/modules/rooms/components/ArenaRoomDetail.vue'

const loadingState = vi.hoisted(() => ({
  loading: false,
  failed: false,
  retry: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/modules/rooms/composables/useArenaRoom', async () => {
  const { computed, ref } = await import('vue')
  const { useArenaStore } = await import('@/modules/rooms/stores/arena')
  return {
    useArenaRoom: (_vaultId: string, roomId: string) => ({
      roomState: computed(() => useArenaStore().getRoom(roomId)),
      isLoading: computed(() => loadingState.loading),
      loadFailed: computed(() => loadingState.failed),
      skillsEnabled: ref(true),
      pendingSkills: ref(new Set<string>()),
      damageNumbers: ref([]),
      attackingTeam: ref(null),
      attackingFighterId: ref(null),
      skillBurst: ref(null),
      load: () => Promise.resolve(),
      retry: loadingState.retry,
      refresh: () => Promise.resolve(),
      queueSkill: () => Promise.resolve(),
      startFight: () => Promise.resolve(true),
      stopFight: () => Promise.resolve(true),
      resetDamageTracking: () => {},
    }),
  }
})

const PreviewStub = defineComponent({
  template: '<div class="preview-panel"><slot /><slot name="journal" /></div>',
})

const room = {
  id: 'arena-1',
  name: 'Arena',
  tier: 1,
  category: 'ARENA',
  ability: null,
  t2_upgrade_cost: 500,
  t3_upgrade_cost: 1000,
} as never

const baseProps = {
  room,
  vaultId: 'vault-1',
  assignedDwellers: [{ id: 'dweller-1' }] as never,
  dwellerCapacity: 6,
  roomImageUrl: null,
}

const mountDetail = (props: Record<string, unknown> = {}) =>
  mount(withBottomBar(ArenaRoomDetail), {
    props: { ...baseProps, ...props },
    global: {
      stubs: {
        ArenaPreview: PreviewStub,
        ArenaSupportPanel: true,
        ArenaJournal: true,
      },
    },
  })

describe('ArenaRoomDetail', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    loadingState.loading = false
    loadingState.failed = false
    loadingState.retry.mockClear()
  })

  it('shows loading feedback without offering match setup', () => {
    loadingState.loading = true
    const wrapper = mountDetail()
    expect(wrapper.get('[role="status"]').text()).toContain('Loading Arena')
    expect(wrapper.find('.preview-panel').exists()).toBe(false)
  })

  it('offers recovery when the initial match request fails', async () => {
    loadingState.failed = true
    const wrapper = mountDetail()
    expect(wrapper.text()).toContain('Arena unavailable')
    expect(wrapper.find('.preview-panel').exists()).toBe(false)
    const retry = wrapper.findAll('button').find((button) => button.text() === 'Retry')!
    await retry.trigger('click')
    expect(loadingState.retry).toHaveBeenCalledOnce()
  })

  const setMatch = async (match: Record<string, unknown>) => {
    useArenaStore().rooms.set('arena-1', {
      fight_started: false,
      match_done: false,
      team_a: [],
      team_b: [],
      events: [],
      ...match,
    } as never)
    await flushPromises()
  }

  it('locks the room and swaps the main action as the match goes on', async () => {
    const wrapper = mountDetail()
    const panel = wrapper.getComponent(ArenaRoomDetail)
    const locked = () => (panel.vm as unknown as RoomPanel).locked
    const main = () => wrapper.findAll('button').map((button) => button.text())

    // Unknown state: nothing about the room may change yet.
    expect(locked()).toBe(true)
    expect(main()).toEqual([])

    await setMatch({})
    expect(locked()).toBe(false)
    expect(main()).toEqual(['Start fight'])
    expect(wrapper.get('button').attributes('disabled')).toBeDefined()

    await setMatch({ fight_started: true })
    expect(locked()).toBe(true)
    expect(main()).toEqual(['Stop fight'])
    // The window reloads its people once the fight has taken them.
    expect(panel.emitted('changed')).toHaveLength(1)

    await setMatch({ fight_started: true, match_done: true })
    expect(locked()).toBe(false)
    expect(main()).toEqual(['Fight again'])
  })
})
