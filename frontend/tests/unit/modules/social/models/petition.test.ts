import { describe, expect, it } from 'vite-plus/test'
import { officeHint, orderStatus, type PetitionBoard } from '@/modules/social/models/petition'

const NOW = Date.parse('2026-12-26T12:00:00Z')
const desk = { active_key: null, next_order_at: null, paused: false, options: [] }
const petition = (neglected_ticks: number) =>
  ({ neglected_ticks }) as PetitionBoard['cases'][number]
const board = (extra: Partial<PetitionBoard> = {}): PetitionBoard => ({
  capacity: 1,
  grace_ticks: 3,
  souring_decays_affinity: true,
  overseer: { dweller_id: 'd1', name: 'Nora', authority: 9 },
  cases: [],
  orders: { ...desk, next_order_at: '2026-12-26T18:00:00Z' },
  ...extra,
})
const ready = { ...desk }

describe('officeHint', () => {
  it.each([
    ['nothing waits while an order runs', {}, null],
    [
      'a worsening complaint comes first',
      { overseer: null, cases: [petition(4)] },
      'Complaint getting worse',
    ],
    [
      'an ignored one is only waiting when nothing decays',
      { souring_decays_affinity: false, cases: [petition(4)] },
      'Review a complaint',
    ],
    [
      'an empty job comes before a fresh complaint',
      { overseer: null, cases: [petition(3)] },
      'Choose an Overseer',
    ],
    [
      'a free order comes before a fresh complaint',
      { orders: ready, cases: [petition(0)] },
      'Choose today’s order',
    ],
    ['a paused vault cannot give an order', { orders: { ...ready, paused: true } }, null],
    [
      'residents elect their own Overseer',
      { overseer: null, orders: ready, election: { voters: 0 } },
      null,
    ],
    [
      'Vault 66 only has complaints',
      { overseer: null, orders: null, assembly: { voters: 5 }, cases: [petition(0)] },
      'Review a complaint',
    ],
  ] as Array<[string, Partial<PetitionBoard>, string | null]>)('%s', (_name, extra, expected) => {
    expect(officeHint(board(extra), NOW)?.text ?? null).toBe(expected)
  })
})

describe('orderStatus', () => {
  it('counts down to the next order and opens on time', () => {
    const running = { ...desk, next_order_at: '2026-12-26T18:00:00Z' }
    expect(orderStatus(running, NOW)).toMatchObject({ open: false, text: 'Next order in 6h 0m.' })
    expect(orderStatus(running, NOW + 6 * 3_600_000).open).toBe(true)
  })
})
