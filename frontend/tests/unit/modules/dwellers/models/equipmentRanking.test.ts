import { describe, expect, it } from 'vite-plus/test'
import { rankOutfitsForAbility } from '@/modules/dwellers/models/equipmentRanking'
import type { Outfit } from '@/modules/combat/models/equipment'

const outfit = (id: string, name: string, bonuses: Partial<Outfit> = {}): Outfit => ({
  id,
  name,
  rarity: 'common',
  outfit_type: 'common_outfit',
  ...bonuses,
})

const sample = (): Outfit[] => [
  outfit('lucky', 'Lucky Formal Wear', { luck: 3 }),
  outfit('greaser', 'Greaser Jacket', { agility: 2, strength: 2 }),
  outfit('power', 'Power Armor', { strength: 3, endurance: 1 }),
  outfit('workman', 'Workman Overalls', { strength: 1 }),
  outfit('vault', 'Vault Suit', { strength: 2, agility: 1 }),
]

describe('rankOutfitsForAbility', () => {
  it('puts the room stat first, then total SPECIAL, then name', () => {
    expect(rankOutfitsForAbility(sample(), 'strength').map((item) => item.id)).toEqual([
      'power',
      'greaser',
      'vault',
      'workman',
      'lucky',
    ])
  })

  it('treats the ability case-insensitively', () => {
    expect(rankOutfitsForAbility(sample(), 'STRENGTH').map((item) => item.id)).toEqual(
      rankOutfitsForAbility(sample(), 'strength').map((item) => item.id)
    )
    expect(rankOutfitsForAbility(sample(), 'Strength').map((item) => item.id)).toEqual([
      'power',
      'greaser',
      'vault',
      'workman',
      'lucky',
    ])
  })

  it('falls back to total SPECIAL then name when no ability is given', () => {
    expect(rankOutfitsForAbility(sample(), null).map((item) => item.id)).toEqual([
      'greaser',
      'power',
      'lucky',
      'vault',
      'workman',
    ])
    expect(rankOutfitsForAbility(sample(), '').map((item) => item.id)).toEqual(
      rankOutfitsForAbility(sample(), undefined).map((item) => item.id)
    )
  })

  it('skips the primary key for a value that is not a SPECIAL stat', () => {
    expect(rankOutfitsForAbility(sample(), 'charisma').map((item) => item.id)).toEqual(
      rankOutfitsForAbility(sample(), null).map((item) => item.id)
    )
    expect(rankOutfitsForAbility(sample(), 'dps').map((item) => item.id)).toEqual(
      rankOutfitsForAbility(sample(), null).map((item) => item.id)
    )
  })

  it('orders equal scores by name, deterministically', () => {
    const tied = [
      outfit('b', 'Beta Suit', { strength: 1 }),
      outfit('a', 'Alpha Suit', { strength: 1 }),
      outfit('c', 'Charlie Suit', { strength: 1 }),
    ]
    expect(rankOutfitsForAbility(tied, 'strength').map((item) => item.name)).toEqual([
      'Alpha Suit',
      'Beta Suit',
      'Charlie Suit',
    ])
    expect(rankOutfitsForAbility(tied, 'strength').map((item) => item.name)).toEqual(
      rankOutfitsForAbility(tied, 'strength').map((item) => item.name)
    )
  })

  it('counts missing and undefined stat fields as zero', () => {
    const sparse = [
      outfit('none', 'No Bonus Suit'),
      outfit('undefined', 'Undefined Suit', { strength: undefined, luck: undefined }),
      outfit('one', 'One Point Suit', { strength: 1 }),
    ]
    expect(rankOutfitsForAbility(sparse, 'strength').map((item) => item.id)).toEqual([
      'one',
      'none',
      'undefined',
    ])
  })

  it('does not mutate the input array', () => {
    const input = sample()
    const originalOrder = input.map((item) => item.id)

    const ranked = rankOutfitsForAbility(input, 'strength')

    expect(input.map((item) => item.id)).toEqual(originalOrder)
    expect(ranked).not.toBe(input)
    expect(ranked.map((item) => item.id)).not.toEqual(originalOrder)
  })
})
