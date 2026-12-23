import { describe, expect, it } from 'vite-plus/test'
import { chunkGrid, createValidator, limit, parseProject } from '@/modules/map/dev/editor/world'
import { terrainAtlas as atlas, waterBytes } from '@/modules/map/dev/terrainFixture'

const item = { kind: 'pier' as const, x: 10, y: 15, rotation: 0.1, scale: 1 }
const file = {
  version: 1,
  seed: atlas.seed,
  checksum: atlas.checksum,
  placementChecksum: atlas.placementChecksum,
  scenery: [item],
}
describe('world editor', () => {
  it('round-trips the seed and authored transforms without trusting embedded terrain', () => {
    expect(parseProject(JSON.stringify({ ...file, water: 'bogus' }))).toEqual({
      seed: file.seed,
      checksum: file.checksum,
      placementChecksum: file.placementChecksum,
      expansions: [],
      scenery: [item],
    })
  })
  it('keeps the chunk recipe of a grown world and allows assets on its new land', () => {
    const grown = { ...file, size: 133.333, expansions: ['3,1', '-1,0:red-mesas'] }
    const scenery = [{ ...item, x: 120 }]
    expect(parseProject(JSON.stringify({ ...grown, scenery }))).toMatchObject({
      expansions: grown.expansions,
      scenery,
    })
    expect(() => parseProject(JSON.stringify({ ...file, scenery }))).toThrow(/Invalid asset/)
    expect(() => parseProject(JSON.stringify({ ...grown, expansions: ['3,1;ls'] }))).toThrow(
      /atlas/
    )
  })
  it('offers only the empty chunks that touch the map', () => {
    const open = chunkGrid(undefined)
      .flat()
      .filter((cell) => cell.open)
    expect(open).toHaveLength(12)
    expect(open.some(({ x, y }) => x === -1 && y === -1)).toBe(false)
  })
  it.each([
    { version: 2 },
    { seed: '--bad seed' },
    { scenery: Array(limit + 1).fill(item) },
    ...['constructor', 'invalid'].map((kind) => ({ scenery: [{ ...item, kind }] })),
    { scenery: [{ ...item, x: null }] },
    { scenery: [{ ...item, scale: 8 }] },
  ])('rejects malformed world %#', (delta) => {
    expect(() => parseProject(JSON.stringify({ ...file, ...delta }))).toThrow(
      /atlas world file|Invalid asset/
    )
  })
  it('checks banks, roads, conflicts and ignores the selected object itself', () => {
    const check = createValidator([])
    expect(check({ ...item, x: 0 }, [])).toMatch(/boundary/)
    const wet = waterBytes.findIndex(
      (b, i) =>
        b &&
        i % atlas.width > 10 &&
        i % atlas.width < atlas.width - 10 &&
        i > atlas.width * 10 &&
        i < atlas.width * (atlas.height - 10)
    )
    expect(
      check(
        {
          ...item,
          x: ((wet % atlas.width) * 100) / atlas.width,
          y: (Math.floor(wet / atlas.width) * 100) / atlas.height,
        },
        []
      )
    ).toMatch(/Water/)
    const road = atlas.roads
      .flatMap((r) => r.points)
      .some(([x, y]) => check({ ...item, x, y }, []).startsWith('Road'))
    expect(road).toBe(true)
    const clear = Array.from({ length: 80 }, (_, i) => ({ ...item, x: i + 10 })).find(
      (p) => !check(p, [])
    )!
    expect(check(clear, [clear])).toBe('')
    expect(check({ ...clear }, [clear])).toMatch(/Overlaps/)
    expect(createValidator([clear])(clear, [])).toMatch(/Overlaps/)
  })
})

it('restores an oversized draft from the active recipe and authored scenery', async () => {
  const { saveDraft, restoreDraft } = await import('@/modules/map/dev/editor/draft')
  const world = { ...atlas, expansions: ['3,1'], elevation: 'x'.repeat(6_000_000) }
  const stored = saveDraft(world, [item])
  expect(stored.length).toBeLessThan(1000)
  const restored = await restoreDraft(stored, async (seed, expansions) => {
    expect(seed).toBe(atlas.seed)
    expect(expansions).toEqual(world.expansions)
    return world
  })
  expect(restored.scenery).toEqual([item])
  expect(restored.elevation.length).toBe(world.elevation.length)
})
