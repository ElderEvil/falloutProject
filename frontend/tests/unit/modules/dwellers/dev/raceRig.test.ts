import { Pose } from '@fallout/rigby2d'
import { ASSEMBLED, createStudySkeleton, REGIONS, tattooAreas } from '@fallout/rigby2d/dwellers'
import { layoutPage, RACE_IDS, raceImages, RACES, racePage } from '@fallout/rigby2d/races'
import { describe, expect, it } from 'vite-plus/test'

const limbs = ['thigh', 'shin', 'foot', 'upperArm', 'forearm', 'hand', 'fist']
const pieces = [
  'torso',
  ...limbs,
  ...limbs.map((name) => `back${name[0]!.toUpperCase()}${name.slice(1)}`),
]
const moods = ['normal', 'smile', 'sad', 'angry']
const live = (
  body: Parameters<typeof createStudySkeleton>[0],
  outfit?: string,
  headwear = 'none'
) =>
  createStudySkeleton(
    body,
    false,
    outfit ? { outfit, headwear, expression: 'normal' } : undefined,
    undefined,
    'live'
  )
const images = (rig: ReturnType<typeof live>) =>
  Object.fromEntries(
    rig.slots.map(({ name }, i) => {
      const pose = new Pose(rig)
      pose.reset(rig)
      return [name, pose.slotAttachment(rig, i)?.image]
    })
  )

describe.each(RACE_IDS)('%s', (body) => {
  const race = RACES[body]
  const human = race.sex === 'female' ? 'librarian-female' : 'comedian-male'

  it('brings every layer a human body has', () => {
    for (const piece of pieces) {
      expect(race.bindings).toHaveProperty(piece)
      expect(REGIONS[`${body}-${piece}`]?.page).toBe(racePage(body))
    }
  })

  it('makes every face a human makes', () => {
    const names = live(body)
      .slots.find(({ name }) => name === 'head')!
      .attachments.map(({ name }) => name)
    expect(names).toEqual(expect.arrayContaining(moods))
    for (const mood of moods) expect(REGIONS[`${body}-faces-${mood}`]?.page).toBe(racePage(body))
    // The lab offers every original expression.
    for (const mood of Object.keys(ASSEMBLED.expressions))
      expect(REGIONS).toHaveProperty(`${body}-faces-${mood}`)
  })

  it('wears equipped clothes and hats without showing human skin', () => {
    const worn = images(live(body, 'combat_armor', 'cowboy_hat'))
    expect(worn).toMatchObject({
      headwear: `${race.hats}-faces-cowboy_hat`,
      frontArm: `${race.skin}-combat_armor-upperArm`,
      // Boots show no skin, so they come from the shared wardrobe.
      frontFoot: `${human}-combat_armor-foot`,
    })
  })

  it('plays every human clip from the shared timelines', () => {
    const rig = live(body)
    const names = live(human).animations.map((clip) => clip.name)
    expect(rig.animations.map((clip) => clip.name)).toEqual(names)
    // Bodies with one slot layout share decoded clips.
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
    // The original work boots reach this low on humans too: under 4% of a standing human's height.
    expect(Math.abs(lowest(body, race.bindings))).toBeLessThan(12)
  })
})

it('makes only super mutants thicker than a human, more so as they change', () => {
  const arm = (state: string) =>
    RACES[`supermutant-male-${state}` as 'supermutant-male-mild'].bulk.upperArm!
  expect(arm('mild')).toBeGreaterThan(1)
  expect(arm('average')).toBeGreaterThan(arm('mild'))
  expect(arm('behemoth')).toBeGreaterThan(arm('average'))
  expect(RACES['ghoul-male-sane'].bulk).toEqual({})
})

it('shows tattoos on the bare arms of the same dress a human woman wears', () => {
  for (const body of ['librarian-female', 'supermutant-female-average'])
    expect(tattooAreas(body, 'gambler')).toMatchObject({ upperArm: true, forearm: true })
  expect(tattooAreas('supermutant-male-average', 'gambler').forearm).toBe(false)
})

it('paints saved skin tones on pages that share the base layout', () => {
  expect(racePage('ghoul-male-feral', 'Glowing')).toBe('race-ghoul-glowing.webp')
  expect(racePage('supermutant-male-mild', 'dark_green')).toBe('race-supermutant-dark.webp')
  expect(racePage('synth-gen1', 'Metallic Silver')).toBe('race-synth-metal.webp')
  expect(racePage('ghoul-male-sane', 'Pale Grey')).toBe('race-ghoul.webp')
  // Skin tones can be free text, even a name every object has.
  expect(racePage('ghoul-male-sane', 'constructor')).toBe('race-ghoul.webp')
  const described = new Set(Object.values(REGIONS).map(({ page }) => page))
  for (const page of Object.keys(raceImages)) expect(described).toContain(layoutPage(page))
})
