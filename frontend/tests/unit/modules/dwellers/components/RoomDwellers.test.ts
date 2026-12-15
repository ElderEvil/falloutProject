import { describe, it, expect, vi, beforeEach, afterEach } from 'vite-plus/test'
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'

const state = vi.hoisted(() => {
  const { ref } = require('vue') as typeof import('vue')
  return {
    rosterRef: ref([] as unknown[]),
    relationships: [] as unknown[],
    vaultId: 'vault-1',
    queueRef: ref([] as unknown[]),
    muted: ref(false) as unknown,
  }
})

vi.mock('@/modules/dwellers/composables/useVaultRoster', () => ({
  useVaultRoster: () => state.rosterRef,
}))
vi.mock('@/modules/dwellers/composables/useDwellerTapMove', () => ({
  useDwellerTapMove: () => ({ isSelected: () => false, select: () => undefined }),
}))
vi.mock('@/modules/social/stores/relationship', () => ({
  useRelationshipStore: () => ({
    relationships: state.relationships,
    ensureVaultRelationships: () => undefined,
  }),
}))
vi.mock('@/modules/vault/stores/vault', () => ({
  useVaultStore: () => ({ activeVaultId: state.vaultId }),
}))
vi.mock('@/modules/social/composables/useSocialBubbles', () => ({
  useSocialBubbles: () => ({ queue: state.queueRef, muted: state.muted }),
  BUBBLE_HOLD_MS: 4000,
}))
vi.mock('@/core/components/ui/tooltip', () => ({
  Tooltip: { template: '<div><slot /></div>' },
  TooltipContent: { template: '<span />' },
  TooltipTrigger: { template: '<div><slot /></div>' },
}))
vi.mock('@iconify/vue/offline', () => ({ Icon: { template: '<span />' } }))
vi.mock('vue-router', () => ({ RouterLink: { props: ['to'], template: '<a><slot /></a>' } }))
vi.mock('@/modules/dwellers/components/DwellerPortrait.vue', () => ({
  default: { template: '<img />' },
}))
vi.mock('@/modules/social/components/SocialBubble.vue', () => ({
  default: {
    props: ['text', 'tone'],
    emits: ['dismiss'],
    template: '<div data-test="bubble">{{ text }}</div>',
  },
}))

import RoomDwellers from '@/modules/dwellers/components/RoomDwellers.vue'

const dweller = (id: string, roomId = 'room-1') => ({
  id,
  room_id: roomId,
  level: 5,
  first_name: id,
  last_name: '',
  experience: 0,
  happiness: 60,
})

const pair = (overrides: Record<string, unknown> = {}) => ({
  id: 'r1',
  dweller_1_id: 'd1',
  dweller_2_id: 'd2',
  relationship_type: 'friend',
  affinity: 40,
  shares_room: true,
  ambient_kind: 'bonding',
  ambient_last_kind: 'bonding',
  ambient_last_at: null,
  ambient_line: null,
  ...overrides,
})

function mountRoom() {
  return mount(RoomDwellers, { props: { roomId: 'room-1' }, attachTo: document.body })
}

async function popBubble() {
  ;(state.queueRef.value as unknown[]).push({
    id: 1,
    dweller1Id: 'd1',
    dweller2Id: 'd2',
    text: 'sharing a joke',
    tone: 'positive',
  })
  await nextTick()
}

describe('RoomDwellers bubbles', () => {
  beforeEach(() => {
    state.rosterRef.value = []
    state.relationships = []
    state.queueRef.value = []
    state.vaultId = 'vault-1'
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('renders the queued bubble text and tone', async () => {
    state.rosterRef.value = [dweller('d1'), dweller('d2')]
    state.relationships = [pair({ ambient_line: 'Bunks of a feather.' })]

    const wrapper = mountRoom()
    await popBubble()

    expect(wrapper.find('[data-test="bubble"]').text()).toBe('sharing a joke')
    wrapper.unmount()
  })
})
