import { beforeEach, expect, it, vi } from 'vite-plus/test'
import { flushPromises, mount } from '@vue/test-utils'
import { useToast } from '@/core/composables/useToast'
import { fetchCurrentRoom, playRoom } from '@/modules/progression/api/quest'
import QuestDungeonModal from '@/modules/progression/components/QuestDungeonModal.vue'

const soundMock = vi.hoisted(() => ({
  playAmbience: vi.fn(),
  stopAmbience: vi.fn(),
  playSound: vi.fn(),
  stopSound: vi.fn(),
}))
vi.mock('@/core/composables/useSound', () => ({ useSound: () => soundMock }))
vi.mock('@/modules/progression/api/quest', () => ({
  fetchCurrentRoom: vi.fn().mockResolvedValue(null),
  playRoom: vi.fn(),
}))
beforeEach(() => {
  vi.clearAllMocks()
})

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

it('plays the matching quest location ambience bed', async () => {
  const wrapper = mount(QuestDungeonModal, {
    props: {
      quest: { id: 'quest-1', title: 'Wonders of Nature' } as never,
      vaultId: 'vault-1',
    },
    global: {
      stubs: {
        TerminalModal: { template: '<div><slot /><slot name="footer" /></div>' },
      },
    },
  })
  await flushPromises()
  expect(soundMock.playAmbience).toHaveBeenCalledWith('quest_cave')
  wrapper.unmount()
})

it('does not play the room cue when opening a run already in progress', async () => {
  vi.mocked(fetchCurrentRoom).mockResolvedValueOnce({
    run_id: 'run-1',
    room_index: 1,
    room_total: 2,
    turn: 0,
    supplies: {},
    members: [],
    status: 'playing',
    room_name: 'Research wing',
    node: { kind: 'finale', prompt: 'Finish.', options: [] },
  } as never)
  const wrapper = mount(QuestDungeonModal, {
    props: { quest: { id: 'quest-1', title: 'Wonders of Science' } as never, vaultId: 'vault-1' },
    global: {
      stubs: {
        TerminalModal: { template: '<div><slot /><slot name="footer" /></div>' },
      },
    },
  })
  await flushPromises()
  expect(soundMock.playSound).not.toHaveBeenCalledWith('questRoomSelect', 'ui')
  wrapper.unmount()
})

it('plays room, dialogue-choice and objective cues while guiding the party', async () => {
  const room = {
    run_id: 'run-1',
    room_index: 0,
    room_total: 2,
    turn: 0,
    supplies: {},
    members: [],
  }
  vi.mocked(fetchCurrentRoom).mockResolvedValueOnce({ ...room, status: 'waiting' } as never)
  vi.mocked(playRoom)
    .mockResolvedValueOnce({
      ...room,
      status: 'playing',
      room_name: 'Lab',
      node: {
        kind: 'choice',
        prompt: 'Pick a door.',
        options: [{ id: 'left', label: 'Left door' }],
      },
    } as never)
    .mockResolvedValueOnce({
      ...room,
      room_index: 1,
      status: 'playing',
      room_name: 'Exit',
      node: { kind: 'finale', prompt: 'Done.', options: [] },
    } as never)
    .mockResolvedValueOnce({
      ...room,
      room_index: 1,
      status: 'cleared',
      room_name: 'Exit',
      node: { kind: 'finale', prompt: 'Done.', options: [] },
    } as never)
  const wrapper = mount(QuestDungeonModal, {
    props: {
      quest: { id: 'quest-1', title: 'Wonders of Technology' } as never,
      vaultId: 'vault-1',
    },
    global: {
      stubs: {
        TerminalModal: { template: '<div><slot /><slot name="footer" /></div>' },
      },
    },
  })
  await flushPromises()
  expect(soundMock.playAmbience).toHaveBeenCalledWith('quest_industrial')
  await wrapper
    .findAll('button')
    .find((button) => button.text().includes('Enter first room'))!
    .trigger('click')
  await flushPromises()
  expect(soundMock.playSound).toHaveBeenCalledWith('questRoomSelect', 'ui')

  soundMock.playSound.mockClear()
  await wrapper
    .findAll('button')
    .find((button) => button.text().includes('Left door'))!
    .trigger('click')
  await flushPromises()
  expect(soundMock.playSound).toHaveBeenCalledWith('questDialogueChoice', 'ui')

  soundMock.playSound.mockClear()
  await wrapper
    .findAll('button')
    .find((button) => button.text().includes('Complete and return'))!
    .trigger('click')
  await flushPromises()
  expect(soundMock.playSound).toHaveBeenCalledWith('questObjectiveUpdate', 'ui')
  wrapper.unmount()
  expect(soundMock.stopSound).toHaveBeenCalledWith('questObjectiveUpdate')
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
  const enter = wrapper
    .findAll('button')
    .find((button) => button.text().includes('Enter first room'))
  expect(enter).toBeDefined()
  await enter!.trigger('click')
  await flushPromises()

  expect(toasts.value.map((toast) => toast.message)).toEqual(['Storage is full'])
  expect(wrapper.get('footer').text()).toContain('Complete and return')
  // Only the irradiated dweller is offered RadAway.
  expect(wrapper.text().match(/RadAway/g)).toHaveLength(1)
  wrapper.unmount()
})

