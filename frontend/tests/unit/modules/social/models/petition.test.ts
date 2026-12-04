import { describe, expect, it } from 'vite-plus/test'
import { neglectLabel, neglectSouring } from '@/modules/social/models/petition'

describe('neglectLabel', () => {
  it.each([
    [0, 3, true, null],
    [1, 3, true, 'Ignored 1 tick'],
    [3, 3, true, 'Ignored 3 ticks'],
    [4, 3, true, 'Souring — affinity is falling'],
    [1, 0, true, 'Souring — affinity is falling'],
    [4, 3, false, 'Ignored 4 ticks'],
  ] as const)(
    '%i ticks against a %i tick grace with decay %s reads %s',
    (ticks, grace, decays, expected) => {
      expect(neglectLabel(ticks, grace, decays)).toBe(expected)
      expect(neglectSouring(ticks, grace, decays)).toBe(
        expected === 'Souring — affinity is falling'
      )
    }
  )
})
