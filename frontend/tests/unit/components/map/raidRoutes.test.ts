import { describe, expect, it } from 'vite-plus/test'
import type { Raid } from '@/modules/envoy/models/envoy'
import { buildRaidRoutes } from '@/modules/map/utils/raidRoutes'

const vault = {
  vault_id: 'target',
  number: 42,
  owner_username: 'wanderer',
  is_mine: false,
  coord_x: 120,
  coord_y: 100,
  raidable: true,
}

function raid(overrides: Partial<Raid> = {}): Raid {
  return {
    raid_id: 'raid-1',
    target_vault_id: 'target',
    incoming: false,
    status: 'TRAVELLING',
    created_at: '2026-01-01T00:00:00Z',
    resolves_at: '2026-01-01T00:30:00Z',
    ...overrides,
  } as Raid
}

describe('buildRaidRoutes', () => {
  const home = { coord_x: 100, coord_y: 100 }
  const noon = Date.parse('2026-01-01T00:15:00Z')

  it('returns nothing when disabled, without a home, or without travelling raids', () => {
    const active = raid()
    expect(buildRaidRoutes([active], [vault], home, noon, false)).toEqual([])
    expect(buildRaidRoutes([active], [vault], null, noon)).toEqual([])
    expect(buildRaidRoutes([raid({ status: 'RESOLVED' })], [vault], home, noon)).toEqual([])
    expect(buildRaidRoutes([raid({ target_vault_id: 'missing' })], [vault], home, noon)).toEqual([])
    expect(buildRaidRoutes([raid({ created_at: null as never })], [vault], home, noon)).toEqual([])
  })

  it('draws an outgoing raid from home to the vault, bowed at half progress', () => {
    const [route] = buildRaidRoutes([raid()], [vault], home, noon)
    expect(route?.from).toEqual(home)
    expect(route?.angle).toBe(0)
    expect(route?.length).toBe(20)
    expect(route?.bend).toBe(14)
    expect(route?.x).toBe(10)
    expect(route?.y).toBe(-7)
    expect(route?.heading).toBe(0)
  })

  it('draws an incoming raid from the vault back home', () => {
    const [route] = buildRaidRoutes([raid({ incoming: true })], [vault], home, noon)
    expect(route?.from).toEqual(vault)
    expect(route?.angle).toBe(180)
    expect(route?.length).toBe(20)
    expect(route?.x).toBe(10)
    expect(route?.y).toBe(-7)
  })

  it('clamps progress outside the journey and guards a zero-length window', () => {
    const start = Date.parse('2026-01-01T00:00:00Z')
    const before = buildRaidRoutes([raid()], [vault], home, start - 60_000)[0]
    expect(before?.x).toBe(0)
    expect(before?.y).toBeCloseTo(0)

    const after = buildRaidRoutes([raid()], [vault], home, start + 3_600_000)[0]
    expect(after?.x).toBe(20)
    expect(after?.y).toBeCloseTo(0)

    const instant = buildRaidRoutes(
      [raid({ resolves_at: '2026-01-01T00:00:00Z' })],
      [vault],
      home,
      start
    )[0]
    expect(instant?.x).toBe(0)
    expect(Number.isFinite(instant?.heading)).toBe(true)
  })
})
