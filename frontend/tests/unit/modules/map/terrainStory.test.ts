import { describe, expect, it } from 'vite-plus/test'
import * as THREE from 'three'
import {
  STORY_DETAIL_KINDS,
  STORY_GEOMETRY_BUILDERS,
  type StoryDetailKind,
} from '@/modules/map/dev/terrainStory'

const EXPECTED_MIN_SIZE: Record<StoryDetailKind, { x: number; y: number; z: number }> = {
  diner: { x: 2.0, y: 1.1, z: 1.1 },
  billboard: { x: 1.4, y: 1.2, z: 0.1 },
  bubbleCar: { x: 1.0, y: 0.5, z: 0.5 },
  suburbBlock: { x: 2.6, y: 0.55, z: 1.8 },
}

describe('M9a atomic-age roadside story geometry', () => {
  for (const kind of STORY_DETAIL_KINDS) {
    it(`builds a non-degenerate painted ${kind} silhouette`, () => {
      const geometry = STORY_GEOMETRY_BUILDERS[kind]()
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
      expect(box!.min.z).toBeLessThan(-0.07)
      expect(box!.max.z).toBeGreaterThan(0.07)
      for (let index = 0; index < position.count; index++) {
        expect(Number.isFinite(position.getX(index))).toBe(true)
        expect(Number.isFinite(position.getY(index))).toBe(true)
        expect(Number.isFinite(position.getZ(index))).toBe(true)
        expect(Math.abs(position.getX(index))).toBeLessThan(5)
        expect(Math.abs(position.getY(index))).toBeLessThan(5)
        expect(Math.abs(position.getZ(index))).toBeLessThan(5)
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
