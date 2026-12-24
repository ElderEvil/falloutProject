import { expect, it } from 'vite-plus/test'
import type { WastelandLocationWithDwellers, WorldSnapshotRead } from '@/modules/map/models/map'
import { buildDetailRouteFootprintData } from '@/modules/map/terrain/TerrainScene'
import { vaultTerrain } from '@/modules/map/terrain/vaultTerrain'

const snapshot: WorldSnapshotRead = {
  world_id: 'test',
  generator_version: 2,
  recipe_fingerprint: 'recipe',
  snapshot_checksum: 'base',
  width: 2,
  height: 2,
  slots: [],
  terrain: ['mountains', 'forest', 'water', 'ruins'],
  elevation: [220, 45, 11, 88],
  roads: {
    version: 1,
    base_checksum: 'base',
    checksum: 'road',
    segments: [
      {
        id: 'track',
        kind: 'railroad',
        points: [
          [5, 10],
          [5, 30],
        ],
      },
      {
        id: 'access',
        location_id: 'home',
        kind: 'country',
        points: [
          [75, 25],
          [75, 30],
          [80, 30],
        ],
      },
    ],
  },
}

const home: WastelandLocationWithDwellers = {
  id: 'home',
  type: 'home_vault',
  name: 'Vault',
  normalized_name: 'vault',
  coord_x: 120,
  coord_y: 40,
  description: null,
  vault_id: 'v',
  exploration_id: null,
  created_at: null,
  purpose: 'home',
  action: 'none',
  dwellers: [],
  is_unlocked: false,
  dispatch_in_progress: false,
  found_first: false,
}

it('maps only known locations from wire units, keeping the authoritative tile mask', () => {
  const locked = { ...home, id: 'hidden', type: 'discovery' as const, purpose: 'trade' as const }
  const { dataset, reveal } = vaultTerrain(snapshot, {
    locations: [home, locked, { ...locked, id: 'town', is_unlocked: true }],
    explored: '0100',
  })
  expect(dataset.terrainAtlas.places.map((p) => p.id)).toEqual(['home', 'town'])
  expect(reveal.knownPlaces[0]).toMatchObject({ home: true, x: 75, y: 25 })
  expect([...reveal.explored!]).toEqual([0, 1, 0, 0])
  expect([...dataset.elevationBytes]).toEqual(snapshot.elevation)
  expect([...dataset.waterBytes]).toEqual([0, 0, 12, 0])
  expect(dataset.terrainAtlas.biomes[dataset.biomeBytes[1]]).toBe('forest')
})

it('keeps server centerlines in registry space without inventing tunnels through high cells', () => {
  const { dataset } = vaultTerrain(snapshot, { locations: [home], explored: '1111' })
  expect(dataset.terrainAtlas.roads).toMatchObject([{ id: 'access', from: 'home', length: 10 }])
  expect(dataset.terrainAtlas.rails).toMatchObject([{ id: 'track' }])
  const { corridors, zones } = buildDetailRouteFootprintData(dataset)
  expect(corridors.every(({ ax, ay }) => ax === 5 || ax === 75 || ay === 30)).toBe(true)
  expect(zones).toEqual([])
})

it('uses the store mask directly and prefers server river courses over raw lines', () => {
  const explored = Uint8Array.of(0, 1, 0, 0)
  const course: NonNullable<WorldSnapshotRead['river_courses']>[number] = {
    points: [
      [0, 1],
      [2, 3],
    ],
    widths: [0.1, 0.4],
  }
  const { dataset, reveal } = vaultTerrain(
    { ...snapshot, river_courses: [course], rivers: [] },
    { locations: [], explored }
  )
  expect(reveal.explored).toBe(explored)
  expect(dataset.terrainAtlas.rivers).toMatchObject([course])
})

it('supports flat legacy snapshots, ignores stale roads and fails closed on mismatched fog', () => {
  const { dataset, reveal } = vaultTerrain(
    {
      ...snapshot,
      generator_version: 1,
      snapshot_checksum: 'new',
      elevation: null,
      rivers: [
        [
          [0, 1],
          [2, 3],
        ],
      ],
    },
    { locations: [], explored: '1' }
  )
  expect(dataset.terrainAtlas).toMatchObject({
    roads: [],
    rails: [],
    rivers: [
      {
        points: [
          [0, 1],
          [2, 3],
        ],
      },
    ],
  })
  expect([...dataset.elevationBytes]).toEqual([0, 0, 0, 0])
  expect([...reveal.explored!]).toEqual([0, 0, 0, 0])
  expect(() =>
    vaultTerrain({ ...snapshot, elevation: [5] }, { locations: [], explored: '' })
  ).toThrow(/grid/)
})
