import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vite-plus/test'
import {
  buildRiverFootprintCorridors,
  buildWaterGeometry,
  collectDetailScatterData,
} from '@/modules/map/dev/TerrainScene'
import type { TerrainDataset } from '@/modules/map/terrain/contract'

const size = 16
const cells = size * size

/** A world that shares nothing with the bundled sample atlas. */
function smallWorld(): TerrainDataset {
  const waterBytes = new Uint8Array(cells)
  waterBytes[0] = 90
  return {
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

  it('keeps the scene free of the bundled sample world', () => {
    for (const file of ['TerrainScene.ts', 'caravans.ts']) {
      expect(readFileSync(`src/modules/map/dev/${file}`, 'utf8')).not.toMatch(
        /terrainFixture|sampleDataset|terrainAtlasFixture/
      )
    }
  })
})
