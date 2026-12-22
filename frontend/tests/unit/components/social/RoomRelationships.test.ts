import { beforeEach, expect, it, vi } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import RoomRelationships from '@/modules/social/components/RoomRelationships.vue'
import { AMBIENT_LINES } from '@/modules/social/models/ambient'
import type { Relationship } from '@/modules/social/models/relationship'
import { useRelationshipStore } from '@/modules/social/stores/relationship'

const pair = (
  id: string,
  a: string,
  b: string,
  overrides: Partial<Relationship> = {}
): Relationship => ({
  id,
  dweller_1_id: a,
  dweller_2_id: b,
  relationship_type: 'friend',
  affinity: 40,
  shares_room: true,
  ambient_kind: null,
  ...overrides,
})

const room = [
  { id: 'd1', first_name: 'Amy' },
  { id: 'd2', first_name: 'Bob' },
  { id: 'd3', first_name: 'Cara' },
]

function mountWith(relationships: Relationship[]) {
  const store = useRelationshipStore()
  vi.spyOn(store, 'ensureVaultRelationships').mockResolvedValue(undefined as never)
  store.relationships = relationships
  return mount(RoomRelationships, { props: { vaultId: 'vault-1', dwellers: room } })
}

beforeEach(() => setActivePinia(createPinia()))

it('names each pair in the room, what they are doing, and what it costs or gives the room', () => {
  const wrapper = mountWith([
    pair('bond', 'd1', 'd2', { ambient_kind: 'bonding' }),
    pair('married', 'd1', 'd3', { relationship_type: 'MARRIED' }),
    pair('rivals', 'd2', 'd3', { relationship_type: 'rival', affinity: -10 }),
    // A pair with a dweller outside this room is not this room's business.
    pair('elsewhere', 'd1', 'd9', { relationship_type: 'rival' }),
  ])

  const rows = wrapper.findAll('li').map((row) => row.text())
  expect(rows).toHaveLength(3)
  // What costs the room comes first, then what helps it, then plain company.
  expect(rows[0]).toContain('Bob & Cara')
  expect(rows[0]).toContain('the room works slower')
  expect(rows[1]).toContain('Amy & Cara')
  expect(rows[1]).toContain('both are happier')
  expect(rows[2]).toContain('Amy & Bob')
  expect(AMBIENT_LINES.bonding.some((line) => rows[2]!.includes(line))).toBe(true)
})

it('renders nothing when no pair in the room has anything to show', () => {
  const wrapper = mountWith([pair('plain', 'd1', 'd2')])

  expect(wrapper.find('section').exists()).toBe(false)
})
