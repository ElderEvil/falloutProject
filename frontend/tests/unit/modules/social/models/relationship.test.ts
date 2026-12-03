import { describe, expect, it } from 'vite-plus/test'
import {
  compareTensions,
  hasTension,
  TENSION_TIER_LABEL,
  TENSION_TIER_RANK,
  type Relationship,
  type TensionTier,
} from '@/modules/social/models/relationship'

const relationship = (
  id: string,
  affinity: number,
  tension_tier?: TensionTier | null
): Relationship => ({
  id,
  dweller_1_id: `${id}-a`,
  dweller_2_id: `${id}-b`,
  relationship_type: affinity < 0 ? 'rival' : 'acquaintance',
  affinity,
  tension_tier,
})

describe('hasTension', () => {
  it.each([
    ['a tier means the pair is in tension', relationship('a', -30, 'rivalry'), true],
    ['zero affinity is not a tension', relationship('b', 0, null), false],
    ['a payload without the field is not a tension', relationship('c', -10), false],
  ] as const)('%s', (_name, row, expected) => {
    expect(hasTension(row)).toBe(expected)
  })

  it('labels and ranks every tier', () => {
    expect(TENSION_TIER_LABEL).toEqual({ friction: 'Friction', rivalry: 'Rivalry', feud: 'Feud' })
    expect(TENSION_TIER_RANK.feud).toBeGreaterThan(TENSION_TIER_RANK.rivalry)
    expect(TENSION_TIER_RANK.rivalry).toBeGreaterThan(TENSION_TIER_RANK.friction)
  })
})

describe('compareTensions', () => {
  it('sorts worst tier first, then the lowest affinity', () => {
    const rows = [
      relationship('friction-mild', -1, 'friction'),
      relationship('feud', -80, 'feud'),
      relationship('rivalry', -40, 'rivalry'),
      relationship('friction-deep', -20, 'friction'),
    ]

    expect([...rows].sort(compareTensions).map((row) => row.id)).toEqual([
      'feud',
      'rivalry',
      'friction-deep',
      'friction-mild',
    ])
  })

  it('ranks an untracked pair below every tension', () => {
    const rows = [relationship('plain', 20), relationship('friction', -5, 'friction')]

    expect([...rows].sort(compareTensions).map((row) => row.id)).toEqual(['friction', 'plain'])
  })
})
