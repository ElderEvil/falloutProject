import { expect, it, vi } from 'vite-plus/test'
import { flushPromises, mount } from '@vue/test-utils'
import { useToast } from '@/core/composables/useToast'
import { fetchCurrentRoom, playRoom } from '@/modules/progression/api/quest'
import QuestDungeonModal from '@/modules/progression/components/QuestDungeonModal.vue'

const soundMock = vi.hoisted(() => ({
  playAmbience: vi.fn(),
  stopAmbience: vi.fn(),
}))
vi.mock('@/core/composables/useSound', () => ({ useSound: () => soundMock }))
vi.mock('@/modules/progression/api/quest', () => ({
  fetchCurrentRoom: vi.fn().mockResolvedValue(null),
  playRoom: vi.fn(),
}))

it('plays the quest dungeon bed while open and stops it on unmount', async () => {
  const wrapper = mount(QuestDungeonModal, {
    props: { quest: { id: 'quest-1', title: 'Test Quest' } as never, vaultId: 'vault-1' },
    global: {
      stubs: {
        TerminalModal: { template: '<div><slot /><slot name="footer" /></div>' },
      },
    },
  })
  await flushPromises()
  expect(soundMock.playAmbience).toHaveBeenCalledWith('quest_dungeon')
  wrapper.unmount()
  expect(soundMock.stopAmbience).toHaveBeenCalled()
})

it('clears the arrival notice on entry and keeps the next action in the footer', async () => {
  const room = {
    run_id: 'run-1',
    room_index: 0,
    room_total: 1,
    turn: 0,
    supplies: { radaways: 1 },
    members: [
      { id: 'a', name: 'Ada', health: 9, max_health: 9, radiation: 0, accepts_radaway: true },
      { id: 'b', name: 'Bo', health: 9, max_health: 9, radiation: 3, accepts_radaway: true },
    ],
  }
  vi.mocked(fetchCurrentRoom).mockResolvedValueOnce({ ...room, status: 'waiting' } as never)
  vi.mocked(playRoom).mockResolvedValueOnce({
    ...room,
    status: 'playing',
    node: { kind: 'finale', prompt: 'Head home.', options: [] },
  } as never)
  const { info, toasts } = useToast()
  info('Enter Test Quest to guide the party.', 0, { label: 'View quest', run: vi.fn() })
  info('Storage is full', 0)
  const wrapper = mount(QuestDungeonModal, {
    props: { quest: { id: 'quest-1', title: 'Test Quest' } as never, vaultId: 'vault-1' },
    global: {
      stubs: {
        TerminalModal: { template: '<div><slot /><footer><slot name="footer" /></footer></div>' },
      },
    },
  })
  await flushPromises()
  await wrapper.get('button').trigger('click')
  await flushPromises()

  expect(toasts.value.map((toast) => toast.message)).toEqual(['Storage is full'])
  expect(wrapper.get('footer').text()).toContain('Complete and return')
  // Only the irradiated dweller is offered RadAway.
  expect(wrapper.text().match(/RadAway/g)).toHaveLength(1)
  wrapper.unmount()
})
