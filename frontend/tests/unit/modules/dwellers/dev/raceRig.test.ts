import { Pose } from '@fallout/rigby2d'
import { ASSEMBLED, createStudySkeleton, REGIONS, tattooAreas } from '@fallout/rigby2d/dwellers'
import {
  layoutPage,
  RACE_IDS,
  raceImages,
  raceRegions,
  RACES,
  racePage,
} from '@fallout/rigby2d/races'
import { wardrobeOutfit } from '@fallout/rigby2d/wardrobe'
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

describe.each(RACE_IDS.filter((id) => RACES[id].bulk.shin))('boots of %s', (body) => {
  const { bulk, sex } = RACES[body]
  const human = `${sex === 'female' ? 'librarian' : 'comedian'}-${sex}` as 'comedian-male'
  /** Both drawn boots over a clip: the side lengths of their art and the lowest painted point. */
  const boots = (id: Parameters<typeof live>[0], outfit: string, clip: string) => {
    const rig = live(id, outfit)
    const pose = new Pose(rig)
    const animation = rig.animations.find(({ name }) => name === clip)!
    const worn = ASSEMBLED.bindings[ASSEMBLED.wardrobe[`${human}-${outfit}`]!]!
    const feet = ['frontFoot', 'backFoot'].map((foot) =>
      rig.slots.findIndex((s) => s.name === foot)
    )
    let low = Infinity
    let sides: number[] = []
    for (let i = 0; i < 12; i++) {
      pose.reset(rig)
      pose.apply(rig, animation, (animation.duration * i) / 12, 1)
      pose.updateWorld(rig)
      sides = feet.flatMap((slot, foot) => {
        const v = pose.worldVertices(rig, slot, pose.slotAttachment(rig, slot)!)
        // Carry the painted outline of the source boot along with its four corners.
        const { xy, outline } = worn[foot ? 'backFoot' : 'foot']!
        const [ax, ay, bx, by] = [
          xy[2]! - xy[0]!,
          xy[3]! - xy[1]!,
          xy[6]! - xy[0]!,
          xy[7]! - xy[1]!,
        ]
        for (const [px, py] of outline!) {
          const [x, y] = [px - xy[0]!, py - xy[1]!]
          const along = (x * by - y * bx) / (ax * by - ay * bx)
          const across = (ax * y - ay * x) / (ax * by - ay * bx)
          low = Math.min(low, v[1]! + along * (v[3]! - v[1]!) + across * (v[7]! - v[1]!))
        }
        return [Math.hypot(v[6]! - v[0]!, v[7]! - v[1]!), Math.hypot(v[2]! - v[0]!, v[3]! - v[1]!)]
      })
    }
    return { low, sides }
  }
  it.each(['Vault33Suit_{sex}', 'lab', 'gambler'])('fit thicker legs in %s', (outfit) => {
    const mine = boots(body, outfit, 'idle').sides
    const theirs = boots(human, outfit, 'idle').sides
    for (const [i, side] of mine.entries())
      expect(side / theirs[i]!).toBeGreaterThan(bulk.shin! - 0.01)
  })

  it.each(['walk', 'run'])('do not sink into the floor in %s', (clip) => {
    // One unit is about a quarter of a pixel at the size dwellers have in a room.
    expect(boots(body, 'lab', clip).low).toBeGreaterThan(-1)
  })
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

it.each([
  ['supermutant-female-mild', 'surgeonfemalespecial'],
  ['supermutant-male-behemoth', 'jumpsuit'],
] as const)('%s keeps its own boots but not the shoulder plate with %s', (id, outfit) => {
  const sex = RACES[id].sex
  const worn = images(live(id, `${sex}-${outfit}`))
  expect(worn).toMatchObject({
    frontFoot: `wear-${sex}-mutant-kit-foot`,
    backFoot: `wear-${sex}-mutant-kit-backFoot`,
    frontShinKit: `wear-${sex}-mutant-kit-shin`,
  })
  expect(worn).not.toHaveProperty('frontArmKit')
  expect(worn).not.toHaveProperty('frontFootSkin')
})

it('leaves the boots off sealed suits and other races', () => {
  for (const [id, outfit] of [
    ['supermutant-male-average', 'male-powerarmor-51'],
    ['supermutant-female-average', 'female-combatarmor'],
    ['supermutant-male-behemoth', wardrobeOutfit('Legate armor', 'male')!],
    ['supermutant-female-mild', wardrobeOutfit('Engineer outfit', 'female')!],
    ['supermutant-male-mild', wardrobeOutfit('Sports fan outfit', 'male')!],
    ['supermutant-male-mild', wardrobeOutfit('Survivor armor', 'male')!],
    ['supermutant-male-mild', wardrobeOutfit('Santa suit', 'male')!],
    ['supermutant-female-mild', wardrobeOutfit('Santa suit', 'female')!],
    ['ghoul-male-sane', 'male-jumpsuit'],
  ] as const) {
    const worn = images(live(id, outfit))
    expect(worn.frontFoot).toBe(`wear-${outfit}-foot`)
    expect(worn).not.toHaveProperty('frontShinKit')
  }
})

it('gives super mutants a smaller head and wider shoulders in every clip', () => {
  const setup = (body: Parameters<typeof live>[0], clip: string) => {
    const rig = live(body)
    const pose = new Pose(rig)
    pose.reset(rig)
    pose.apply(
      rig,
      rig.animations.find(({ name }) => name === clip)!,
      0.2,
      1
    )
    pose.updateWorld(rig)
    const bone = (name: string) => rig.bones.findIndex((entry) => entry.name === name)
    const torso = (name: string) => pose.local[bone(name)].x
    return { head: pose.local[bone('head')].scale_x, span: torso('backArm') - torso('frontArm') }
  }
  for (const clip of ['idle', 'walk', 'talk']) {
    const human = setup('comedian-male', clip)
    const mutant = setup('supermutant-male-behemoth', clip)
    expect(mutant.head).toBeLessThan(human.head)
    expect(mutant.span).toBeGreaterThan(human.span)
  }
})

it('keeps the fists of both synth generations apart, since dark ones color them differently', () => {
  const place = (name: string) => raceRegions.find(([region]) => region === name)?.[1].rect
  for (const fist of ['fist', 'backFist']) {
    expect(place(`synth-gen1-${fist}`)).toBeDefined()
    expect(place(`synth-gen1-${fist}`)).not.toEqual(place(`synth-male-gen2-${fist}`))
  }
})

it.each(['supermutant-female-average', 'supermutant-female-behemoth'] as const)(
  'lets a hat replace the loose hair of %s',
  (body) => {
    expect(images(live(body)).headwear).toBe(`${body}-faces-none`)
    expect(images(live(body, 'original', 'military_cap')).headwear).toMatch(/-faces-military_cap$/)
  }
)

it('narrows a super mutant forearm to the hand it ends in', () => {
  const { bulk, bindings } = RACES['supermutant-male-behemoth']
  const rig = live('supermutant-male-behemoth')
  const pose = new Pose(rig)
  pose.reset(rig)
  const slot = rig.slots.findIndex(({ name }) => name === 'frontForearm')
  const mesh = pose.slotAttachment(rig, slot) as unknown as { vertices: number[] }
  const width = (points: ArrayLike<number>) => Math.abs(points[0]! - points[6]!)
  const elbow = (points: ArrayLike<number>) => Math.abs(points[2]! - points[4]!)
  const { xy } = bindings.forearm!
  const scale = width(mesh.vertices) / width(xy) / (elbow(mesh.vertices) / elbow(xy))
  expect(scale).toBeCloseTo(bulk.hand! / bulk.forearm!)
})
