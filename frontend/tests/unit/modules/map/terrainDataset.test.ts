import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import {
  buildRiverFootprintCorridors,
  buildWaterGeometry,
  collectDetailScatterData,
} from '@/modules/map/dev/TerrainScene'
import { emptyCells, type TerrainAtlas, type TerrainDataset } from '@/modules/map/terrain/contract'

const size = 16
const cells = size * size

/** A world that shares nothing with the bundled sample atlas. */
function smallWorld(): TerrainDataset {
  const waterBytes = new Uint8Array(cells)
  waterBytes[0] = 90
  return {
    size: 100,
    terrainAtlas: {
      width: size,
      height: size,
      seed: 'small-world',
      biomes: ['forest'],
      regions: [],
      places: [],
      junctions: [],
      rivers: [
        {
          width: 0.3,
          points: [
            [20, 20],
            [40, 40],
          ],
        },
      ],
      roads: [],
      rails: [],
    },
    elevationBytes: new Uint8Array(cells).fill(100),
    waterBytes,
    biomeBytes: new Uint8Array(cells),
    tunnelLevel: 0.7,
    hazardZones: [],
    contaminationAt: () => 0,
    territories: [],
    siteLandmarks: new Map(),
  }
}

describe('terrain scene dataset', () => {
  it('draws only what the supplied world contains', () => {
    const world = smallWorld()
    const items = collectDetailScatterData(world)
    expect(items.tree.length).toBeGreaterThan(0)
    const placed = Object.keys(items).filter((kind) => items[kind].length > 0)
    for (const kind of ['house', 'vaultdoor', 'cypress', 'ashPile', 'citadel', 'pier']) {
      expect(placed).not.toContain(kind)
    }
    expect(buildRiverFootprintCorridors(world.terrainAtlas)).toHaveLength(1)

    const water = buildWaterGeometry(world)
    expect(water.getAttribute('position').count).toBe((size + 1) ** 2)
    expect(water.index!.count).toBe(6)
    expect(Array.from(water.getAttribute('aSwamp').array).every((value) => value === 0)).toBe(true)
  })

  it('fills a larger world but leaves chunks that do not exist empty', () => {
    const world = smallWorld()
    const voidBytes = Uint8Array.from({ length: cells }, (_, i) => Number(i % size >= size / 2))
    world.waterBytes[size - 1] = 90
    const items = collectDetailScatterData({ ...world, size: 200, voidBytes })
    expect(items.tree.length).toBeGreaterThan(0)
    expect(
      Object.values(items)
        .flat()
        .every((item) => item.x < 100)
    ).toBe(true)
    expect(
      Math.max(
        ...Object.values(items)
          .flat()
          .map((item) => item.y)
      )
    ).toBeGreaterThan(100)

    const water = buildWaterGeometry({ ...world, size: 200, voidBytes })
    expect(water.index!.count).toBe(6)
    expect(water.getAttribute('position').getX(0)).toBe(-100)
  })

  it('works out the empty cells from the list of chunks', () => {
    const chunks = [
      { x: -1, y: 0, theme: null },
      { x: 0, y: 1, theme: null },
    ]
    const empty = emptyCells({ width: 4, height: 4, chunks } as TerrainAtlas)
    expect(Array.from(empty!)).toEqual([0, 0, 1, 1, 0, 0, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0])
    expect(emptyCells({ width: 4, height: 4 } as TerrainAtlas)).toBeUndefined()
  })

  it('keeps the scene free of the bundled sample world', () => {
    for (const file of ['TerrainScene.ts', 'caravans.ts']) {
      expect(readFileSync(`src/modules/map/dev/${file}`, 'utf8')).not.toMatch(
        /terrainFixture|sampleDataset|terrainAtlasFixture/
      )
    }
  })
})
