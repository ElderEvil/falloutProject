import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import { computed, defineComponent, ref } from 'vue'
import {
  useArenaMatchDraft,
  type ArenaMatchDraft,
} from '@/modules/rooms/composables/useArenaMatchDraft'
import type { ArenaRoomController } from '@/modules/rooms/composables/useArenaRoom'
import type { ArenaRosterEntry, ArenaRoomState } from '@/modules/rooms/api/arena'

vi.mock('@/modules/auth/stores/auth', () => ({
  useAuthStore: () => ({ token: 'test-token' }),
}))

vi.mock('@/modules/dwellers/stores/dweller', () => ({
  useDwellerStore: () => ({ management: { unassignDwellerFromRoom: vi.fn() } }),
}))

vi.mock('@/modules/dwellers/stores/dwellerMedical', () => ({
  useDwellerMedicalStore: () => ({ useStimpack: vi.fn() }),
}))

vi.mock('@/modules/vault/stores/vault', () => ({
  useVaultStore: () => ({ refreshVault: vi.fn() }),
}))

vi.mock('@/modules/rooms/stores/arena', () => ({
  useArenaStore: () => ({ fetchCreatures: vi.fn(), clearEvents: vi.fn(), creatures: [] }),
}))

const entry = (id: string, name: string, roomId: string | null): ArenaRosterEntry => ({
  id,
  name,
  level: 5,
  health: 80,
  max_health: 100,
  room_id: roomId,
})

const seated = ['s1', 's2', 's3', 's4'].map((id, index) =>
  entry(id, `Seated ${index + 1}`, 'room-1')
)
const outsiders = [entry('o1', 'Outsider One', 'room-2'), entry('o2', 'Outsider Two', 'room-2')]

const stateRef = ref<ArenaRoomState | null>(null)

const controller: ArenaRoomController = {
  roomState: computed(() => stateRef.value),
  isLoading: ref(false),
  loadFailed: ref(false),
  skillsEnabled: ref(true),
  pendingSkills: ref(new Set<string>()),
  damageNumbers: ref([]),
  attackingTeam: ref(null),
  attackingFighterId: ref(null),
  skillBurst: ref(null),
  load: vi.fn().mockResolvedValue(undefined),
  retry: vi.fn().mockResolvedValue(undefined),
  refresh: vi.fn().mockResolvedValue(undefined),
  queueSkill: vi.fn().mockResolvedValue(undefined),
  startFight: vi.fn().mockResolvedValue(true),
  stopFight: vi.fn().mockResolvedValue(true),
  resetDamageTracking: vi.fn(),
}

let match: ArenaMatchDraft

const Host = defineComponent({
  setup() {
    match = useArenaMatchDraft('vault-1', 'room-1', controller, 4)
    return () => null
  },
})

const mountDraft = async () => {
  stateRef.value = {
    room_id: 'room-1',
    room_name: 'Arena',
    tier: 3,
    available_modes: ['duel', 'brawl'],
    mode: 'duel',
    next_attack_team: 'A',
    fighter_a_id: 's1',
    fighter_b_id: 's2',
    fighters: [],
    team_a: [],
    team_b: [],
    roster: seated,
    candidates: [...seated, ...outsiders],
    fight_ready: true,
    can_start: true,
    fight_started: false,
    match_done: false,
    countdown_remaining: 0,
    winner_name: null,
    events: [],
  } satisfies ArenaRoomState
  const wrapper = mount(Host)
  await wrapper.vm.$nextTick()
  return wrapper
}

describe('useArenaMatchDraft capacity', () => {
  beforeEach(() => {
    stateRef.value = null
  })

  it('keeps the selected challenger’s rig and equipment in the preview', async () => {
    const wrapper = await mountDraft()
    const gear = { gender: 'female', weapon_family: 'sniper rifle', outfit_name: 'Lab coat' }
    stateRef.value!.candidates = stateRef.value!.candidates!.map((candidate) =>
      candidate.id === 'o1' ? { ...candidate, ...gear } : candidate
    )
    match.selectFighter('a', outsiders[0])
    await wrapper.vm.$nextTick()
    expect(match.slotFighter('a')).toMatchObject(gear)
    wrapper.unmount()
  })

  it('blocks Start and names the dweller when the Arena has no free seat', async () => {
    const wrapper = await mountDraft()
    match.selectFighter('a', outsiders[0])
    match.selectFighter('b', outsiders[1])
    await wrapper.vm.$nextTick()

    expect(match.overCapacity).toBe(true)
    expect(match.canStart).toBe(false)
    expect(match.needsLabel).toBe('Arena full — remove a seated dweller to add Outsider One')
  })

  it('keeps Start enabled when the picks already hold Arena seats', async () => {
    const wrapper = await mountDraft()
    match.selectFighter('a', seated[0])
    match.selectFighter('b', seated[1])
    await wrapper.vm.$nextTick()

    expect(match.overCapacity).toBe(false)
    expect(match.canStart).toBe(true)
  })
})
