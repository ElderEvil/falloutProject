import { describe, expect, it } from 'vite-plus/test'
import {
  AMBIENT_KINDS,
  AMBIENT_LINES,
  ambientLine,
  isAmbientKind,
  toneFor,
} from '@/modules/social/models/ambient'
import type { Relationship } from '@/modules/social/models/relationship'

const pair = (ambient_kind?: string | null, a = 'dweller-a', b = 'dweller-b'): Relationship => ({
  id: 'rel-1',
  dweller_1_id: a,
  dweller_2_id: b,
  relationship_type: 'friend',
  affinity: 40,
  shares_room: true,
  ambient_kind,
})

describe('toneFor', () => {
  it.each([
    ['bonding', 'positive'],
    ['romance', 'positive'],
    ['quiet_company', 'positive'],
    ['awkward', 'warning'],
    ['friction', 'danger'],
    ['rivalry', 'danger'],
    ['feud', 'danger'],
  ] as const)('reads %s as %s', (kind, tone) => {
    expect(toneFor(kind)).toBe(tone)
  })

  it('has copy for every kind', () => {
    for (const kind of AMBIENT_KINDS) {
      expect(AMBIENT_LINES[kind].length).toBeGreaterThan(0)
      for (const line of AMBIENT_LINES[kind]) expect(line).not.toBe('')
    }
  })
})

describe('isAmbientKind', () => {
  it.each([
    ['a known kind', 'bonding', true],
    ['a missing kind', null, false],
    ['an unknown kind', 'picnic', false],
  ] as const)('%s', (_name, value, expected) => {
    expect(isAmbientKind(value)).toBe(expected)
  })
})

describe('ambientLine', () => {
  it('picks one variant from the kind catalog with its tone', () => {
    const line = ambientLine(pair('bonding'))

    expect(line).not.toBeNull()
    expect(AMBIENT_LINES.bonding).toContain(line!.text)
    expect(line!.tone).toBe('positive')
  })

  it('keeps the same variant for a pair across polls', () => {
    const first = ambientLine(pair('romance'))?.text
    const again = ambientLine(pair('romance'))?.text
    const reversed = ambientLine(pair('romance', 'dweller-b', 'dweller-a'))?.text

    expect(first).toBe(again)
    // The row may order its dwellers either way; the pair still reads the same.
    expect(reversed).toBe(first)
  })

  it('spreads variants across pairs so one line does not describe every room', () => {
    const texts = new Set(
      Array.from({ length: 12 }, (_, index) =>
        ambientLine(pair('bonding', `dweller-${index}`, `dweller-${index}-b`))
      ).map((line) => line!.text)
    )

    expect(texts.size).toBeGreaterThan(1)
  })

  it.each([
    ['a pair without a kind', pair(null)],
    ['a pair below the field', pair(undefined)],
    ['a kind the catalog does not know', pair('picnic')],
  ])('returns null for %s', (_name, relationship) => {
    expect(ambientLine(relationship)).toBeNull()
  })
})
