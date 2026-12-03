import { describe, expect, it } from 'vite-plus/test'
import { HAPPINESS_NEUTRAL, happinessOutputEfficiency } from '@/modules/rooms/utils/happinessOutput'

describe('happinessOutputEfficiency', () => {
  it('is neutral at the happiness a dweller starts at', () => {
    expect(happinessOutputEfficiency(HAPPINESS_NEUTRAL, 0.005)).toBe(1)
  })

  it('scales either side of neutral by the configured slope', () => {
    expect(happinessOutputEfficiency(25, 0.005)).toBeCloseTo(0.875)
    expect(happinessOutputEfficiency(85, 0.005)).toBeCloseTo(1.175)
  })

  it('treats a missing happiness value as neutral', () => {
    expect(happinessOutputEfficiency(undefined, 0.005)).toBe(1)
    expect(happinessOutputEfficiency(null, 0.005)).toBe(1)
  })

  it('clamps to the same floor and ceiling as the backend', () => {
    expect(happinessOutputEfficiency(0, 0.02)).toBe(0.5)
    expect(happinessOutputEfficiency(100, 0.02)).toBe(1.5)
  })

  it('is inert when the mechanic is switched off', () => {
    expect(happinessOutputEfficiency(0, 0)).toBe(1)
    expect(happinessOutputEfficiency(100, 0)).toBe(1)
  })
})
