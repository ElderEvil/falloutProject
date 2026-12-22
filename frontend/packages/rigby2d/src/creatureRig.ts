import { readSkeletonJson, type Skeleton } from '../runtime'
import creatures from '../assets/creatures/creatures.json'
import deathclawTexture from '../assets/creatures/deathclaw.webp'
import eyebotTexture from '../assets/creatures/eyebot.webp'
import feralGhoulTexture from '../assets/creatures/feral-ghoul.webp'
import moleRatTexture from '../assets/creatures/mole-rat.webp'
import mrHandyTexture from '../assets/creatures/mr-handy.webp'
import protectronTexture from '../assets/creatures/protectron.webp'
import radroachTexture from '../assets/creatures/radroach.webp'
import radscorpionTexture from '../assets/creatures/radscorpion.webp'
import securitronTexture from '../assets/creatures/securitron.webp'

type CreatureMotion = {
  source: string
  frames: number
  loop: boolean
  tracks: number[][][]
}

type CreatureRigData = {
  texture: { file: string; width: number; height: number }
  aspect: number
  height: number
  bones: { name: string; parent: string }[]
  clips: Record<string, CreatureMotion>
  framing: Record<string, number[]>
  mesh: {
    type: string
    width: number
    height: number
    vertices: number[]
    uvs: number[]
    triangles: number[]
  }
}

const data: Record<string, CreatureRigData> = creatures
const textures: Record<string, string> = {
  deathclaw: deathclawTexture,
  'feral-ghoul': feralGhoulTexture,
  'mole-rat': moleRatTexture,
  radscorpion: radscorpionTexture,
  radroach: radroachTexture,
  protectron: protectronTexture,
  'mr-handy': mrHandyTexture,
  eyebot: eyebotTexture,
  securitron: securitronTexture,
}
export const CREATURE_KEYS = Object.keys(data)
export type CreatureKey = string

const cache = new Map<string, Skeleton>()

export const isCreatureKey = (value: unknown): value is CreatureKey =>
  typeof value === 'string' && value in data

export const creatureHeight = (key: CreatureKey): number => data[key]?.height ?? 160
export const creatureAspect = (key: CreatureKey): number => data[key]?.aspect ?? 1
export const creatureTextureUrl = (key: CreatureKey): string | undefined => textures[key]
export const creatureFraming = (key: CreatureKey): Record<string, number[]> | undefined =>
  data[key]?.framing
export const creatureImageName = (key: CreatureKey): string => `creature-${key}`

export function creatureRig(key: CreatureKey): Skeleton {
  const cached = cache.get(key)
  if (cached) return cached
  const rig = data[key]
  if (!rig) throw new Error(`unknown creature rig '${key}'`)
  const idle = rig.clips.idle
  if (!idle) throw new Error(`creature rig '${key}' is missing idle`)
  const setup = rig.bones.map((bone, index) => {
    const [x, y, angle] = idle.tracks[index]
    return { ...bone, x: x[0], y: y[0], rotation: angle[0] }
  })
  const animations = Object.fromEntries(
    Object.entries(rig.clips).map(([clipKey, motion]) => {
      const times = Array.from({ length: motion.frames + 1 }, (_, i) => i / 30)
      const joints = setup.map((bone, index) => {
        const [x, y, angle] = motion.tracks[index]
        const positions = x.length === 1 && y.length === 1 ? [0] : times
        return [
          bone.name,
          {
            rotate: (angle.length === 1 ? [0] : times).map((time, i) => ({
              time,
              angle: angle[i] - bone.rotation,
            })),
            translate: positions.map((time, i) => ({
              time,
              x: x[i % x.length] - bone.x,
              y: y[i % y.length] - bone.y,
            })),
          },
        ]
      })
      return [clipKey, { bones: Object.fromEntries(joints) }]
    })
  )
  const { skeleton, warnings } = readSkeletonJson({
    skeleton: { spine: '3.8', name: key },
    bones: [{ name: 'root' }, ...setup],
    slots: [{ name: 'body', bone: 'root', attachment: 'skin' }],
    skins: {
      default: {
        body: {
          skin: { ...rig.mesh, type: 'mesh', path: creatureImageName(key) },
        },
      },
    },
    animations,
  })
  if (warnings.length) throw new Error(warnings.join(', '))
  cache.set(key, skeleton)
  return skeleton
}
