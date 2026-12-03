import { describe, expect, it } from 'vite-plus/test'
import { buildCapsMovement, formatCaps, signedCaps } from '@/modules/vault/models/capsMovement'
import type { VaultVitalsSample } from '@/modules/vault/api/vault'

function sample(overrides: Partial<VaultVitalsSample> = {}): VaultVitalsSample {
  return {
    game_time: 0,
    sampled_at: 0,
    power: 80,
    power_max: 100,
    food: 60,
    food_max: 120,
    water: 70,
    water_max: 140,
    happiness: 80,
    caps: 1000,
    ...overrides,
  }
}

describe('buildCapsMovement', () => {
  it('measures the loaded span in game hours, not wall clock', () => {
    const movement = buildCapsMovement([
      sample({ game_time: 0, sampled_at: 0, caps: 12000 }),
      sample({ game_time: 4 * 3600, sampled_at: 300, caps: 14000 }),
    ])

    expect(movement).toEqual({ delta: 2000, gameHours: 4, perHour: 500, direction: 'up' })
  })

  it('reports a loss as a loss', () => {
    const movement = buildCapsMovement([
      sample({ game_time: 0, caps: 5000 }),
      sample({ game_time: 2 * 3600, caps: 4000 }),
    ])

    expect(movement?.direction).toBe('down')
    expect(movement?.delta).toBe(-1000)
    expect(movement?.perHour).toBe(-500)
  })

  it('calls a flat line flat rather than up', () => {
    const movement = buildCapsMovement([
      sample({ caps: 900 }),
      sample({ game_time: 3600, caps: 900 }),
    ])
    expect(movement?.direction).toBe('flat')
    expect(movement?.perHour).toBe(0)
  })

  it('refuses a rate it cannot compute', () => {
    expect(buildCapsMovement([])).toBeNull()
    expect(buildCapsMovement([sample()])).toBeNull()
    // Same game instant twice: a rate would be a division by zero dressed as data.
    expect(
      buildCapsMovement([sample({ caps: 10 }), sample({ game_time: 0, caps: 20 })])?.perHour
    ).toBeNull()
  })
})

describe('caps formatting', () => {
  it('signs every direction distinctly', () => {
    expect(signedCaps(1500)).toBe('+1,500')
    expect(signedCaps(-1500)).toBe('−1,500')
    expect(signedCaps(0)).toBe('±0')
  })

  it('rounds a fractional rate to whole caps', () => {
    expect(signedCaps(499.6)).toBe('+500')
    expect(signedCaps(-0.4)).toBe('±0')
  })

  it('renders a missing balance as an em dash', () => {
    expect(formatCaps(null)).toBe('—')
    expect(formatCaps(12000)).toBe('12,000')
  })
})
