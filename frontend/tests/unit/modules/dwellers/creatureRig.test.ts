import { describe, expect, it } from 'vite-plus/test'
import { Pose } from '@fallout/rigby2d'
import {
  CREATURE_KEYS,
  creatureAspect,
  creatureFraming,
  creatureHeight,
  creatureImageName,
  creatureRig,
  creatureTextureUrl,
  isCreatureKey,
} from '@fallout/rigby2d/creatures'
import { clipTransform, resolveAnimation } from '@fallout/rigby2d/renderer'
import { CREATURE_RIG_KEYS, getCreatureAspect, isCreatureRigKey } from '@/core/utils/creatureAssets'
import creatures from '../../../../packages/rigby2d/assets/creatures/creatures.json'

const data = creatures as unknown as Record<
  string,
  {
    aspect: number
    height: number
    texture: { file: string; width: number; height: number }
    framing: Record<string, [number, number, number, number]>
    bones: unknown[]
    clips: Record<string, { frames: number; tracks: number[][][] }>
  }
>
const keys = Object.keys(data)

describe('creature rigs', () => {
  it('ships every APK creature rig with matching metadata and helpers', () => {
    expect([...CREATURE_KEYS].sort((a, b) => a.localeCompare(b))).toEqual(
      [...keys].sort((a, b) => a.localeCompare(b))
    )
    expect([...CREATURE_RIG_KEYS].sort((a, b) => a.localeCompare(b))).toEqual(
      [...keys].sort((a, b) => a.localeCompare(b))
    )
    for (const key of keys) {
      expect(isCreatureKey(key)).toBe(true)
      expect(isCreatureRigKey(key)).toBe(true)
      expect(getCreatureAspect(key)).toBeCloseTo(data[key].aspect, 5)
      expect(creatureAspect(key)).toBeCloseTo(data[key].aspect, 5)
      expect(creatureHeight(key)).toBe(data[key].height)
      expect(creatureTextureUrl(key)).toContain(`${key}.webp`)
      expect(data[key].texture.file).toBe(`${key}.webp`)
      expect(data[key].texture.width).toBe(512)
      expect(data[key].texture.height).toBe(256)
      expect(creatureImageName(key)).toBe(`creature-${key}`)
    }
    expect(isCreatureKey('yao-guai')).toBe(false)
    expect(isCreatureRigKey('yao-guai')).toBe(false)
  })

  it('builds a weighted mesh skeleton with finite poses for every clip', () => {
    for (const key of keys) {
      const rig = data[key]
      const skeleton = creatureRig(key)
      expect(creatureRig(key)).toBe(skeleton)
      expect(skeleton.bones).toHaveLength(rig.bones.length + 1)
      expect(skeleton.bones[0].name).toBe('root')
      const attachment = skeleton.slots[0].attachments[0]
      expect(attachment.type).toBe('mesh')
      expect(attachment.weights?.length).toBeGreaterThan(0)
      expect(attachment.uvs.length).toBeGreaterThan(0)
      expect(attachment.triangles.length).toBeGreaterThan(0)
      expect(skeleton.animations.map((animation) => animation.name)).toContain('idle')
      const pose = new Pose(skeleton)
      for (const [name, motion] of Object.entries(rig.clips)) {
        expect(motion.frames).toBeGreaterThan(0)
        for (const track of motion.tracks) {
          for (const values of track) {
            expect(values.length === 1 || values.length === motion.frames + 1).toBe(true)
            expect(values.every(Number.isFinite)).toBe(true)
          }
        }
        const animation = skeleton.animations.find((entry) => entry.name === name)
        expect(animation).toBeDefined()
        pose.reset(skeleton)
        pose.apply(skeleton, animation!, 0, 1)
        pose.updateWorld(skeleton)
        const vertices = pose.worldVertices(skeleton, 0, attachment)
        expect(vertices).toHaveLength(attachment.uvs.length)
        expect(vertices.every(Number.isFinite)).toBe(true)
      }
    }
  })

  it('frames every animation frame inside the 160px stage', () => {
    for (const key of keys) {
      const rig = data[key]
      const skeleton = creatureRig(key)
      const attachment = skeleton.slots[0].attachments[0]
      const framing = creatureFraming(key)!
      const baseScale = 160 / creatureHeight(key)
      const pose = new Pose(skeleton)
      for (const [name, motion] of Object.entries(rig.clips)) {
        const animation = skeleton.animations.find((entry) => entry.name === name)!
        const bounds = framing[name]
        const transform = clipTransform(bounds, baseScale)
        for (let step = 0; step <= motion.frames * 2; step += 1) {
          pose.reset(skeleton)
          pose.apply(skeleton, animation, step / 60, 1)
          const root = pose.local[0]
          root.x = transform.x
          root.y = transform.y
          root.scale_x = root.scale_y = transform.scale
          pose.updateWorld(skeleton)
          const vertices = pose.worldVertices(skeleton, 0, attachment)
          let minX = Infinity
          let maxX = -Infinity
          let minY = Infinity
          let maxY = -Infinity
          for (let index = 0; index < vertices.length; index += 2) {
            minX = Math.min(minX, vertices[index])
            maxX = Math.max(maxX, vertices[index])
            minY = Math.min(minY, vertices[index + 1])
            maxY = Math.max(maxY, vertices[index + 1])
          }
          expect(minX).toBeGreaterThanOrEqual(3.9)
          expect(maxX).toBeLessThanOrEqual(156.1)
          expect(minY).toBeGreaterThanOrEqual(3.9)
          expect(maxY).toBeLessThanOrEqual(156.1)
        }
      }
    }
  })

  it('preserves rest-pose offsets when a clip omits position channels', () => {
    const rig = data.protectron
    for (const name of [
      'Protectron_Rig:LegRight',
      'Protectron_Rig:KneeRight',
      'Protectron_Rig:FootRight',
      'Protectron_Rig:LegLeft',
      'Protectron_Rig:KneeLeft',
      'Protectron_Rig:FootLeft',
      'Protectron_Rig:HandRight',
    ]) {
      const index = rig.bones.findIndex((bone) => bone.name === name)
      expect(index).toBeGreaterThanOrEqual(0)
      const [x, y] = rig.clips.idle.tracks[index]
      expect(Math.hypot(x[0], y[0])).toBeGreaterThan(1)
    }
  })

  it('resolves creature combat and locomotion fallbacks', () => {
    const animations = ['idle', 'run', 'attack', 'hit'].map((name) => ({ name }))
    expect(resolveAnimation(animations, 'special')?.name).toBe('attack')
    expect(resolveAnimation(animations, 'attack2')?.name).toBe('attack')
    const withKick = [...animations, { name: 'kick' }]
    expect(resolveAnimation(withKick, 'attack2')?.name).toBe('attack')
    expect(resolveAnimation(withKick, 'kickRifle')?.name).toBe('kick')
    expect(resolveAnimation(animations, 'kickRifle')?.name).toBe('attack')
    expect(resolveAnimation(animations, 'hitMelee')?.name).toBe('hit')
    expect(resolveAnimation(animations, 'walk')?.name).toBe('run')
    expect(resolveAnimation(animations, 'death')?.name).toBe('idle')
  })
})
