import { Pose } from '@fallout/rigby2d'
import { createStudySkeleton, REGIONS } from '@fallout/rigby2d/dwellers'
import { RACE_IDS, RACES, racePage } from '@fallout/rigby2d/races'
import { describe, expect, it } from 'vite-plus/test'

const limbs = ['thigh', 'shin', 'foot', 'upperArm', 'forearm', 'hand', 'fist']
const pieces = [
  'torso',
  'pelvis',
  'head',
  ...limbs,
  ...limbs.map((name) => `back${name[0]!.toUpperCase()}${name.slice(1)}`),
]
const live = (body: Parameters<typeof createStudySkeleton>[0]) =>
  createStudySkeleton(body, false, undefined, undefined, 'live')

describe.each(RACE_IDS)('%s', (body) => {
  const race = RACES[body]
  const human = race.sex === 'female' ? 'librarian-female' : 'comedian-male'

  it('brings every layer a human body has', () => {
    for (const piece of pieces) {
      expect(race.bindings).toHaveProperty(piece)
      expect(REGIONS[`${body}-${piece}`]?.page).toBe(racePage(body))
    }
  })

  it('plays every human clip from the shared timelines', () => {
    const rig = live(body)
    const names = live(human).animations.map((clip) => clip.name)
    expect(rig.animations.map((clip) => clip.name)).toEqual(names)
    // Proportions live in the resting pose, so bodies with one slot layout share decoded clips.
    const again = live(body)
    expect(again.animations.find((clip) => clip.name === 'idle')).toBe(
      rig.animations.find((clip) => clip.name === 'idle')
    )
  })

  it.each(['idle', 'walk', 'run', 'attackRifle'])('keeps its boots on the floor in %s', (name) => {
    const lowest = (
      id: Parameters<typeof createStudySkeleton>[0],
      bindings: typeof race.bindings
    ) => {
      const rig = live(id)
      const pose = new Pose(rig)
      const clip = rig.animations.find((animation) => animation.name === name)!
      let low = Infinity
      for (let i = 0; i < 8; i++) {
        pose.reset(rig)
        pose.apply(rig, clip, (clip.duration * i) / 8, 1)
        pose.updateWorld(rig)
        for (const [bone, piece] of [
          ['frontFoot', 'foot'],
          ['backFoot', 'backFoot'],
        ] as const) {
          const world = pose.world[rig.bones.findIndex((b) => b.name === bone)]!
          for (const [x, y] of bindings[piece]!.outline!)
            low = Math.min(low, world.ty + 160 * (world.b * x + world.d * y))
        }
      }
      return low
    }
    // Within 3% of a standing human's height, at the lowest point of the cycle.
    expect(Math.abs(lowest(body, race.bindings))).toBeLessThan(10)
  })
})
