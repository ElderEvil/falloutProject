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
import { expect, it } from 'vite-plus/test'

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

type Rig = ReturnType<typeof live>
const images = (rig: Rig) => {
  const pose = new Pose(rig)
  return Object.fromEntries(
    rig.slots.map(({ name }, i) => [name, pose.slotAttachment(rig, i)?.image])
  )
}

const humanFor = { female: 'librarian-female', male: 'comedian-male' } as const

it.each(RACE_IDS)('%s has complete artwork and plays human clips at floor height', (body) => {
  const race = RACES[body]
  const human = humanFor[race.sex]
  const rig = live(body)
  const page = racePage(body)
  for (const piece of pieces) {
    expect(race.bindings).toHaveProperty(piece)
    expect.soft(REGIONS[`${body}-${piece}`]?.page, piece).toBe(page)
  }
  const head = rig.slots.find(({ name }) => name === 'head')!
  expect(head.attachments.map(({ name }) => name)).toEqual(expect.arrayContaining(moods))
  for (const mood of moods) expect.soft(REGIONS[`${body}-faces-${mood}`]?.page, mood).toBe(page)
  for (const mood of Object.keys(ASSEMBLED.expressions))
    expect(REGIONS).toHaveProperty(`${body}-faces-${mood}`)

  expect(REGIONS[`${race.hats}-faces-cowboy_hat`]?.page).toBe('race-hats.webp')
  expect(images(live(body, 'combat_armor', 'cowboy_hat'))).toMatchObject({
    headwear: `${race.hats}-faces-cowboy_hat`,
    frontArm: `${race.skin}-combat_armor-upperArm`,
    frontFoot: `${human}-combat_armor-foot`,
  })

  const clips = (actor: Rig) => actor.animations.map(({ name }) => name)
  expect(clips(rig)).toEqual(clips(live(human)))
  // A second instance must reuse the decoded timeline.
  const idle = (actor: Rig) => actor.animations.find(({ name }) => name === 'idle')
  expect(idle(live(body))).toBe(idle(rig))

  const feet = ['frontFoot', 'backFoot'].map((bone, i) => ({
    index: rig.bones.findIndex((b) => b.name === bone),
    outline: race.bindings[i ? 'backFoot' : 'foot']!.outline!,
  }))
  for (const name of ['idle', 'walk', 'run', 'attackRifle']) {
    const clip = rig.animations.find((animation) => animation.name === name)!
    const pose = new Pose(rig)
    let low = Infinity
    for (let i = 0; i < 8; i++) {
      pose.reset(rig)
      pose.apply(rig, clip, (clip.duration * i) / 8, 1)
      pose.updateWorld(rig)
      for (const { index, outline } of feet) {
        const world = pose.world[index]!
        for (const [x, y] of outline)
          low = Math.min(low, world.ty + 160 * (world.b * x + world.d * y))
      }
    }
    // The work boots can reach under 4% of a standing human's height below the floor.
    expect.soft(Math.abs(low), name).toBeLessThan(12)
  }
})

it('makes only super mutants thicker than a human, more so as they change', () => {
  const arm = (state: string) =>
    RACES[`supermutant-male-${state}` as 'supermutant-male-mild'].bulk.upperArm!
  expect(arm('mild')).toBeGreaterThan(1)
  expect(arm('average')).toBeGreaterThan(arm('mild'))
  expect(arm('behemoth')).toBeGreaterThan(arm('average'))
  expect(RACES['ghoul-male-sane'].bulk).toEqual({})
})

function boots(rig: Rig, clip: string) {
  const pose = new Pose(rig)
  const animation = rig.animations.find(({ name }) => name === clip)!
  const feet = ['frontFoot', 'backFoot'].map((foot) => rig.slots.findIndex((s) => s.name === foot))
  return (frame: number) => {
    pose.reset(rig)
    pose.apply(rig, animation, (animation.duration * frame) / 12, 1)
    pose.updateWorld(rig)
    return feet.map((slot) => pose.worldVertices(rig, slot, pose.slotAttachment(rig, slot)!))
  }
}

// Only the final idle sample determines the four side ratios.
function idleSides(rig: Rig) {
  const sample = boots(rig, 'idle')
  return sample(11).flatMap((v) => [
    Math.hypot(v[6]! - v[0]!, v[7]! - v[1]!),
    Math.hypot(v[2]! - v[0]!, v[3]! - v[1]!),
  ])
}

it.each(RACE_IDS.filter((id) => RACES[id].bulk.shin))(
  '%s boots fit thicker legs and clear the floor',
  (body) => {
    const { bulk, sex } = RACES[body]
    const human = humanFor[sex]
    const lab = live(body, 'lab')
    for (const outfit of ['Vault33Suit_{sex}', 'lab', 'gambler']) {
      const mine = idleSides(outfit === 'lab' ? lab : live(body, outfit))
      const theirs = idleSides(live(human, outfit))
      for (const [i, side] of mine.entries())
        expect.soft(side / theirs[i]!, `${outfit} side ${i}`).toBeGreaterThan(bulk.shin! - 0.01)
    }

    const worn = ASSEMBLED.bindings[ASSEMBLED.wardrobe[`${human}-lab`]!]!
    for (const clip of ['walk', 'run']) {
      const sample = boots(lab, clip)
      let low = Infinity
      for (let i = 0; i < 12; i++) {
        for (const [foot, v] of sample(i).entries()) {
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
        }
      }
      // One unit is about a quarter of a pixel at the size dwellers have in a room.
      expect.soft(low, clip).toBeGreaterThan(-1)
    }
  }
)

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
