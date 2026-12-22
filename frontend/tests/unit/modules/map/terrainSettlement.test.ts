import { attachSettlementEffects } from '@/modules/map/terrain/settlementEffects'
import { describe, expect, it } from 'vite-plus/test'
import * as THREE from 'three'
import {
  SETTLEMENT_DETAIL_KINDS,
  SETTLEMENT_GEOMETRY_BUILDERS,
  type SettlementDetailKind,
} from '@/modules/map/terrain/assets/settlement'

const EXPECTED_MIN_SIZE: Record<SettlementDetailKind, { x: number; y: number; z: number }> = {
  scrapWall: { x: 0.9, y: 0.55, z: 0.1 },
  brahminPen: { x: 0.95, y: 0.5, z: 0.6 },
  farmPlot: { x: 1.2, y: 0.65, z: 0.8 },
  salvageYard: { x: 1.4, y: 0.65, z: 0.95 },
  freightDepot: { x: 1.7, y: 0.9, z: 0.95 },
  campfire: { x: 0.6, y: 0.2, z: 0.6 },
  windTurbine: { x: 0.35, y: 1.8, z: 0.85 },
}

describe('M9b post-war settlement life geometry', () => {
  for (const kind of SETTLEMENT_DETAIL_KINDS) {
    it(`builds a non-degenerate painted ${kind} silhouette`, () => {
      const geometry = SETTLEMENT_GEOMETRY_BUILDERS[kind]()
      const position = geometry.getAttribute('position')
      const color = geometry.getAttribute('color')
      expect(position.count).toBeGreaterThan(60)
      expect(color.count).toBe(position.count)
      geometry.computeBoundingBox()
      const box = geometry.boundingBox
      expect(box).not.toBeNull()
      const size = new THREE.Vector3()
      box!.getSize(size)
      const minimum = EXPECTED_MIN_SIZE[kind]
      expect(size.x).toBeGreaterThan(minimum.x)
      expect(size.y).toBeGreaterThan(minimum.y)
      expect(size.z).toBeGreaterThan(minimum.z)
      for (let index = 0; index < position.count; index++) {
        expect(Number.isFinite(position.getX(index))).toBe(true)
        expect(Number.isFinite(position.getY(index))).toBe(true)
        expect(Number.isFinite(position.getZ(index))).toBe(true)
        expect(Math.abs(position.getX(index))).toBeLessThan(6)
        expect(Math.abs(position.getY(index))).toBeLessThan(6)
        expect(Math.abs(position.getZ(index))).toBeLessThan(6)
      }
      for (let index = 0; index < color.count; index++) {
        expect(color.getX(index)).toBeGreaterThanOrEqual(0)
        expect(color.getX(index)).toBeLessThanOrEqual(1)
        expect(color.getY(index)).toBeGreaterThanOrEqual(0)
        expect(color.getY(index)).toBeLessThanOrEqual(1)
        expect(color.getZ(index)).toBeGreaterThanOrEqual(0)
        expect(color.getZ(index)).toBeLessThanOrEqual(1)
      }
      geometry.dispose()
    })
  }
})

it('tracks revealed instances and freezes nearby settlement motion on request', () => {
  const fire = new THREE.InstancedMesh(undefined, undefined, 2)
  const turbine = new THREE.InstancedMesh(undefined, undefined, 1)
  const update = attachSettlementEffects([
    { kind: 'campfire', mesh: fire },
    { kind: 'windTurbine', mesh: turbine },
  ])
  const flames = fire.children[0]
  const rotor = turbine.children[0]
  if (!(flames instanceof THREE.InstancedMesh && rotor instanceof THREE.InstancedMesh)) {
    throw new Error('Missing settlement effects')
  }
  fire.count = 1
  update(0, 30, false)
  expect(flames.count).toBe(1)
  expect(flames.visible).toBe(true)
  const initial = rotor.instanceMatrix.array.slice()
  update(1, 30, false)
  expect(rotor.instanceMatrix.array).not.toEqual(initial)
  update(2, 90, true)
  expect(rotor.instanceMatrix.array).toEqual(initial)
  expect(flames.visible).toBe(false)
  turbine.count = 0
  update(3, 30, false)
  expect(rotor.visible).toBe(false)
})
