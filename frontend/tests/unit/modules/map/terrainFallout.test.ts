import { describe, expect, it } from 'vite-plus/test'
import * as THREE from 'three'
import {
  FALLOUT_DETAIL_KINDS,
  FALLOUT_GEOMETRY_BUILDERS,
  type FalloutDetailKind,
} from '@/modules/map/terrain/assets/fallout'

const EXPECTED_MIN_SIZE: Record<FalloutDetailKind, { x: number; y: number; z: number }> = {
  atomShrine: { x: 2.5, y: 3.4, z: 2.5 },
  smelterFort: { x: 2.5, y: 3, z: 1.6 },
  overpassFort: { x: 2.5, y: 3, z: 1.6 },
  ashPile: { x: 0.6, y: 0.18, z: 0.5 },
  toxicPool: { x: 0.8, y: 0.18, z: 0.6 },
}

describe('M10 nuclear-aftermath geometry', () => {
  for (const kind of FALLOUT_DETAIL_KINDS) {
    it(`builds a non-degenerate painted ${kind} silhouette`, () => {
      const geometry = FALLOUT_GEOMETRY_BUILDERS[kind]()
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
        expect(Math.abs(position.getX(index))).toBeLessThan(4)
        expect(Math.abs(position.getY(index))).toBeLessThan(4)
        expect(Math.abs(position.getZ(index))).toBeLessThan(4)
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
