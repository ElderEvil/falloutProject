import { describe, expect, it } from 'vite-plus/test'
import { compareSemver } from '@/core/utils/semver'

describe('compareSemver', () => {
  it('orders by major, then minor, then patch', () => {
    expect(compareSemver('2.0.0', '1.9.9')).toBeGreaterThan(0)
    expect(compareSemver('1.2.0', '1.1.9')).toBeGreaterThan(0)
    expect(compareSemver('1.1.2', '1.1.1')).toBeGreaterThan(0)
  })

  it('reports zero for equal versions', () => {
    expect(compareSemver('3.77.5', '3.77.5')).toBe(0)
  })

  it('reports a negative result when the first version is older', () => {
    expect(compareSemver('3.7.5', '3.77.0')).toBeLessThan(0)
  })

  it('treats a missing patch segment as zero', () => {
    expect(compareSemver('1.2', '1.2.0')).toBe(0)
    expect(compareSemver('1.2', '1.2.1')).toBeLessThan(0)
  })
})
