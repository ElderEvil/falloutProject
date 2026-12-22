import { territories } from '@/modules/map/dev/terrainFixture'
import subset from '@/core/icons/offline-icons.json'
import { readFileSync } from 'node:fs'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { landmarkKinds } from '@/modules/map/terrain/assets/landmarks'
import { describe, expect, it } from 'vite-plus/test'
import * as THREE from 'three'
import { DETAIL_ASSETS, DETAIL_FOOTPRINTS, DETAIL_KINDS } from '@/modules/map/terrain/assets'

describe('terrain asset registry', () => {
  it('ships all faction markers in the offline atlas', () => {
    const icons = new Set([
      ...Object.keys(subset.mdi.icons),
      ...Object.keys(subset.mdi.aliases ?? {}),
    ])
    expect(territories.filter((t) => !icons.has(t.icon.split(':')[1]))).toEqual([])
  })

  it('fits each painted Blender landmark inside its route clearance footprint', async () => {
    const bytes = readFileSync('src/modules/map/dev/landmarks/atlas.glb')
    const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '')
    const models = [
      'militiaPost' as const,
      ...landmarkKinds,
      ...territories.map((entry) => entry.kind),
    ]
    expect(scene.children).toHaveLength(models.length)
    for (const kind of models) {
      const mesh = scene.getObjectByName(kind) as THREE.Mesh
      expect(mesh.isMesh).toBe(true)
      const geometry = mesh.geometry
      expect(geometry.index).not.toBeNull()
      expect(geometry.getAttribute('color').count).toBe(geometry.getAttribute('position').count)
      const bounds = new THREE.Box3().setFromObject(mesh)
      const { halfWidth, halfDepth } = DETAIL_FOOTPRINTS[kind]!
      expect(Math.max(-bounds.min.x, bounds.max.x)).toBeLessThanOrEqual(halfWidth)
      expect(Math.max(-bounds.min.z, bounds.max.z)).toBeLessThanOrEqual(halfDepth)
      expect(bounds.max.y).toBeGreaterThan(1)
    }
  })

  it('registers one colored geometry builder and footprint metadata per detail kind', () => {
    expect(Object.keys(DETAIL_ASSETS)).toHaveLength(DETAIL_KINDS.length)
    for (const kind of DETAIL_KINDS) {
      const asset = DETAIL_ASSETS[kind]
      expect(asset.kind).toBe(kind)
      expect(asset.roughness).toBeGreaterThan(0)
      expect(asset.metalness).toBeGreaterThanOrEqual(0)
      const geometry = asset.builder()
      const position = geometry.getAttribute('position')
      const color = geometry.getAttribute('color')
      expect(position.count).toBeGreaterThan(0)
      expect(color.count).toBe(position.count)
      expect(DETAIL_FOOTPRINTS[kind]).toEqual(asset.footprint)
      geometry.dispose()
    }

    const footprintKinds = DETAIL_KINDS.filter((kind) => DETAIL_ASSETS[kind].footprint)
    expect(footprintKinds.length).toBeGreaterThan(20)
    for (const kind of footprintKinds) {
      const footprint = DETAIL_ASSETS[kind].footprint!
      expect(footprint.halfWidth).toBeGreaterThan(0)
      expect(footprint.halfDepth).toBeGreaterThan(0)
    }
    const freeKinds = DETAIL_KINDS.filter((kind) => !DETAIL_ASSETS[kind].footprint)
    for (const kind of freeKinds) expect(DETAIL_FOOTPRINTS[kind]).toBeUndefined()
  })

  it('builds a ground-level horizontal vault hatch covered by its footprint', () => {
    const asset = DETAIL_ASSETS.vaultHatch
    expect(asset.footprint).toEqual({ halfWidth: 1.06, halfDepth: 1.0 })
    expect(asset).toMatchObject({ roughness: 0.82, metalness: 0.08, castShadow: true })
    const geometry = asset.builder()
    geometry.computeBoundingBox()
    const box = geometry.boundingBox
    expect(box).not.toBeNull()
    const size = new THREE.Vector3()
    box!.getSize(size)
    expect(size.x).toBeGreaterThan(1.8)
    expect(size.z).toBeGreaterThan(1.8)
    expect(size.y).toBeLessThan(0.5)
    expect(box!.min.y).toBeCloseTo(0, 5)
    expect(box!.max.y).toBeCloseTo(size.y, 5)
    expect(Math.max(Math.abs(box!.min.x), Math.abs(box!.max.x))).toBeLessThanOrEqual(
      asset.footprint!.halfWidth
    )
    expect(Math.max(Math.abs(box!.min.z), Math.abs(box!.max.z))).toBeLessThanOrEqual(
      asset.footprint!.halfDepth
    )
    geometry.dispose()
  })

  it('builds the taller Red Rocket pylon and gravel approach within its footprint', () => {
    const asset = DETAIL_ASSETS.redRocket
    expect(asset.footprint).toEqual({ halfWidth: 1.38, halfDepth: 1.44 })
    const geometry = asset.builder()
    geometry.computeBoundingBox()
    const box = geometry.boundingBox
    expect(box).not.toBeNull()
    const size = new THREE.Vector3()
    box!.getSize(size)
    expect(size.y).toBeGreaterThan(1.9)
    expect(box!.max.z).toBeGreaterThan(1.3)
    expect(Math.max(Math.abs(box!.min.x), Math.abs(box!.max.x))).toBeLessThanOrEqual(
      asset.footprint!.halfWidth
    )
    expect(Math.max(Math.abs(box!.min.z), Math.abs(box!.max.z))).toBeLessThanOrEqual(
      asset.footprint!.halfDepth
    )
    geometry.dispose()
  })

  it('preserves material, shadow and emissive profiles for asset families', () => {
    expect(DETAIL_ASSETS.bush.castShadow).toBe(false)
    expect(DETAIL_ASSETS.rock.castShadow).toBe(false)
    expect(DETAIL_ASSETS.rock.roughness).toBe(0.98)
    expect(DETAIL_ASSETS.diner).toMatchObject({ roughness: 0.72, metalness: 0.12 })
    expect(DETAIL_ASSETS.redRocket).toMatchObject({
      roughness: 0.76,
      metalness: 0.08,
      footprint: { halfWidth: 1.38, halfDepth: 1.44 },
    })
    expect(DETAIL_ASSETS.bubbleCar).toMatchObject({ roughness: 0.72, metalness: 0.12 })
    expect(DETAIL_ASSETS.salvageYard).toMatchObject({ roughness: 0.78, metalness: 0.1 })
    expect(DETAIL_ASSETS.toxicPool).toMatchObject({
      roughness: 0.34,
      metalness: 0.05,
      emissive: 0x27421d,
      emissiveIntensity: 0.42,
    })
  })
})
