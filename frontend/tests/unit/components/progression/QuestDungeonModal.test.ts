import { expect, it, vi } from 'vite-plus/test'
import { flushPromises, mount } from '@vue/test-utils'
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