it('shows the APK room scene while waiting, with Enter first room in the footer', async () => {
  const room = {
    run_id: 'run-1',
    room_index: 0,
    room_total: 2,
    turn: 0,
    supplies: {},
    members: [],
    status: 'waiting',
  }
  vi.mocked(fetchCurrentRoom).mockResolvedValueOnce(room as never)
  const wrapper = mount(QuestDungeonModal, {
    props: { quest: { id: 'quest-1', title: 'Wonders of Nature' } as never, vaultId: 'vault-1' },
    global: {
      stubs: {
        TerminalModal: { template: '<div><slot /><footer><slot name="footer" /></footer></div>' },
      },
    },
  })
  await flushPromises()

  expect(wrapper.get('figure img').attributes('src')).toBe('/assets/quest-rooms/cave-l1-r3.webp')
  expect(wrapper.find('.quest-dialogue').exists()).toBe(false)
  expect(wrapper.get('footer').text()).toContain('Enter first room')
  wrapper.unmount()
})

it('voices dialogue in its mapped room and lets the player pick what to ask', async () => {
  const base = {
    run_id: 'run-1',
    room_index: 0,
    room_total: 3,
    turn: 0,
    supplies: {},
    members: [],
    status: 'playing',
  }
  vi.mocked(fetchCurrentRoom).mockResolvedValueOnce({
    ...base,
    room_name: 'Ravine',
    room_flavor: 'A cracked ledge crosses the ravine.',
    node: { kind: 'trap', prompt: 'Cross the ravine.', options: [] },
  } as never)
  const ravine = mount(QuestDungeonModal, {
    props: { quest: { id: 'quest-1', title: 'Wonders of Nature' } as never, vaultId: 'vault-1' },
    global: {
      stubs: {
        TerminalModal: { template: '<div><slot /><slot name="footer" /></div>' },
      },
    },
  })
  await flushPromises()
  expect(ravine.find('.quest-dialogue').exists()).toBe(false)
  expect(ravine.text()).toContain('A cracked ledge crosses the ravine.')
  expect(soundMock.playSound).not.toHaveBeenCalledWith('questDialogue', 'ui')
  ravine.unmount()

  vi.mocked(fetchCurrentRoom).mockResolvedValueOnce({
    ...base,
    room_index: 2,
    room_name: 'Field camp',
    node: { kind: 'finale', prompt: 'Reach the scientist.', options: [] },
  } as never)
  const camp = mount(QuestDungeonModal, {
    props: { quest: { id: 'quest-1', title: 'Wonders of Nature' } as never, vaultId: 'vault-1' },
    global: {
      stubs: {
        TerminalModal: { template: '<div><slot /><slot name="footer" /></div>' },
      },
    },
  })
  await flushPromises()
  expect(camp.get('.quest-dialogue').text()).toContain('Thank you for saving me!')
  expect(soundMock.playSound).toHaveBeenCalledWith('questDialogue', 'ui')
  camp.unmount()

  vi.mocked(fetchCurrentRoom).mockResolvedValueOnce({
    ...base,
    room_name: 'Vault 505 playtest lab',
    node: {
      kind: 'choice',
      prompt: 'Meet the developers.',
      options: [{ id: 'look', label: 'Look around' }],
    },
  } as never)
  const debuggers = mount(QuestDungeonModal, {
    props: {
      quest: { id: 'quest-1', title: 'The De-Buggers' } as never,
      vaultId: 'vault-1',
    },
    global: {
      stubs: {
        TerminalModal: { template: '<div><slot /><slot name="footer" /></div>' },
      },
    },
  })
  await flushPromises()
  const dialogue = debuggers.get('.quest-dialogue')
  const questions = dialogue.findAll('button')
  expect(questions.map((question) => question.text())).toEqual([
    "What's your game about?",
    'Why are you guys wasting your time on a silly game?',
    'Can I try your game?',
  ])
  expect(dialogue.text()).not.toContain('your Pip-Boy is too old')
  await questions[2]!.trigger('click')
  expect(soundMock.playSound).toHaveBeenLastCalledWith('questDialogueChoice', 'ui')
  expect(dialogue.text()).toContain('your Pip-Boy is too old')
  expect(dialogue.text()).not.toContain("It's a Vault simulator.")
  expect(dialogue.findAll('button')).toHaveLength(2)
  expect(playRoom).not.toHaveBeenCalled()
  const optionButton = debuggers
    .findAll('button')
    .find((button) => button.text().includes('Look around'))
  expect(optionButton).toBeDefined()
  const dialogueElement = debuggers.get('.quest-dialogue').element
  expect(
    optionButton!.element.compareDocumentPosition(dialogueElement) &
      Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy()
  debuggers.unmount()
})

it('shows the current room scene for non-combat rooms and passes it into combat', async () => {
  const base = {
    run_id: 'run-1',
    room_index: 0,
    room_total: 2,
    turn: 0,
    supplies: {},
    members: [],
    status: 'playing',
    room_name: 'Laboratory',
    node: { kind: 'choice', prompt: 'Check the terminal.', options: [] },
  }
  vi.mocked(fetchCurrentRoom).mockResolvedValueOnce(base as never)
  const exploration = mount(QuestDungeonModal, {
    props: { quest: { id: 'quest-1', title: 'Wonders of Science' } as never, vaultId: 'vault-1' },
    global: {
      stubs: {
        TerminalModal: { template: '<div><slot /><slot name="footer" /></div>' },
      },
    },
  })
  await flushPromises()
  expect(exploration.get('figure img').attributes('src')).toBe(
    '/assets/quest-rooms/vault-l1-r2.webp'
  )
  expect(exploration.find('.quest-dialogue').exists()).toBe(false)
  expect(exploration.get('figure figcaption').text()).not.toContain('Check the terminal.')
  exploration.unmount()

  const combatStub = {
    props: ['room', 'sceneImage', 'running', 'loading'],
    template: '<div class="combat-scene" :data-src="sceneImage?.src" />',
  }
  vi.mocked(fetchCurrentRoom).mockResolvedValueOnce({
    ...base,
    node: { kind: 'combat', prompt: 'Defeat the guard.', options: [] },
    combat_state: { round: 0, next_attack_team: 'A', fighters: [], events: [] },
  } as never)
  const combat = mount(QuestDungeonModal, {
    props: { quest: { id: 'quest-1', title: 'Wonders of Science' } as never, vaultId: 'vault-1' },
    global: {
      stubs: {
        TerminalModal: { template: '<div><slot /><slot name="footer" /></div>' },
        SiteCombatScene: combatStub,
      },
    },
  })
  await flushPromises()
  expect(combat.get('.combat-scene').attributes('data-src')).toBe(
    '/assets/quest-rooms/vault-l1-r2.webp'
  )
  expect(combat.find('.quest-dialogue').exists()).toBe(false)
  combat.unmount()
})
