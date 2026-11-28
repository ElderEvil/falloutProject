import { describe, expect, it, vi } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import { defineComponent } from 'vue'
import CombatZoneMatch from '@/modules/combat-zone/components/CombatZoneMatch.vue'
import { COMBAT_ZONE_SCENE } from '@/modules/combat-zone/models/combatZone'
import type { CombatZoneMatchRead } from '@/modules/combat-zone/models/combatZone'

// The ring is stubbed: this test owns the backdrop wiring, ArenaRing owns the ring.
vi.mock('@/modules/rooms/components/ArenaRing.vue', () => ({
  default: defineComponent({
    name: 'ArenaRing',
    props: {
      sceneImageUrl: { type: String, default: null },
      wideSceneImageUrl: { type: String, default: null },
      heading: { type: String, default: null },
      state: { type: Object, default: null },
      skillEnabled: { type: Boolean, default: false },
      damageNumbers: { type: Array, default: () => [] },
      activeAction: { type: Object, default: null },
      combatPhase: { type: String, default: null },
      attackingFighterId: { type: String, default: null },
    },
    template: '<div data-test="ring" />',
  }),
}))

const fighter = {
  id: 'dweller-1',
  name: 'Test Dweller',
  level: 5,
  health: 100,
  max_health: 100,
  power: 42,
}

function matchWith(status: 'in_progress' | 'finished'): CombatZoneMatchRead {
  return {
    id: 'match-1',
    status,
    round_seq: 4,
    next_attack_party: 'A',
    pot_caps: 200,
    finish_reason: status === 'finished' ? 'victory' : null,
    party_a: {
      fighter,
      party_id: 'party-1',
      vault_id: 'vault-a',
      vault_number: 101,
      dweller_id: 'dweller-1',
      stance: 'defensive',
      is_winner: status === 'finished',
      credited_caps: status === 'finished' ? 200 : null,
    },
    party_b: {
      fighter: { ...fighter, id: 'dweller-2', health: status === 'finished' ? 0 : 100 },
      party_id: 'party-2',
      vault_id: 'vault-b',
      vault_number: 202,
      dweller_id: 'dweller-2',
      stance: 'defensive',
      is_winner: false,
      credited_caps: null,
    },
    events: [],
    cursor: { sequence: 4, round_seq: 4, status },
  } as unknown as CombatZoneMatchRead
}

function mountMatch(status: 'in_progress' | 'finished') {
  return mount(CombatZoneMatch, {
    props: { match: matchWith(status), viewerVaultId: 'vault-a' },
  })
}

describe('CombatZoneMatch', () => {
  it('gives the ring the Interchange 77 backdrop', () => {
    const wrapper = mountMatch('in_progress')
    const ring = wrapper.findComponent({ name: 'ArenaRing' })

    expect(ring.props('sceneImageUrl')).toBe(COMBAT_ZONE_SCENE)
    expect(ring.props('wideSceneImageUrl')).toBe(COMBAT_ZONE_SCENE)
  })

  it('keeps the backdrop on the finished bout instead of falling back', () => {
    const wrapper = mountMatch('finished')
    const ring = wrapper.findComponent({ name: 'ArenaRing' })

    // A finished fight still shows its ring: no placeholder, no dropped image.
    expect(ring.exists()).toBe(true)
    expect(ring.props('sceneImageUrl')).toBe(COMBAT_ZONE_SCENE)
    expect(wrapper.text()).toContain('Victory')
  })
})
