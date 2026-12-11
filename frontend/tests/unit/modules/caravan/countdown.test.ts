import { describe, expect, it } from 'vite-plus/test'
import { formatCountdown } from '@/modules/caravan/utils/countdown'

describe('formatCountdown', () => {
  it('drops the minute component of a whole hour', () => {
    expect(formatCountdown(3600)).toBe('1h')
    expect(formatCountdown(7200)).toBe('2h')
  })

  it('keeps minutes when there are any, and drops zero hours', () => {
    expect(formatCountdown(3900)).toBe('1h 5m')
    expect(formatCountdown(90)).toBe('1m')
    expect(formatCountdown(59)).toBe('0m')
  })

  it('never renders a negative duration', () => {
    expect(formatCountdown(-30)).toBe('0m')
  })
})
