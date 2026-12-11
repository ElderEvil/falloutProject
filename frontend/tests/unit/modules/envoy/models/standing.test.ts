import { describe, expect, it } from 'vite-plus/test'
import { standingUpkeepPct, upkeepAtStanding } from '@/modules/envoy/models/standing'

describe('standing upkeep', () => {
  it('walks the same ladder bands the backend prices with', () => {
    expect(standingUpkeepPct(100)).toBe(-40)
    expect(standingUpkeepPct(80)).toBe(-40)
    expect(standingUpkeepPct(60)).toBe(-25)
    expect(standingUpkeepPct(25)).toBe(-10)
    expect(standingUpkeepPct(24)).toBe(0)
    expect(standingUpkeepPct(-24)).toBe(0)
    expect(standingUpkeepPct(-25)).toBe(15)
    expect(standingUpkeepPct(-59)).toBe(15)
    expect(standingUpkeepPct(-60)).toBe(30)
    expect(standingUpkeepPct(-81)).toBe(50)
  })

  it('quotes the accord a beloved pair pays and the one a vilified pair pays', () => {
    expect(upkeepAtStanding(300, 90)).toBe(180)
    expect(upkeepAtStanding(300, 0)).toBe(300)
    expect(upkeepAtStanding(300, -90)).toBe(450)
  })

  it('rounds half to even, as the server does, so a quote never drifts a cap', () => {
    // 1500 * 0.75 = 1125 exactly; 450 * 0.75 = 337.5, which Python rounds down to 338 (even).
    expect(upkeepAtStanding(1500, 70)).toBe(1125)
    expect(upkeepAtStanding(450, 70)).toBe(338)
    expect(upkeepAtStanding(2, 70)).toBe(2) // 1.5 → 2 (even)
    expect(upkeepAtStanding(6, 70)).toBe(4) // 4.5 → 4 (even)
  })
})
