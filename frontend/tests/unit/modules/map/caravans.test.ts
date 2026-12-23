import { densify } from '@/modules/map/dev/TerrainScene'
import { expect, it } from 'vite-plus/test'
import * as THREE from 'three'
import { Caravans } from '@/modules/map/dev/caravans'
import { tradeLoops } from '@/modules/map/dev/sampleDataset'
import { terrainAtlas, type TerrainRoute } from '@/modules/map/dev/terrainFixture'

const road: TerrainRoute = {
  id: 'bridge',
  from: 'bazaar',
  to: 'divide-major-town-01',
  roadClass: 'highway',
  length: 12,
  points: [
    [12, 0],
    [0, 0],
  ],
  bridges: [
    [
      [4, 0],
      [8, 0],
    ],
  ],
  tunnels: [],
}
const track = Array.from(
  { length: 13 },
  (_, i) => new THREE.Vector3(12 - i, i >= 4 && i <= 8 ? 1 : 0, 0)
)
const tracks = new Map([[road.id, track]])

it('walks both sides of a reversed trade road over its bridge deck and skips tunnels', () => {
  const [path] = tradeLoops([road], tracks)
  expect(path.closed).toBe(true)
  const deck = path.points.filter((p) => p.x === 6)
  expect(deck.map((p) => p.y)).toEqual([1, 1])
  expect(deck[0].z).toBeCloseTo(-deck[1].z)
  expect(deck[0].z).not.toBe(0)
  expect(tradeLoops([{ ...road, tunnels: [road.points] }], tracks)).toHaveLength(0)
  expect(tradeLoops([], tracks)).toHaveLength(0)
})

it('hides each traveller in fog and only offers revealed caravans to the camera', () => {
  const caravans = new Caravans(tradeLoops([road], tracks))
  caravans.update(0, true, false, () => true)
  expect(caravans.visible).toBe(false)
  const actor = caravans.nextTarget()!
  const start = actor.position.clone()
  caravans.update(1, true, true, () => true)
  expect(actor.position.distanceTo(start)).toBeCloseTo(0.39, 1)
  expect(caravans.visible).toBe(true)
  const counts = () =>
    caravans.children.flatMap((child) =>
      child instanceof THREE.InstancedMesh ? [child.count] : []
    )
  expect(counts()).toEqual([1, 1, 4, 2, 5, 3, 6])
  caravans.update(1, true, true, (x) => x > actor.position.x + 0.1)
  expect(counts()).toEqual([0, 1, 0, 2, 4, 3, 6])
  expect(caravans.nextTarget()).toBeUndefined()
  caravans.update(1, false, true, () => true)
  expect(caravans.nextTarget()).toBeUndefined()
  expect(counts()).toEqual([0, 0, 0, 0, 0, 0, 0])
})

it('connects the four trade runs on the sample atlas using paved roads alone', () => {
  const paved = terrainAtlas.roads.filter((r) =>
    ['highway', 'regional'].includes(r.roadClass ?? '')
  )
  const loops = tradeLoops(
    paved,
    new Map(
      paved.map((r) => [r.id, densify(r.points, 0.28).map(([x, y]) => new THREE.Vector3(x, 0, y))])
    )
  )
  expect(loops).toHaveLength(4)
})

it('keeps feeding crows on the road until the escort flushes them in sequence', () => {
  const caravans = new Caravans(tradeLoops([road], tracks))
  const crows = caravans.getObjectByName('crows')
  if (!(crows instanceof THREE.InstancedMesh)) throw new Error('Missing crows')
  const position = (index: number) => {
    const matrix = new THREE.Matrix4()
    crows.getMatrixAt(index, matrix)
    return new THREE.Vector3().setFromMatrixPosition(matrix)
  }
  caravans.update(0, true, true, () => true)
  const first = position(0)
  const last = position(2)
  caravans.update(3.5, true, true, () => true)
  expect(position(0)).toEqual(first)
  caravans.update(3.8, true, true, () => true)
  expect(position(0).y).toBeGreaterThan(first.y)
  expect(position(2)).toEqual(last)
  const flying = position(0)
  caravans.update(3.8, true, true, (x, z) => Math.hypot(x - flying.x, z - flying.z) < 0.01)
  expect(crows.count).toBe(1)
  caravans.update(3.8, true, true, () => false)
  expect(crows.count).toBe(0)
})
