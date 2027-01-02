import { dwellerPadding, meleeFrameScale } from '@fallout/rigby2d/renderer'
import { resolveAnimation } from '@fallout/rigby2d/renderer'
import { petStrike, vaultPet } from '@/modules/pets/models/pet'
import { coats, PET_SPECIES, petMotion, petRig, petAttacks, petIdles } from '@fallout/rigby2d/pets'
import pets from '../../../../../packages/rigby2d/assets/pets/pets.json'
import { raiderAtlasPages, raiderBody, raiderRig } from '@/modules/dwellers/models/raiderRig'
import { invaderLookFor, raiderLookFor } from '@/core/utils/creatureAssets'
import { firearms, isStudyWeapon, muzzlePoint } from '@fallout/rigby2d/weapons'
import { cast, legendaryRig, clipSeconds } from '@fallout/rigby2d/cast'
import { describe, expect, it } from 'vite-plus/test'
import { hairDyes } from '@fallout/rigby2d/hair'
import { Pose, readSkeletonJson, writeSkeletonJson, type Skeleton } from '@fallout/rigby2d'
import {
  ASSEMBLED,
  ASSEMBLED_IDS,
  REGIONS,
  bakeActiveSkinAttachments,
  bodySex,
  createStudySkeleton,
  hairStyleChoices,
  headwearChoices,
  buildScale,
  isAssembledBody,
  outfitMaskRegion,
  stride,
} from '@fallout/rigby2d/dwellers'
import {
  controllerState,
  equipmentClip,
  flavorClips,
  isKickClip,
  sourceDuration,
  meleeContact,
  isMeleeAttack,
  sourceEvents,
  sourceRows,
  specialistFamilies,
  isSpecialistAttack,
  specialistContact,
  weaponKicks,
} from '@fallout/rigby2d/motion'

it('only offers headwear available on the selected preview rig', () => {
  expect(headwearChoices('engineer-female')).toHaveProperty('beanie')
  const hats = headwearChoices('ghoul-male-feral')
  expect(hats).toHaveProperty('cowboy_hat')
  expect(hats).not.toHaveProperty('beanie')
})

it('offers layered hair styles by sex and none for race rigs', () => {
  expect(Object.keys(hairStyleChoices('greaser-male'))).toEqual([
    'long',
    'ponytail',
    'bun',
    'braided',
    'dreadlocks',
  ])
  expect(Object.keys(hairStyleChoices('engineer-female'))).toEqual(['bun', 'braided', 'dreadlocks'])
  expect(hairStyleChoices('ghoul-male-feral')).toEqual({})
})

function positionsFinite(values: number[]) {
  expect(values.every((value) => Number.isFinite(value))).toBe(true)
}

// Only snapshots used for equality need arrays. Check every other frame in place.
function checkTransforms(pose: Pose, clip: string, frame: number, scale = 1, name = '') {
  for (const [index, { a, b, tx, ty }] of pose.world.entries()) {
    if (
      !Number.isFinite(a * scale) ||
      !Number.isFinite(b * scale) ||
      !Number.isFinite(tx * scale) ||
      !Number.isFinite(ty * scale)
    ) {
      throw new Error(`${name} ${clip} frame ${frame} has a non-finite transform at bone ${index}`)
    }
  }
}

// Building all lab clips dominates the study suite. Share only these read-only
// rigs; tests editing slots or skins build their own skeletons.
type StudyFixture = 'male' | 'female' | 'butch' | 'piper' | 'jericho'
const studyRigs = new Map<StudyFixture, Skeleton>()
function studyRig(body: StudyFixture) {
  if (!studyRigs.has(body)) studyRigs.set(body, createStudySkeleton(body))
  return studyRigs.get(body)!
}

function liftedFootTravel(skeleton: Skeleton, footName: string) {
  const walk = skeleton.animations.find((animation) => animation.name === 'walk')!
  const foot = skeleton.bones.findIndex((bone) => bone.name === footName)
  const pose = new Pose(skeleton)
  const samples = Array.from({ length: 21 }, (_, index) => {
    pose.reset(skeleton)
    pose.apply(skeleton, walk, (index / 20) * walk.duration, 1)
    pose.updateWorld(skeleton)
    return { x: pose.world[foot]!.tx, y: pose.world[foot]!.ty }
  })
  const meanY = samples.reduce((sum, sample) => sum + sample.y, 0) / samples.length
  return samples.slice(1).reduce((sum, sample, index) => {
    const previous = samples[index]!
    return sample.y > meanY && previous.y > meanY ? sum + (sample.x - previous.x) : sum
  }, 0)
}

describe('Rigby2D study integration', () => {
  it('reloads the three-quarter rig with playable animation and equipment skins', () => {
    const original = studyRig('male')
    const { skeleton } = readSkeletonJson(
      JSON.parse(JSON.stringify(writeSkeletonJson(original).json))
    )
    const pose = new Pose(skeleton)
    const walk = skeleton.animations.find((a) => a.name === 'walk')!
    pose.apply(skeleton, walk, 0.3, 1)
    pose.updateWorld(skeleton)
    const before = pose.world.map((m) => ({ ...m }))
    skeleton.skin = 'vault'
    const torso = skeleton.slots.findIndex((s) => s.name === 'torso')
    expect(pose.slotAttachment(skeleton, torso)?.image).toBe('vault-torso')
    skeleton.skin = 'wasteland'
    expect(pose.slotAttachment(skeleton, torso)?.image).toBe('wasteland-torso')
    expect(pose.world).toEqual(before)
    pose.reset(skeleton)
    pose.apply(skeleton, walk, 0.9, 1)
    pose.updateWorld(skeleton)
    expect(pose.world).not.toEqual(before)
    expect(pose.world.every((m) => Number.isFinite(m.tx) && Number.isFinite(m.ty))).toBe(true)
  })

  it('walks toward the right with both feet', () => {
    const skeleton = studyRig('male')
    expect(liftedFootTravel(skeleton, 'frontFoot')).toBeGreaterThan(0)
    expect(liftedFootTravel(skeleton, 'backFoot')).toBeGreaterThan(0)
  })

  it('builds a playable Amata rig', () => {
    const skeleton = studyRig('female')
    const pose = new Pose(skeleton)
    const walk = skeleton.animations.find((animation) => animation.name === 'walk')!
    pose.apply(skeleton, walk, 0.3, 1)
    pose.updateWorld(skeleton)
    expect(skeleton.skin).toBe('female-vault')
    expect(
      pose.world.every((matrix) => Number.isFinite(matrix.tx) && Number.isFinite(matrix.ty))
    ).toBe(true)
  })

  it('draws the female hips from the female atlas instead of the male pelvis', () => {
    const female = studyRig('female')
    expect(female.slots.some((slot) => slot.name === 'pelvis')).toBe(true)
    expect(REGIONS['female-vault-pelvis']).toBeDefined()
    expect(REGIONS['female-vault-pelvis']!.page).toBe('outfits.png')
    expect(REGIONS['female-vault-torso']!.page).toBe('outfits-female.png')
    const pose = new Pose(female)
    const pelvis = female.slots.findIndex((slot) => slot.name === 'pelvis')
    expect(pose.slotAttachment(female, pelvis)?.image).toBe('female-vault-pelvis')
    const male = studyRig('male')
    expect(male.slots.some((slot) => slot.name === 'pelvis')).toBe(true)
    expect(REGIONS['vault-pelvis']!.page).toBe('outfits.png')
  })

  it('gives the female equipment rig softer proportions and motion', () => {
    const skinAttachment = (body: 'male' | 'female', slot: string, name: string) => {
      const { json } = writeSkeletonJson(studyRig(body))
      const skins = json.skins as Array<{
        name: string
        attachments: Record<string, Record<string, { width?: number; height?: number }>>
      }>
      return skins.find((skin) => skin.name === 'default')!.attachments[slot]![name]!
    }
    const femaleHead = skinAttachment('female', 'head', 'head')
    const maleHead = skinAttachment('male', 'head', 'head')
    expect(femaleHead.width! * femaleHead.height!).toBeGreaterThan(
      maleHead.width! * maleHead.height!
    )

    const rest = (body: 'male' | 'female') => {
      const skeleton = studyRig(body)
      const pose = new Pose(skeleton)
      pose.reset(skeleton)
      pose.updateWorld(skeleton)
      const index = (name: string) => skeleton.bones.findIndex((bone) => bone.name === name)
      return {
        shoulder: Math.abs(pose.world[index('frontArm')]!.tx - pose.world[index('torso')]!.tx),
        hip: Math.abs(pose.world[index('frontThigh')]!.tx - pose.world[index('pelvis')]!.tx),
      }
    }
    expect(rest('female').shoulder).toBeLessThan(rest('male').shoulder * 0.9)
    expect(rest('female').hip).toBeGreaterThan(rest('male').hip * 1.1)

    const walkRange = (body: 'male' | 'female') => {
      const skeleton = studyRig(body)
      const pose = new Pose(skeleton)
      const walk = skeleton.animations.find((clip) => clip.name === 'walk')!
      const foot = skeleton.bones.findIndex((bone) => bone.name === 'frontFoot')
      const xs = Array.from({ length: 30 }, (_, i) => {
        pose.reset(skeleton)
        pose.apply(skeleton, walk, (i / 30) * walk.duration, 1)
        pose.updateWorld(skeleton)
        return pose.world[foot]!.tx
      })
      return Math.max(...xs) - Math.min(...xs)
    }
    expect(walkRange('female')).toBeLessThan(walkRange('male') * 0.75)

    const attack = studyRig('female')
    const attackPose = new Pose(attack)
    const attackClip = attack.animations.find((clip) => clip.name === 'attack')!
    const index = (name: string) => attack.bones.findIndex((bone) => bone.name === name)
    const handAt = (phase: number) => {
      attackPose.reset(attack)
      attackPose.apply(attack, attackClip, phase * attackClip.duration, 1)
      attackPose.updateWorld(attack)
      return {
        front: {
          x: attackPose.world[index('frontHand')]!.tx - attackPose.world[index('head')]!.tx,
          y: attackPose.world[index('frontHand')]!.ty - attackPose.world[index('head')]!.ty,
        },
        back: {
          y: attackPose.world[index('backHand')]!.ty - attackPose.world[index('head')]!.ty,
        },
      }
    }
    const guard = handAt(0)
    const jab = handAt(0.25)
    const recover = handAt(0.5)
    expect(guard.front.y).toBeLessThan(-80)
    expect(guard.back.y).toBeLessThan(-80)
    expect(jab.front.x).toBeGreaterThan(guard.front.x + 90)
    expect(jab.front.y).toBeGreaterThan(guard.front.y + 50)
    expect(recover.front.y).toBeLessThan(jab.front.y - 50)
    expect(jab.back.y).toBeLessThan(-80)
  })

  it('round-trips equipment attachments through the exported rig', () => {
    const original = createStudySkeleton('male')
    original.slots.find((slot) => slot.name === 'hat')!.attachment = 'fedora'
    original.slots.find((slot) => slot.name === 'weapon')!.attachment = 'rifle'
    const { skeleton } = readSkeletonJson(
      JSON.parse(JSON.stringify(writeSkeletonJson(original).json))
    )
    expect(skeleton.slots.find((slot) => slot.name === 'hat')?.attachment).toBe('fedora')
    expect(skeleton.slots.find((slot) => slot.name === 'weapon')?.attachment).toBe('rifle')
  })

  it('bakes the selected assembled skin into exported default attachments', () => {
    const original = createStudySkeleton('piper')
    const torso = original.slots.findIndex((slot) => slot.name === 'torso')
    const weapon = original.slots.findIndex((slot) => slot.name === 'weapon')
    original.slots[weapon]!.attachment = 'rifle'
    const expected = new Pose(original).slotAttachment(original, torso)!
    bakeActiveSkinAttachments(original)

    const { skeleton: exported } = readSkeletonJson(
      JSON.parse(JSON.stringify(writeSkeletonJson(original).json))
    )
    const pose = new Pose(exported)
    expect(exported.skin).toBeNull()
    expect(pose.slotAttachment(exported, torso)?.image).toBe(expected.image)
    expect(exported.slots[weapon]?.attachment).toBe('rifle')
    expect(exported.slots[weapon]?.attachments.length).toBe(
      original.slots[weapon]!.attachments.length
    )
  })

  it('fills the neck gap with a skin underlay behind the torso and head', () => {
    for (const [body, image] of [
      ['male', 'neck-male'],
      ['female', 'neck-female'],
      ['butch', 'neck-butch'],
    ] as const) {
      const skeleton = studyRig(body)
      const pose = new Pose(skeleton)
      const index = (name: string) => skeleton.slots.findIndex((slot) => slot.name === name)
      const neck = index('neck')
      expect(neck).toBeGreaterThan(-1)
      expect(neck).toBeLessThan(index('torso'))
      expect(neck).toBeLessThan(index('head'))
      expect(skeleton.bones[skeleton.slots[neck]!.bone]!.name).toBe('torso')
      expect(pose.slotAttachment(skeleton, neck)?.image).toBe(image)
      expect(REGIONS[image]?.page).toBe('necks.png')
    }
  })

  it('trims the jacket collar from Butch’s head and seats it with the other heads', () => {
    expect(REGIONS['head-butch']!.rect).toEqual([26, 6, 81, 88])
    const headOf = (body: 'male' | 'butch') => {
      const { json } = writeSkeletonJson(studyRig(body))
      const skins = json.skins as Array<{
        name: string
        attachments: Record<string, Record<string, { y?: number; height?: number }>>
      }>
      return skins.find((skin) => skin.name === 'default')!.attachments.head!.head!
    }
    const male = headOf('male')
    const butch = headOf('butch')
    expect(butch.height).toBe(102)
    expect(butch.y! + butch.height! / 2).toBeGreaterThanOrEqual(male.y! + male.height! / 2)
    expect(butch.y! - butch.height! / 2).toBeGreaterThan(male.y! - male.height! / 2)
  })

  it('mirrors the hat art and seats it lower on the shorter female head', () => {
    const hatsFor = (body: 'male' | 'female') => {
      const { json } = writeSkeletonJson(studyRig(body))
      const skins = json.skins as Array<{
        name: string
        attachments: Record<string, Record<string, { scaleX?: number; y?: number }>>
      }>
      return skins.find((skin) => skin.name === 'default')!.attachments.hat!
    }
    const maleHats = hatsFor('male')
    const femaleHats = hatsFor('female')
    expect(maleHats.fedora!.scaleX).toBe(-1)
    expect(maleHats.cowboy!.scaleX).toBe(-1)
    expect(femaleHats.fedora!.y).toBeLessThan(maleHats.fedora!.y!)
    expect(femaleHats.cowboy!.y).toBeLessThan(maleHats.cowboy!.y!)
  })

  it('uses the extracted Idle clip timing and breathing motion', () => {
    const skeleton = studyRig('male')
    const pose = new Pose(skeleton)
    const idle = skeleton.animations.find((animation) => animation.name === 'idle')!
    expect(idle.duration).toBeCloseTo(1.5667, 3)
    const positions = (time: number) => {
      pose.reset(skeleton)
      pose.apply(skeleton, idle, time, 1)
      pose.updateWorld(skeleton)
      return pose.world.flatMap(({ tx, ty }) => [tx, ty])
    }
    const start = positions(0)
    expect(positions(idle.duration / 2)).not.toEqual(start)
    positions(idle.duration).forEach((value, i) => expect(value).toBeCloseTo(start[i]!, 3))
  })

  it('uses source attack and weapon-specific locomotion clips', () => {
    const skeleton = studyRig('male')
    const pose = new Pose(skeleton)
    const names = [
      'idle',
      'walk',
      'attack',
      'idleGun',
      'walkGun',
      'attackGun',
      'idleRifle',
      'walkRifle',
      'attackRifle',
      'run',
      'runGun',
      'runRifle',
      'dance',
      'sit',
      'work',
      'hit',
      'talk',
    ]
    for (const name of names) {
      const animation = skeleton.animations.find((entry) => entry.name === name)
      expect(animation).toBeDefined()
      expect(animation!.duration).toBeCloseTo(
        sourceDuration('m', name as Parameters<typeof sourceDuration>[1]),
        4
      )
    }
    for (const sex of ['m', 'w'] as const) {
      for (const [weapon, state] of [
        ['sword', 'FightMelee'],
        ['bat', 'FightBaseball'],
        ['cleaver', 'FightButcher'],
        ['pipe', 'FightPoolCue'],
        ['pickaxe', 'FightPickAxe'],
        ['hydrant', 'FightFireHydrantBat'],
        ['knife', 'FightKitchenKnife'],
      ] as const) {
        const attack = equipmentClip('attack', weapon)
        expect(controllerState(sex, attack)?.state).toBe(state)
        if (!isMeleeAttack(attack)) throw new Error(attack)
        const contact = meleeContact(sex, attack)
        expect(contact).toBeGreaterThan(0)
        expect(contact).toBeLessThan(sourceDuration(sex, attack))
      }
    }
    expect(equipmentClip('walk', 'pistol')).toBe('walkGun')
    expect(equipmentClip('attack', 'rifle')).toBe('attackRifle')
    expect(equipmentClip('idle', 'none')).toBe('idle')
    expect(equipmentClip('run', 'none')).toBe('run')
    expect(equipmentClip('run', 'pistol')).toBe('runGun')
    expect(equipmentClip('run', 'rifle')).toBe('runRifle')
    expect(equipmentClip('dance', 'rifle')).toBe('dance')
    const unarmed = skeleton.animations.find((entry) => entry.name === 'walk')!
    const armed = skeleton.animations.find((entry) => entry.name === 'walkGun')!
    const arm = skeleton.bones.findIndex((bone) => bone.name === 'frontArm')
    pose.reset(skeleton)
    pose.apply(skeleton, unarmed, 0.3, 1)
    const unarmedArm = pose.local[arm]!.rotation
    pose.reset(skeleton)
    pose.apply(skeleton, armed, 0.3, 1)
    expect(pose.local[arm]!.rotation).not.toBeCloseTo(unarmedArm, 2)
    const walkEvents = sourceEvents('m', 'walk')
    expect(walkEvents.map((event) => event.objectRef)).toEqual([
      'AudioObjectEvent_DwellerWalk',
      'AudioObjectEvent_DwellerWalk',
    ])
    expect(controllerState('w', 'attack')?.state).toBe('FightFist')
  })
})

it('keeps source arms and legs on their matching screen sides', () => {
  const skeleton = studyRig('male')
  const pose = new Pose(skeleton)
  const index = (name: string) => skeleton.bones.findIndex((bone) => bone.name === name)
  expect(skeleton.bones[index('weapon')]!.parent).toBe(index('backHand'))
  const sample = (clip: string, time: number) => {
    pose.reset(skeleton)
    const animation = skeleton.animations.find((entry) => entry.name === clip)!
    pose.apply(skeleton, animation, time, 1)
    pose.updateWorld(skeleton)
    return {
      frontHand: pose.world[index('frontHand')]!.tx,
      backHand: pose.world[index('backHand')]!.tx,
      frontFoot: pose.world[index('frontFoot')]!.tx,
      backFoot: pose.world[index('backFoot')]!.tx,
    }
  }
  const gun = sample('attackGun', 0.3)
  expect(gun.backHand).toBeGreaterThan(gun.frontHand)
  const walk = sample('walk', 0)
  expect(walk.backFoot).toBeGreaterThan(walk.frontFoot)
})

it('retargets the official source walk onto both exportable Butch and male rigs', () => {
  const butch = writeSkeletonJson(studyRig('butch')).json
  const male = writeSkeletonJson(studyRig('male')).json
  expect(butch.animations).toEqual(male.animations)
  const { skeleton } = readSkeletonJson(butch)
  const walk = skeleton.animations.find((clip) => clip.name === 'walk')!
  expect(walk.duration).toBeCloseTo(sourceDuration('m', 'walk'), 4)
  const pose = new Pose(skeleton)
  const front = skeleton.bones.findIndex((bone) => bone.name === 'frontFoot')
  const back = skeleton.bones.findIndex((bone) => bone.name === 'backFoot')
  pose.reset(skeleton)
  pose.updateWorld(skeleton)
  const floor = pose.world[front]!.ty
  let lifted = 0
  for (let frame = 0; frame < 28; frame++) {
    pose.reset(skeleton)
    pose.apply(skeleton, walk, frame / 30, 1)
    pose.updateWorld(skeleton)
    const lowest = Math.min(pose.world[front]!.ty, pose.world[back]!.ty)
    expect(lowest).toBeCloseTo(floor, 2)
    if (pose.world[front]!.ty > floor + 1 || pose.world[back]!.ty > floor + 1) lifted++
  }
  expect(lifted).toBeGreaterThan(5)
  expect(stride).toBeGreaterThan(0)
})

it('returns to the Amata portrait pose after one exported stride', () => {
  const { skeleton } = readSkeletonJson(writeSkeletonJson(createStudySkeleton('female', true)).json)
  const walk = skeleton.animations.find((clip) => clip.name === 'walk')!
  const pose = new Pose(skeleton)
  const positions = (phase: number) => {
    pose.reset(skeleton)
    pose.apply(skeleton, walk, phase * walk.duration, 1)
    pose.updateWorld(skeleton)
    return pose.world.flatMap(({ tx, ty }) => [tx, ty])
  }
  const start = positions(0)
  expect(positions(0.5)).not.toEqual(start)
  const elbow = skeleton.bones.findIndex((bone) => bone.name === 'frontForearm')
  expect(pose.local[elbow]?.rotation ?? 0).toBeGreaterThan(12)
  positions(1).forEach((value, i) => expect(value).toBeCloseTo(start[i]!, 4))
})

it('keeps Amata’s unarmed attack on the portrait rig proportions', () => {
  const skeleton = createStudySkeleton('female', true)
  const attack = skeleton.animations.find((clip) => clip.name === 'attack')!
  expect(attack.duration).toBeCloseTo(sourceDuration('w', 'attack'), 4)
  const pose = new Pose(skeleton)
  const joint = (name: string) => pose.world[skeleton.bones.findIndex((b) => b.name === name)]!
  const sample = (phase: number) => {
    pose.reset(skeleton)
    pose.apply(skeleton, attack, phase * attack.duration, 1)
    pose.updateWorld(skeleton)
    return {
      values: pose.world.flatMap(({ tx, ty }) => [tx, ty]),
      head: { ...joint('head') },
      hand: { ...joint('frontHand') },
      pelvis: { ...joint('pelvis') },
    }
  }
  const start = sample(0)
  expect(sample(0.25).values).not.toEqual(start.values)
  expect(sample(0.5).values).not.toEqual(sample(0.25).values)
  positionsFinite(sample(0.75).values)
  const punch = sample(0.2)
  expect(punch.pelvis.tx).toBeGreaterThan(start.pelvis.tx + 10)
  expect(punch.hand.tx).toBeGreaterThan(punch.head.tx + 30)
  const handSlot = skeleton.slots.findIndex((slot) => slot.name === 'frontHand')
  expect(pose.slotAttachment(skeleton, handSlot)?.image).toBe('fist')
  for (let i = 0; i <= 24; i++) {
    const frame = sample(i / 24)
    expect(frame.hand.ty).toBeLessThan(frame.head.ty)
  }
  const { skeleton: exported } = readSkeletonJson(
    JSON.parse(JSON.stringify(writeSkeletonJson(skeleton).json))
  )
  expect(exported.animations.some((clip) => clip.name === 'attack')).toBe(true)
})

it('keeps the equipment attack fists clear of the face on male and female clips', () => {
  for (const [body, sex] of [
    ['male', 'm'],
    ['female', 'w'],
  ] as const) {
    const skeleton = studyRig(body)
    const attack = skeleton.animations.find((clip) => clip.name === 'attack')!
    expect(attack.duration).toBeCloseTo(sourceDuration(sex, 'attack'), 4)
    const pose = new Pose(skeleton)
    const joint = (name: string) => pose.world[skeleton.bones.findIndex((b) => b.name === name)]!
    const handSlot = skeleton.slots.findIndex((slot) => slot.name === 'frontHand')
    for (let i = 0; i <= 40; i++) {
      pose.reset(skeleton)
      pose.apply(skeleton, attack, (i / 40) * attack.duration, 1)
      pose.updateWorld(skeleton)
      const head = joint('head')
      const hand = joint('frontHand')
      expect(pose.slotAttachment(skeleton, handSlot)?.image).toBe('fist')
      expect(hand.tx > head.tx + 45 || hand.ty < head.ty - 5).toBe(true)
    }
  }
  expect(sourceDuration('w', 'attack')).not.toBe(sourceDuration('m', 'attack'))
})

it('keeps both feet planted while Amata breathes in idle', () => {
  const skeleton = createStudySkeleton('female', true)
  const idle = skeleton.animations.find((clip) => clip.name === 'idle')!
  const pose = new Pose(skeleton)
  const joint = (name: string) => pose.world[skeleton.bones.findIndex((b) => b.name === name)]!
  const sample = (time: number) => {
    pose.reset(skeleton)
    pose.apply(skeleton, idle, time, 1)
    pose.updateWorld(skeleton)
    return { feet: [{ ...joint('frontFoot') }, { ...joint('backFoot') }], head: joint('head').tx }
  }
  const rest = sample(0)
  const breath = sample(idle.duration / 2)
  expect(breath.feet).toEqual(rest.feet)
  expect(breath.head).not.toBeCloseTo(rest.head)
})

it('exports Lucy with Amata’s exact animation tracks and her own attachments', () => {
  const amata = writeSkeletonJson(createStudySkeleton('female', true)).json
  const lucy = writeSkeletonJson(createStudySkeleton('lucy', true)).json
  expect(lucy.animations).toEqual(amata.animations)
  expect(lucy.bones).toEqual(amata.bones)
  const { skeleton } = readSkeletonJson(lucy)
  const pose = new Pose(skeleton)
  for (const [index, slot] of skeleton.slots.entries()) {
    expect(pose.slotAttachment(skeleton, index)?.image).toBe('lucy-' + slot.name)
    expect(REGIONS['lucy-' + slot.name]?.page).toBe('lucy-walk.png')
  }
})

it('weights long coat hems to the legs instead of a rigid torso', () => {
  for (const index of [4, 35]) {
    const skeleton = legendaryRig(index)
    const pose = new Pose(skeleton)
    const chest = skeleton.slots.findIndex((slot) => slot.name === 'chest')
    const attachment = pose.slotAttachment(skeleton, chest)
    expect(attachment?.weights).toBeTruthy()
    const vertices = attachment!.weights!
    let legWeight = 0
    for (const vertex of vertices) {
      expect(vertex.reduce((sum, weight) => sum + weight.weight, 0)).toBeCloseTo(1, 3)
      legWeight += vertex
        .filter((weight) => ['nearLeg', 'farLeg'].includes(skeleton.bones[weight.bone]!.name))
        .reduce((sum, weight) => sum + weight.weight, 0)
    }
    expect(legWeight).toBeGreaterThan(10)
  }
})

it('maps the legendary arm cells to their matching source sides', () => {
  const index = cast.findIndex((actor) => actor.name === 'Red')
  const skeleton = legendaryRig(index)
  const pose = new Pose(skeleton)
  const run = skeleton.animations.find((clip) => clip.name === 'run')!
  pose.reset(skeleton)
  pose.apply(skeleton, run, 0, 1)
  pose.updateWorld(skeleton)
  const bone = (name: string) => pose.world[skeleton.bones.findIndex((b) => b.name === name)]!
  const angle = (from: string, to: string) => {
    const a = bone(from)
    const b = bone(to)
    return (Math.atan2(b.tx - a.tx, -(b.ty - a.ty)) * 180) / Math.PI
  }
  const row = sourceRows('w', 'run')[0]!
  expect(angle('nearArm', 'nearElbow')).toBeCloseTo(row[12]!, 1)
  expect(angle('farArm', 'farElbow')).toBeCloseTo(row[7]!, 1)
})

it('swings legendary arms opposite their paired legs during walk', () => {
  for (const name of ['Red', 'Maximus']) {
    const skeleton = legendaryRig(cast.findIndex((actor) => actor.name === name))
    const pose = new Pose(skeleton)
    const walk = skeleton.animations.find((clip) => clip.name === 'walk')!
    const index = (boneName: string) => skeleton.bones.findIndex((bone) => bone.name === boneName)
    const angle = (from: string, to: string) => {
      const a = pose.world[index(from)]!
      const b = pose.world[index(to)]!
      return (Math.atan2(b.tx - a.tx, -(b.ty - a.ty)) * 180) / Math.PI
    }
    const samples = Array.from({ length: Math.round(walk.duration * 30) }, () => ({
      arms: [] as number[],
      legs: [] as number[],
    }))
    for (let i = 0; i < samples.length; i++) {
      pose.reset(skeleton)
      pose.apply(skeleton, walk, i / 30, 1)
      pose.updateWorld(skeleton)
      for (const side of ['near', 'far']) {
        samples[i]!.arms.push(angle(side + 'Arm', side + 'Elbow'))
        samples[i]!.legs.push(angle(side + 'Leg', side + 'Knee'))
      }
    }
    for (let side = 0; side < 2; side++) {
      const arms = samples.map((sample) => sample.arms[side]!)
      const legs = samples.map((sample) => sample.legs[side]!)
      const mean = (values: number[]) =>
        values.reduce((sum, value) => sum + value, 0) / values.length
      const meanArm = mean(arms)
      const meanLeg = mean(legs)
      let numerator = 0
      let armSpread = 0
      let legSpread = 0
      for (let i = 0; i < arms.length; i++) {
        const arm = arms[i]! - meanArm
        const leg = legs[i]! - meanLeg
        numerator += arm * leg
        armSpread += arm * arm
        legSpread += leg * leg
      }
      expect(numerator / Math.sqrt(armSpread * legSpread)).toBeLessThan(-0.5)
    }
  }
})

it('exports the full looping source clip set with atlas coverage for the entire cast', () => {
  expect(cast).toHaveLength(53)
  expect(new Set(cast.map(({ name }) => name)).size).toBe(cast.length)
  for (const [index] of cast.entries()) {
    const { skeleton, warnings } = readSkeletonJson(writeSkeletonJson(legendaryRig(index)).json)
    expect(warnings).toEqual([])
    const pose = new Pose(skeleton)
    for (const [slot] of skeleton.slots.entries()) {
      const image = pose.slotAttachment(skeleton, slot)!.image
      expect(REGIONS[image]?.page).toBe('cast.webp')
    }
    for (const clip of [
      'idle',
      'walk',
      'run',
      'attack',
      'dance',
      'sit',
      'work',
      'hit',
      'talk',
    ] as const) {
      const animation = skeleton.animations.find((a) => a.name === clip)!
      expect(animation.duration).toBeCloseTo(clipSeconds(index, clip))
      const sample = (phase: number) => {
        pose.reset(skeleton)
        pose.apply(skeleton, animation, animation.duration * phase, 1)
        pose.updateWorld(skeleton)
      }
      const positions = (phase: number) => {
        sample(phase)
        return pose.world.flatMap((m) => [m.a, m.b, m.tx, m.ty].map((v) => Math.round(v * 100)))
      }
      const start = positions(0)
      expect(positions(1)).toEqual(start)
      expect(positions(0.25)).not.toEqual(start)
      const frames = animation.duration * 30
      for (let i = 0; i < frames; i++) {
        sample(i / frames)
        checkTransforms(pose, clip, i, 100, cast[index]!.name)
      }
    }
  }
})

it('unwraps arm angles across 180 degrees in the work loop', () => {
  const rigs: Array<[Skeleton, string[]]> = (['male', 'female', 'butch'] as const).map((body) => [
    studyRig(body),
    ['frontArm', 'frontForearm'],
  ])
  for (const name of ['Red', 'Maximus']) {
    rigs.push([
      legendaryRig(cast.findIndex((actor) => actor.name === name)),
      ['nearArm', 'farArm', 'nearElbow', 'farElbow'],
    ])
  }
  for (const [skeleton, boneNames] of rigs) {
    const work = skeleton.animations.find((animation) => animation.name === 'work')!
    const pose = new Pose(skeleton)
    const bones = boneNames.map((name) => skeleton.bones.findIndex((bone) => bone.name === name))
    const previous = new Map<number, number>()
    const deltas: number[] = []
    for (let i = 0; i <= Math.round(work.duration * 30); i++) {
      pose.reset(skeleton)
      pose.apply(skeleton, work, i / 30, 1)
      for (const bone of bones) {
        const rotation = pose.local[bone]!.rotation
        if (previous.has(bone)) deltas.push(Math.abs(rotation - previous.get(bone)!))
        previous.set(bone, rotation)
      }
    }
    expect(deltas.length).toBeGreaterThan(0)
    expect(Math.max(...deltas)).toBeLessThan(120)
  }
})

it('keeps weapon reactions, combo variants and armed locomotion in live rigs', () => {
  const rig = createStudySkeleton('piper', false, undefined, undefined, 'live')
  const names = rig.animations.map((animation) => animation.name)
  expect(names).toEqual(
    expect.arrayContaining([
      'attackCleaver3',
      'attackBat3',
      'attackPipe3',
      'attackPickaxe3',
      'hitCleaver',
      'hitBat',
      'hitPipe',
      'hitPickaxe',
      'hitKnife',
      'hitHydrant',
      'hitFatMan',
      'hitFlamer',
      'hitGatlin',
      'hitMinigun',
      'hitMissile',
      'hitInstitutePistol',
      'hitInstituteRifle',
      'hitJunkJet',
      'hitPlasmaThrower',
      'idlePickaxe',
      'walkPickaxe',
      'runPickaxe',
      'walkKnife',
      'runHydrant',
      'idleFist',
      'idleNoWeapon',
      'kickBigGun',
      'kickFatMan',
      'kickFlamer',
      'kickGatlin',
      'kickMinigun',
      'kickMissile',
      'kickRifle',
      'kickInstitutePistol',
      'kickInstituteRifle',
      'kickJunkJet',
      'kickPlasmaThrower',
      'workGeneral',
      'workChecking02',
      'workThings',
      'walkUnhappy',
    ])
  )
})

it.each(['piper', 'jericho'] as const)(
  'keeps weapon kick clips timed inside their source duration for %s',
  (body) => {
    const sex = bodySex(body)
    for (const clip of weaponKicks) {
      expect(isKickClip(clip)).toBe(true)
      expect(controllerState(sex, clip)).toBeDefined()
      const contact = meleeContact(sex, clip)
      expect(contact).toBeGreaterThan(0)
      expect(contact).toBeLessThan(sourceDuration(sex, clip))
    }
    expect(weaponKicks).toHaveLength(11)
    expect(isKickClip('kick')).toBe(true)
  }
)

it('extracts streamed mysterious and Nuka truck motion as opt-in lab clips', () => {
  const lab = studyRig('piper')
  const flavor = createStudySkeleton('piper', false, undefined, undefined, 'lab', undefined, true)
  const live = createStudySkeleton('piper', false, undefined, undefined, 'live')
  expect(flavorClips).toHaveLength(10)
  for (const clip of flavorClips) {
    expect(lab.animations.some((animation) => animation.name === clip)).toBe(false)
    expect(live.animations.some((animation) => animation.name === clip)).toBe(false)
    const rows = sourceRows('m', clip)
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((row) => row.every(Number.isFinite))).toBe(true)
    const animation = flavor.animations.find((entry) => entry.name === clip)
    expect(animation).toBeDefined()
    expect(animation!.duration).toBeCloseTo(sourceDuration('m', clip), 4)
    expect(controllerState('m', clip)).toBeUndefined()
  }
  expect(sourceRows('m', 'mysteriousIdle')).toEqual(sourceRows('w', 'mysteriousIdle'))
  for (const clip of ['nukaTruckComing', 'nukaTruckIdle', 'nukaTruckLeaving']) {
    const xs = sourceRows('m', clip).map((row) => row[0])
    expect(Math.max(...xs.map(Math.abs))).toBeLessThan(100)
  }
  const pose = new Pose(flavor)
  for (const clip of ['mysteriousWalk', 'nukaTruckIdle'] as const) {
    const animation = flavor.animations.find((entry) => entry.name === clip)!
    pose.reset(flavor)
    pose.apply(flavor, animation, animation.duration * 0.3, 1)
    pose.updateWorld(flavor)
    expect(
      pose.world.every((matrix) => Number.isFinite(matrix.tx) && Number.isFinite(matrix.ty))
    ).toBe(true)
  }
})

it('falls back to an available attack or idle on limited rigs', () => {
  const robot = createStudySkeleton('snip-snip')
  for (const walk of ['walkHappy', 'walkPoisoned', 'walkCrippled']) {
    expect(resolveAnimation(robot.animations, walk)?.name).toBe('walk')
  }
  expect(resolveAnimation(robot.animations, 'workChemistry')?.name).toBe('work')
  expect(resolveAnimation(robot.animations, 'attackBat')?.name).toBe('attack')
  expect(resolveAnimation(robot.animations, 'kick')?.name).toBe('attack')
  expect(resolveAnimation(robot.animations, 'hitMelee')?.name).toBe('hit')
  expect(resolveAnimation(robot.animations, 'cower')?.name).toBe('idle')
  expect(resolveAnimation(robot.animations, 'idleBat')?.name).toBe('idle')
})

it.each(['piper', 'jericho'] as const)(
  'holds every fallen pose on the final frame for %s',
  (body) => {
    const rig = studyRig(body)
    const pose = new Pose(rig)
    const torso = rig.bones.findIndex((bone) => bone.name === 'torso')
    for (const name of ['dead', 'dead2', 'dead3', 'dead4']) {
      const animation = rig.animations.find((entry) => entry.name === name)!
      const lean = (time: number) => {
        pose.reset(rig)
        pose.apply(rig, animation, time, 1)
        pose.updateWorld(rig)
        return pose.world[torso]!.d
      }
      expect(Math.abs(lean(animation.duration))).toBeLessThan(0.25)
      expect(lean(animation.duration)).toBeCloseTo(lean(animation.duration - 1 / 30), 3)
    }
  }
)

it.each(['piper', 'jericho'] as const)('keeps the kicking foot raised at impact for %s', (body) => {
  const rig = studyRig(body)
  const pose = new Pose(rig)
  const kick = rig.animations.find((entry) => entry.name === 'kick')!
  pose.reset(rig)
  pose.apply(rig, kick, meleeContact(bodySex(body), 'kick'), 1)
  pose.updateWorld(rig)
  const height = (name: string) => pose.world[rig.bones.findIndex((bone) => bone.name === name)]!.ty
  expect(height('backFoot') - height('frontFoot')).toBeGreaterThan(25)
})

it.each(['piper', 'jericho'] as const)(
  'keeps raised weapons clear of the face while moving for %s',
  (body) => {
    const rig = studyRig(body)
    const pose = new Pose(rig)
    const weapon = rig.bones.findIndex((bone) => bone.name === 'weapon')
    for (const clip of [
      'walkBat',
      'runBat',
      'runSword',
      'walkPipe',
      'runPipe',
      'walkPickaxe',
      'runPickaxe',
      'walkHydrant',
      'runHydrant',
    ]) {
      const animation = rig.animations.find((entry) => entry.name === clip)!
      for (let time = 0; time < animation.duration; time += 1 / 30) {
        pose.reset(rig)
        pose.apply(rig, animation, time, 1)
        pose.updateWorld(rig)
        expect(pose.world[weapon]!.c).toBeGreaterThanOrEqual(0)
      }
    }
  }
)

it.each(['piper', 'jericho'] as const)('points melee weapons forward at impact for %s', (body) => {
  const rig = studyRig(body)
  const pose = new Pose(rig)
  const weapon = rig.bones.findIndex((bone) => bone.name === 'weapon')
  for (const clip of [
    'attackBat',
    'attackCleaver',
    'attackPipe',
    'attackSword',
    'attackCleaver2',
    'attackKnife2',
  ] as const) {
    const animation = rig.animations.find((entry) => entry.name === clip)!
    pose.reset(rig)
    pose.apply(rig, animation, meleeContact(bodySex(body), clip), 1)
    pose.updateWorld(rig)
    // The vertical sprite extends along the weapon bone's positive Y axis.
    expect(pose.world[weapon]!.c).toBeGreaterThan(0.9)
  }
})

it('keeps exported rifles level and both fists on the stock through each clip', () => {
  for (const body of ['male', 'female', 'butch'] as const) {
    const { skeleton } = readSkeletonJson(writeSkeletonJson(studyRig(body)).json)
    const pose = new Pose(skeleton)
    const bone = (name: string) => pose.world[skeleton.bones.findIndex((b) => b.name === name)]!
    for (const animation of skeleton.animations.filter(
      (a) => a.name.endsWith('Rifle') && !a.name.startsWith('hit')
    )) {
      for (let frame = 0; frame < animation.duration * 30; frame++) {
        pose.reset(skeleton)
        pose.apply(skeleton, animation, frame / 30, 1)
        pose.updateWorld(skeleton)
        const rifle = bone('weapon')
        expect(rifle.b).toBeCloseTo(0, 3)
        for (const [side, offset] of [
          ['front', -54],
          ['back', 0],
        ] as const) {
          const hand = bone(side + 'Hand')
          expect(pose.attachment[skeleton.slots.findIndex((s) => s.name === side + 'Hand')]).toBe(
            'fist'
          )
          expect(
            Math.hypot(hand.tx - 10 * hand.c - rifle.tx - offset, hand.ty - 10 * hand.d - rifle.ty)
          ).toBeLessThan(2)
        }
      }
    }
  }
})

it('publishes every assembled modular character part inside the shared atlas', () => {
  const assembled = ASSEMBLED_IDS.map((id) => ASSEMBLED.characters[id].name)
  // The legacy cast sheet keeps its original 52 portraits; newer presets are modular only.
  expect(assembled).toEqual(
    expect.arrayContaining(cast.filter((a) => a.profile !== 'r').map((a) => a.name))
  )
  for (const id of ASSEMBLED_IDS) {
    const rects = new Set<string>()
    const character = ASSEMBLED.characters[id]
    expect(isAssembledBody(id)).toBe(true)
    expect(bodySex(id)).toBe(character.sex === 'female' ? 'w' : 'm')
    expect(Object.keys(character.parts).sort()).toEqual(Object.keys(character.bindings).sort())
    for (const [part, binding] of Object.entries(character.bindings)) {
      expect(binding.uv.length).toBe(binding.xy.length)
      expect(binding.uv.every((n) => n >= 0 && n <= 1)).toBe(true)
      positionsFinite(binding.xy)
      const rect = character.parts[part]
      expect(rect, `${id}:${part}`).toBeDefined()
      expect(rect![0]).toBeGreaterThanOrEqual(0)
      expect(rect![1]).toBeGreaterThanOrEqual(0)
      expect(rect![0] + rect![2]).toBeLessThanOrEqual(ASSEMBLED.width)
      expect(rect![1] + rect![3]).toBeLessThanOrEqual(ASSEMBLED.height)
      const key = rect!.join(',')
      expect(rects.has(key), `${id}:${part} shares rect ${key}`).toBe(false)
      rects.add(key)
      expect(REGIONS[`${id}-${part}`]).toEqual({
        page: 'characters.webp',
        rect: rect!,
      })
    }
  }
  expect(ASSEMBLED.characters.maximus.parts.pelvis).toBeDefined()
  expect(ASSEMBLED.characters.piper.parts.extras).toBeDefined()
  expect(ASSEMBLED.characters.stephanie.parts.extras).toBeUndefined()
  expect(ASSEMBLED.characters.piper.helmet).toBe('Female/helmets/piper_hat.png')
  expect(ASSEMBLED.characters.piper.extras).toBe(2)
  expect(ASSEMBLED.characters.maximus.skinParts).toEqual(['backForearm', 'forearm'])
  expect(ASSEMBLED.characters.stephanie.faceMask).toBe('Female/faceMasks/eyepatch_Stephanie.png')
  expect(ASSEMBLED.characters.desdemona.extras).toBe(2)
  expect(ASSEMBLED.characters.red.outfit).toBe('Female/outfits/handyman.png')
})

it('includes the nine extracted legendary presets outside the legacy cast sheet', () => {
  const names = [
    'Cait',
    'Ghoul King',
    'Hank (New Vegas)',
    'Liam Binet',
    'Lucy (New Vegas)',
    'Orion Moreno',
    'Overseer Claff',
    'The Ghoul (New Vegas)',
    'Zeke',
  ]
  expect(ASSEMBLED_IDS).toHaveLength(112)
  for (const name of names) {
    const id = ASSEMBLED_IDS.find((entry) => ASSEMBLED.characters[entry].name === name)
    if (!id) throw new Error(`Missing assembled character ${name}`)
    const character = ASSEMBLED.characters[id]
    expect(character.preset).toMatch(/^L_/)
    expect(character.parts.torso).toBeDefined()
    expect(character.parts.head).toBeDefined()
  }
})

it('includes the twenty extracted generic presets', () => {
  const names = [
    'Rex Chessman',
    'Heywood Yalaff',
    'Laurel Divinitus',
    'Tina Wrenchley',
    'Max Throttle',
    'Carlos the Great',
    'Galahad Swingsalot',
    'Martha Dewey',
    'Brandy Valentino',
    'Akira Katana',
    'Tenderloin Fauntleroy',
    'Ameritus Jones',
    'Prospero Leonard',
    'Oscar Blood',
    'Vera Majors',
    'Frank Blitzer',
    'Danielle Hart',
    'Rock Hardscrabble',
    'Shamus Rumple',
    'Andre Grande',
  ]
  for (const name of names) {
    const id = ASSEMBLED_IDS.find((entry) => ASSEMBLED.characters[entry].name === name)
    if (!id) throw new Error(`Missing assembled generic ${name}`)
    const character = ASSEMBLED.characters[id]
    expect(character.preset).not.toMatch(/^L_/)
    expect(character.parts.torso).toBeDefined()
    expect(character.parts.head).toBeDefined()
  }
})

it('includes the twenty-seven extracted quest presets', () => {
  const names = [
    'Angry Old Woman',
    'Blue Guy',
    'Bounty Hunter',
    'Crazy Old Man',
    'Dweller Retiree Woman',
    'Experiment Lady',
    'Experiment Man',
    'Ghoul Scavenger',
    'Grumpy Old Man',
    'Dr. Jackall and Mr. Grind',
    'Melancholic Old Woman',
    'Ghoul Salesperson',
    'X2 Square',
    'Covenant Leader',
    'Elder Maxson',
    'Olive Rosenfeld',
    'Paranoiac',
    'Victoria Watts',
    'Wyatt',
    'Mr. Manager',
    'NCR Lady Ranger',
    'NCR Lady Ranger 2',
    'NCR Man Ranger',
    'NCR Man Ranger 2',
    'Slavey McSlavesalot',
    'NVB Slave 02',
    'NVB Slave 03',
  ]
  for (const name of names) {
    const id = ASSEMBLED_IDS.find((entry) => ASSEMBLED.characters[entry].name === name)
    if (!id) throw new Error(`Missing assembled quest preset ${name}`)
    const character = ASSEMBLED.characters[id]
    expect(character.preset).toMatch(/^Q_/)
    expect(character.parts.torso).toBeDefined()
    expect(character.parts.head).toBeDefined()
  }
})

it('includes child and teen recipes built from the APK child costume and faces', () => {
  for (const [id, sex] of [
    ['child-male', 'male'],
    ['child-female', 'female'],
    ['teen-male', 'male'],
    ['teen-female', 'female'],
  ] as const) {
    const character = ASSEMBLED.characters[id]
    expect(isAssembledBody(id)).toBe(true)
    expect(character.sex).toBe(sex)
    expect(character.outfit).toBe(`${sex === 'male' ? 'Male' : 'Female'}/outfits/child_costume.png`)
    expect(character.preset).toBeNull()
    expect(character.parts.head).toBeDefined()
    expect(character.parts.torso).toBeDefined()
    for (const expression of ['smile', 'normal', 'angry', 'sad', 'kiss']) {
      expect(REGIONS[`${id}-faces-${expression}`]?.page).toBe('faces.webp')
    }
    const rig = createStudySkeleton(id, false, undefined, undefined, 'live')
    expect(rig.animations.map((animation) => animation.name)).toEqual(
      expect.arrayContaining(['idle', 'walk', 'attack', 'incidentChildRun'])
    )
  }
})

it.each(ASSEMBLED_IDS)('wires %s to the shared equipment skeleton and source clips', (id) => {
  const character = ASSEMBLED.characters[id]
  const skeleton = createStudySkeleton(id)
  expect(skeleton.skin).toBe(id)
  const { json, warnings } = writeSkeletonJson(skeleton)
  expect(warnings).toEqual([])
  type Patch = { path: string; vertices: number[]; uvs: number[] }
  const skins = json.skins as Array<{
    name: string
    attachments: Record<string, Record<string, Patch>>
  }>
  const skin = skins.find((entry) => entry.name === id)!
  const defaults = skins.find((entry) => entry.name === 'default')!.attachments
  expect(skin.attachments.torso!.part!.path).toBe(`${id}-torso`)
  const head = defaults.head!.head!
  expect(head.path).toBe(`${id}-head`)
  // The head quad faces right: increasing U moves left in joint space.
  expect(head.vertices[0]!).toBeGreaterThan(head.vertices[6]!)
  expect(head.uvs[0]!).toBeLessThan(head.uvs[6]!)
  const order = skeleton.slots.map((slot) => slot.name)
  for (const side of ['back', 'front']) {
    const hand = skin.attachments[`${side}Hand`]!
    const front = side === 'front'
    expect(order.indexOf(`${side}Forearm`)).toBeGreaterThan(order.indexOf(`${side}Hand`))
    for (const [pose, part] of [
      ['open', front ? 'hand' : 'backHand'],
      ['fist', front ? 'fist' : 'backFist'],
    ] as const) {
      const art = hand[pose]!
      expect(art.path).toBe(`${id}-${part}`)
      expect(character.bindings[part]!.bone).toBe(front ? 'L_Hand' : 'R_Hand')
      expect(art.uvs).toEqual(character.bindings[part]!.uv)
      const y = art.vertices.filter((_, i) => i % 2)
      expect(Math.max(...y)).toBeGreaterThan(0)
      expect(Math.min(...y)).toBeLessThan(-20)
    }
    expect(hand.open!.vertices).toEqual(hand.fist!.vertices)
  }
  expect(order.filter((slot) => slot.toLowerCase().endsWith('extras'))).toHaveLength(
    character.extras
  )
  expect(skin.attachments.pelvis?.part?.path).toBe(
    character.sex === 'male' ? `${id}-pelvis` : undefined
  )

  const roundTrip = readSkeletonJson(JSON.parse(JSON.stringify(json)))
  expect(roundTrip.warnings).toEqual([])
  roundTrip.skeleton.skin = id
  const pose = new Pose(roundTrip.skeleton)
  pose.reset(roundTrip.skeleton)
  pose.updateWorld(roundTrip.skeleton)
  for (const [index, slot] of roundTrip.skeleton.slots.entries()) {
    const image = pose.slotAttachment(roundTrip.skeleton, index)?.image
    if (!image) continue
    expect(REGIONS[image]?.page, `${id}:${slot.name}:${image}`).toBe('characters.webp')
  }
  const walk = roundTrip.skeleton.animations.find((clip) => clip.name === 'walk')!
  const attack = roundTrip.skeleton.animations.find((clip) => clip.name === 'attack')!
  const sample = (animation: typeof walk, phase: number) => {
    pose.reset(roundTrip.skeleton)
    pose.apply(roundTrip.skeleton, animation, animation.duration * phase, 1)
    pose.updateWorld(roundTrip.skeleton)
  }
  const positions = (animation: typeof walk, phase: number) => {
    sample(animation, phase)
    return pose.world.flatMap((m) => [m.a, m.b, m.tx, m.ty])
  }
  expect(positions(walk, 0.25)).not.toEqual(positions(walk, 0))
  expect(positions(attack, 0.5)).not.toEqual(positions(attack, 0))
  for (const animation of roundTrip.skeleton.animations) {
    expect(animation.duration).toBeGreaterThan(0)
    for (let i = 0; i < 6; i++) {
      sample(animation, i / 6)
      checkTransforms(pose, animation.name, i)
    }
  }
})

it('layers Piper’s pocket panels over the thighs and under the belt', () => {
  const skeleton = studyRig('piper')
  const order = skeleton.slots.map((slot) => slot.name)
  expect(order.indexOf('extras')).toBeGreaterThan(order.indexOf('frontThigh'))
  expect(order.indexOf('extras')).toBeLessThan(order.indexOf('torso'))
  expect(order.indexOf('backExtras')).toBeGreaterThan(order.indexOf('frontThigh'))
  expect(order.indexOf('backExtras')).toBeLessThan(order.indexOf('torso'))
  const panels = ASSEMBLED.characters.piper.bindings
  expect(panels.extras!.bone).toBe('L_Skirt')
  expect(panels.backExtras!.bone).toBe('R_Skirt')
  expect(panels.extras!.xy[4]!).toBeLessThan(panels.backExtras!.xy[4]!)
})

it('matches Piper’s prefab hip spacing and walking arm swing', () => {
  const skeleton = studyRig('piper')
  const pose = new Pose(skeleton)
  const joint = (name: string) =>
    pose.world[skeleton.bones.findIndex((bone) => bone.name === name)]!
  pose.reset(skeleton)
  pose.updateWorld(skeleton)
  const idle = skeleton.animations.find((animation) => animation.name === 'idle')!
  pose.apply(skeleton, idle, 0, 1)
  pose.updateWorld(skeleton)
  const spread = joint('backThigh').tx - joint('frontThigh').tx
  expect(spread / joint('pelvis').ty).toBeCloseTo((10.51 + 14.75) / 125.59, 4)
  const walk = skeleton.animations.find((animation) => animation.name === 'walk')!
  for (const [i, row] of sourceRows('w', 'walk').entries()) {
    pose.reset(skeleton)
    pose.apply(skeleton, walk, i / 30, 1)
    pose.updateWorld(skeleton)
    const a = joint('frontForearm')
    const b = joint('frontHand')
    expect((Math.atan2(b.tx - a.tx, a.ty - b.ty) * 180) / Math.PI).toBeCloseTo(row[13]!, 2)
  }
})

it.each(ASSEMBLED_IDS)(
  'keeps %s leg overlap, layer order and distinct front/back mesh regions',
  (id) => {
    const rig = createStudySkeleton(id, false, undefined, undefined, 'setup')
    const order = rig.slots.map((s) => s.name)
    const pose = new Pose(rig)
    pose.reset(rig)
    const { bindings } = ASSEMBLED.characters[id]
    for (const side of ['front', 'back']) {
      const thigh = bindings[side === 'front' ? 'thigh' : 'backThigh']!
      const shin = bindings[side === 'front' ? 'shin' : 'backShin']!
      expect(thigh.uv).toHaveLength(8)
      expect(shin.uv).toHaveLength(8)
      expect(Math.min(...thigh.xy.filter((_, i) => i % 2))).toBeLessThan(-1)
      expect(Math.max(...shin.xy.filter((_, i) => i % 2))).toBeGreaterThan(0)
      expect(order.indexOf(side + 'Thigh')).toBeGreaterThan(order.indexOf(side + 'Shin'))
      expect(order.indexOf(side + 'Shin')).toBeGreaterThan(order.indexOf(side + 'Foot'))
    }
    for (const joint of ['Arm', 'Forearm', 'Hand', 'Thigh', 'Shin', 'Foot']) {
      const paths = ['front', 'back'].map((side) => {
        const part = pose.slotAttachment(rig, order.indexOf(side + joint))!
        expect(part.type).toBe('mesh')
        return part.image
      })
      expect(paths[0]).not.toBe(paths[1])
    }
  }
)

it.each(['piper', 'maximus'] as const)(
  'softens vertical travel on %s without changing the stride clock',
  (body) => {
    const rig = createStudySkeleton(body)
    const pose = new Pose(rig)
    const pelvis = rig.bones.findIndex((b) => b.name === 'pelvis')
    const original = createStudySkeleton(body, false, {
      originalStride: true,
      outfit: 'original',
      expression: 'smile',
      headwear: 'none',
    })
    const raw = new Pose(original)
    const feet = ['frontFoot', 'backFoot'].map((name) =>
      rig.bones.findIndex((b) => b.name === name)
    )
    for (const clip of ['walk', 'walkGun', 'walkRifle', 'run', 'runGun', 'runRifle'] as const) {
      const rows = sourceRows(bodySex(body), clip)
      const anim = rig.animations.find((a) => a.name === clip)!
      expect(anim.duration).toBeCloseTo(rows.length / 30, 4)
      const reference = original.animations.find((a) => a.name === clip)!
      const baseline: number[] = []
      const heights = rows.map((_, i) => {
        raw.reset(original)
        raw.apply(original, reference, i / 30, 1)
        raw.updateWorld(original)
        baseline.push(raw.world[pelvis]!.ty)
        pose.reset(rig)
        pose.apply(rig, anim, i / 30, 1)
        pose.updateWorld(rig)
        for (const foot of feet) {
          expect(pose.world[foot]!.tx).toBeCloseTo(raw.world[foot]!.tx, 2)
          expect(pose.world[foot]!.a).toBeCloseTo(raw.world[foot]!.a, 3)
          expect(pose.world[foot]!.b).toBeCloseTo(raw.world[foot]!.b, 3)
        }
        return pose.world[pelvis]!.ty
      })
      const range = Math.max(...heights) - Math.min(...heights)
      const originalRange = Math.max(...baseline) - Math.min(...baseline)
      expect(range).toBeGreaterThan(0)
      expect(range).toBeCloseTo(originalRange / 2, 3)
    }
  }
)

it('builds the pregnant outfit for every female rig and keeps it off male rigs', () => {
  expect(ASSEMBLED.outfits.pregnant).toBe('Pregnant')
  const female = ASSEMBLED_IDS.filter((id) => ASSEMBLED.characters[id].sex === 'female')
  for (const id of female) {
    expect(ASSEMBLED.wardrobe[`${id}-pregnant`]).toBeDefined()
  }
  for (const id of ASSEMBLED_IDS.filter((entry) => ASSEMBLED.characters[entry].sex === 'male')) {
    expect(ASSEMBLED.wardrobe[`${id}-pregnant`]).toBeUndefined()
  }
  const rig = createStudySkeleton('piper', false, {
    outfit: 'pregnant',
    expression: 'smile',
    headwear: 'original',
  })
  const pose = new Pose(rig)
  pose.reset(rig)
  const image = (name: string) =>
    pose.slotAttachment(
      rig,
      rig.slots.findIndex((slot) => slot.name === name)
    )?.image
  expect(image('headwear')).toBe('piper-faces-none')
  expect(image('torso')).toBe('piper-pregnant-torso')
  expect(image('head')).toBe('piper-faces-smile')
  expect(REGIONS['piper-pregnant-torso']?.page).toBe('outfits-female.webp')
})

it('reconstructs the Woman idle joints sampled from the prefab at t=0', () => {
  const rig = studyRig('piper')
  const pose = new Pose(rig)
  pose.reset(rig)
  pose.apply(
    rig,
    rig.animations.find((a) => a.name === 'idle')!,
    0,
    1
  )
  pose.updateWorld(rig)
  const joint = (name: string) => pose.world[rig.bones.findIndex((b) => b.name === name)]!
  const pelvis = joint('pelvis')
  const scale = pelvis.ty / 125.59
  for (const [name, x, y] of [
    ['head', -1.19, 196.66],
    ['frontArm', -23.53, 181.49],
    ['backArm', 12.03, 177.38],
    ['frontHand', -37.04, 120.63],
    ['backHand', 26.45, 121.45],
    ['frontFoot', -22.13, 13.81],
    ['backFoot', 0.51, 17.37],
  ] as const) {
    expect((joint(name).tx - pelvis.tx) / scale).toBeCloseTo(x - 2.16, 1)
    expect(joint(name).ty / scale).toBeCloseTo(y, 1)
  }
})

it.each(ASSEMBLED_IDS)(
  'exports every outfit and expression layers for %s',
  { timeout: 15000 },
  (body) => {
    for (const hat of Object.keys(ASSEMBLED.headwear)) {
      expect(REGIONS[`${body}-faces-${hat}`]?.page).toBe('faces.webp')
    }
    for (const outfit of Object.keys(ASSEMBLED.outfits)) {
      if (!Object.hasOwn(ASSEMBLED.wardrobe, `${body}-${outfit}`)) continue
      const rig = createStudySkeleton(
        body,
        false,
        {
          outfit,
          expression: 'angry',
          headwear: 'military_cap',
        },
        undefined,
        'setup'
      )
      // Clip round-trips are covered once per body above.
      expect(rig.animations).toHaveLength(0)
      const { json, warnings } = writeSkeletonJson(rig)
      expect(warnings).toEqual([])
      const { skeleton } = readSkeletonJson(json)
      skeleton.skin = body
      const pose = new Pose(skeleton)
      pose.reset(skeleton)
      const clothesPage = bodySex(body) === 'w' ? 'outfits-female.webp' : 'outfits.webp'
      const images: Record<string, string> = {}
      for (const [index, slot] of skeleton.slots.entries()) {
        const path = pose.slotAttachment(skeleton, index)?.image
        if (!path) continue
        images[slot.name] = path
        const expected =
          slot.name === 'head' || slot.name === 'headwear' ? 'faces.webp' : clothesPage
        const page = REGIONS[path]?.page
        if (page !== expected)
          throw new Error(`${outfit} ${slot.name}: ${path} on ${page}, expected ${expected}`)
      }
      expect(images).toMatchObject({
        head: `${body}-faces-angry`,
        headwear: outfit === 'pregnant' ? `${body}-faces-none` : `${body}-faces-military_cap`,
        torso: `${body}-${outfit}-torso`,
        backHand: `${body}-${outfit}-backHand`,
      })
    }
  }
)

it('keeps equipped headwear above dyed hair on live rigs', () => {
  const rig = createStudySkeleton(
    'greaser-male',
    false,
    { outfit: 'original', expression: 'smile', headwear: 'combat_armor', hair: 'none' },
    undefined,
    'live',
    'red'
  )
  const pose = new Pose(rig)
  pose.reset(rig)
  const headwear = rig.slots.findIndex((slot) => slot.name === 'headwear')
  expect(pose.slotAttachment(rig, headwear)?.image).toBe('greaser-male-faces-combat_armor')
})

it.each(['piper', 'jericho'] as const)(
  'has playable specialist motions and timed attack markers for %s',
  (body) => {
    const sex = bodySex(body)
    const rig = studyRig(body)
    const live = createStudySkeleton(body, false, undefined, undefined, 'live')
    for (const family of specialistFamilies) {
      for (const action of ['attack', 'idle', 'walk', 'run'] as const) {
        const clip = equipmentClip(action, 'none', family)
        expect(clip).toBe(family === 'BigGun' && action === 'walk' ? 'walkRifle' : action + family)
        expect(controllerState(sex, clip)).toBeDefined()
        expect(rig.animations.find((animation) => animation.name === clip)?.duration).toBeCloseTo(
          sourceDuration(sex, clip),
          4
        )
        expect(isMeleeAttack(clip)).toBe(false)
        if (isSpecialistAttack(clip)) {
          const contact = specialistContact(sex, clip)
          expect(contact).toBeGreaterThan(0)
          expect(contact).toBeLessThan(sourceDuration(sex, clip))
          if (['BigGun', 'FatMan', 'PlasmaThrower'].includes(family)) continue
          const volley = live.animations.find((animation) => animation.name === clip)!
          expect(volley.duration).toBeGreaterThan(contact)
          expect(volley.duration).toBeLessThanOrEqual(0.71)
        } else {
          const equippedStride = action !== 'idle' && !['BigGun', 'PlasmaThrower'].includes(family)
          expect(live.animations.some((animation) => animation.name === clip)).toBe(
            equippedStride || clip === 'walkRifle'
          )
        }
      }
    }
  }
)

it.each(['piper', 'jericho'] as const)(
  'keeps the Fat Man support hand on the rail for %s',
  (body) => {
    const rig = studyRig(body)
    const pose = new Pose(rig)
    const index = (name: string) => rig.bones.findIndex((b) => b.name === name)
    for (const name of ['walkFatMan', 'runFatMan', 'attackFatMan']) {
      const clip = rig.animations.find((a) => a.name === name)!
      pose.reset(rig)
      pose.apply(rig, clip, 0, 1)
      pose.updateWorld(rig)
      expect(
        Math.abs(pose.world[index('frontHand')]!.ty - pose.world[index('weapon')]!.ty)
      ).toBeLessThan(14)
    }
  }
)

it('keeps the Fat Man trigger behind the muzzle and excludes the spare mini-nuke', () => {
  const rig = studyRig('piper')
  const { json } = writeSkeletonJson(rig)
  const skin = (
    json as {
      skins: { attachments: { weapon: { fatMan: { uvs: number[]; vertices: number[] } } } }[]
    }
  ).skins[0].attachments
  const [x, y, width, height] = firearms.fatMan.rect
  expect([x, y, width, height]).toEqual([107, 181, 350, 141])
  const { uvs, vertices } = skin.weapon.fatMan
  // The trigger is on the low-U end. The actor faces right before scene mirroring.
  expect(vertices[0]).toBeLessThan(vertices[2])
  const muzzle = muzzlePoint('fatMan', { a: 1, b: 0, c: 0, d: 1, tx: 0, ty: 0 })
  expect(muzzle.x).toBe(vertices[2])
  for (let i = 0; i < uvs.length; i += 2) {
    expect(x + uvs[i] * width < 355 || y + uvs[i + 1] * height < 277).toBe(true)
  }
})

it.each(Object.entries(firearms))(
  'round-trips %s with its sprite and grip-specific clips',
  (id, gun) => {
    if (!isStudyWeapon(id)) throw new Error(id)
    // Attachment serialization needs no animation tracks. The clip mapping is checked below.
    const original = createStudySkeleton('piper', false, undefined, undefined, 'setup')
    original.slots.find((s) => s.name === 'weapon')!.attachment = id
    const { skeleton } = readSkeletonJson(writeSkeletonJson(original).json)
    const pose = new Pose(skeleton)
    pose.reset(skeleton)
    const slot = skeleton.slots.findIndex((s) => s.name === 'weapon')
    expect(pose.slotAttachment(skeleton, slot)?.image).toBe(id)
    expect(REGIONS[id]?.page).toBe('weapons.png')
    const [x, y, w, h] = gun.rect
    expect(x + w).toBeLessThanOrEqual(1776)
    expect(y + h).toBeLessThanOrEqual(1740)
    const suffix = ['laserPistol', 'institutePistol', 'alienBlaster'].includes(id)
      ? 'InstitutePistol'
      : id === 'laserRifle'
        ? 'InstituteRifle'
        : gun.grip === 'pistol'
          ? 'Gun'
          : gun.grip === 'rifle'
            ? 'Rifle'
            : id[0].toUpperCase() + id.slice(1)
    for (const clip of ['idle', 'walk', 'run', 'attack'] as const) {
      expect(equipmentClip(clip, id)).toBe(clip + suffix)
    }
  }
)

it.each(PET_SPECIES)('round-trips every %s coat and source motion', (species) => {
  const sources = new Set<string>()
  const expectedCoats = {
    cat: 19,
    dog: 22,
    macaw: 3,
    'mini-deathclaw': 1,
    rollerbrain: 1,
    drone: 1,
  }[species]
  expect(coats[species]).toHaveLength(expectedCoats)
  expect(coats[species].every(Boolean)).toBe(true)
  const expectedAnimations = Object.keys(pets[species].clips)
    .filter((key) => !key.endsWith('_floppy'))
    .sort((a, b) => a.localeCompare(b))
  for (const [coat, label] of coats[species].entries()) {
    expect(label).toBeTruthy()
    const look = { species, coat }
    const { json, warnings } = writeSkeletonJson(petRig(look))
    expect(warnings).toEqual([])
    const rig = readSkeletonJson(json)
    expect(rig.warnings).toEqual([])
    const { skeleton } = rig
    expect(skeleton.bones).toHaveLength(pets[species].bones.length + 1)
    const pose = new Pose(skeleton)
    pose.reset(skeleton)
    const path = pose.slotAttachment(skeleton, 0)!.image!
    expect(path).toBe(`${species}-${coat}`)
    expect(REGIONS[path]!.page).toBe('pets.webp')
    expect(skeleton.animations.map((a) => a.name).sort((a, b) => a.localeCompare(b))).toEqual(
      expectedAnimations
    )
    for (const anim of skeleton.animations) {
      const motion = petMotion(look, anim.name)
      sources.add(motion.source)
      expect(anim.duration).toBeCloseTo(motion.frames / 30, 4)
      const sample = (phase: number) => {
        pose.reset(skeleton)
        pose.apply(skeleton, anim, anim.duration * phase, 1)
        pose.updateWorld(skeleton)
        const points = pose.world.flatMap((b) => [b.tx, b.ty, b.a, b.b])
        positionsFinite(points)
        return points
      }
      expect(sample(0.35)).not.toEqual(sample(0))
    }
  }
  const expectedSources = new Set(Object.values(pets[species].clips).map((clip) => clip.source))
  expect([...sources].sort((a, b) => a.localeCompare(b))).toEqual(
    [...expectedSources].sort((a, b) => a.localeCompare(b))
  )
  expect(petIdles(species).length).toBeGreaterThan(0)
  expect(petAttacks(species).length).toBeGreaterThan(0)
  if (species !== 'mini-deathclaw') {
    petAttacks(species).forEach((clip, index) => {
      const strike = petStrike(species, index)!
      expect(strike.clip).toBe(clip)
      expect(strike.contact).toBeGreaterThan(0)
      expect(strike.contact * 30).toBeLessThan(petMotion({ species, coat: 0 }, clip).frames)
    })
  }
})

it('matches named companions by catalog artwork and breed aliases', () => {
  expect(
    vaultPet({ name: 'Rex', image_url: '/static/pet_images/FOS%20German%20Shepherd.png?rev=1' })
  ).toEqual({ species: 'dog', coat: 12 })
  expect(vaultPet({ name: 'Stubbs', image_url: null })).toEqual({ species: 'cat', coat: 9 })
  expect(vaultPet({ name: 'CX404' })).toEqual({ species: 'dog', coat: 8 })
  expect(vaultPet({ name: 'Vault-Tec Parrot' })).toEqual({ species: 'macaw', coat: 0 })
  expect(vaultPet({ name: 'Baby Deathclaw' })).toEqual({ species: 'mini-deathclaw', coat: 0 })
  expect(vaultPet({ name: 'Rollerbrain' })).toEqual({ species: 'rollerbrain', coat: 0 })
  expect(vaultPet({ name: 'Alien Drone' })).toEqual({ species: 'drone', coat: 0 })
  expect(vaultPet({ name: 'Mr. Pebbles' })).toEqual({ species: 'cat', coat: 12 })
  expect(vaultPet({ name: 'Pongo' })).toEqual({ species: 'dog', coat: 10 })
  expect(vaultPet({ name: 'Pirate parrot' })).toEqual({ species: 'macaw', coat: 2 })
  expect(vaultPet({ name: 'Trained parrot' })).toEqual({ species: 'macaw', coat: 1 })
  expect(vaultPet({ name: 'Yao Guai Cub' })).toBeUndefined()
  expect(
    vaultPet({ name: 'Unknown', image_url: '/static/pet_images/FOS Yao Guai Cub.webp' })
  ).toBeUndefined()
})

it('maps every extracted breed label to its own species and coat', () => {
  for (const species of PET_SPECIES) {
    for (const [coat, label] of coats[species].entries()) {
      if (label === 'Default') continue
      expect(vaultPet({ name: label, image_url: null })).toEqual({ species, coat })
    }
  }
})

it('dresses Brick in the clean-shaven auburn cut of his raid card', () => {
  const rig = raiderRig(raiderLookFor('brick'))
  const image = (name: string) => rig.slots.findIndex((slot) => slot.name === name)
  expect(new Pose(rig).slotAttachment(rig, image('headwear'))?.image).toBe('harkness-dye-brown')
  expect(image('features')).toBe(-1)
  expect(raiderAtlasPages(raiderLookFor('brick'))).toContain('brown.webp')
})

it('uses the pink mohawk for Jinx', () => {
  const rig = raiderRig(raiderLookFor('jinx'))
  const hair = rig.slots.findIndex((slot) => slot.name === 'hair')
  expect(new Pose(rig).slotAttachment(rig, hair)?.image).toBe('female-mohawk')
})

it.each(['sable', 'rook', 'jinx', 'gristle', 'brick', 'cutter'] as const)(
  'builds the %s raider rig with raider outfit, weapon and special clip',
  (variant) => {
    const look = raiderLookFor(variant)
    const rig = raiderRig(look)
    const body = raiderBody(variant)
    const pose = new Pose(rig)
    pose.reset(rig)
    const image = (name: string) =>
      pose.slotAttachment(
        rig,
        rig.slots.findIndex((slot) => slot.name === name)
      )?.image
    const torso = image('torso')!
    expect(torso).toBe(`${body}-raider-torso`)
    expect(REGIONS[torso]?.page).toBe(
      bodySex(body) === 'w' ? 'outfits-female.webp' : 'outfits.webp'
    )
    expect(image('head')).toBe(`${body}-faces-angry`)
    expect(REGIONS[image('head')!]?.page).toBe('faces.webp')
    expect(rig.slots.find((slot) => slot.name === 'weapon')?.attachment).toBe(
      {
        sable: 'shotgun',
        rook: 'sword',
        jinx: 'rifle',
        gristle: 'bat',
        brick: 'pipe',
        cutter: 'cleaver',
      }[variant]
    )
    const names = rig.animations.map((animation) => animation.name)
    for (const name of ['idle', 'walk', 'attack', 'attackGun', 'attackRifle', 'hit', 'special'])
      expect(names).toContain(name)
    const special = rig.animations.find((animation) => animation.name === 'special')!
    expect(special.duration).toBeCloseTo(sourceDuration(bodySex(body), 'special'), 4)
    expect(rig.skin).toBe(body)
    const { json, warnings } = writeSkeletonJson(rig)
    expect(warnings).toEqual([])
    const { skeleton } = readSkeletonJson(json)
    skeleton.skin = body
    const pages = raiderAtlasPages(look)
    expect(pages.includes('raider-hair.webp')).toBe(variant === 'jinx')
    expect(pages).toContain('faces.webp')
    expect(pages).toContain(bodySex(body) === 'w' ? 'outfits-female.webp' : 'outfits.webp')
    expect(pages).toContain('weapons.png')
    pose.reset(rig)
    pose.apply(rig, special, special.duration / 2, 1)
    pose.updateWorld(rig)
    positionsFinite(pose.world.flatMap((matrix) => [matrix.tx, matrix.ty, matrix.a, matrix.b]))
  }
)

it.each([
  [0, 'institutePistol'],
  [1, 'laserRifle'],
] as const)('sends in the same bare synth with an Institute gun (slot %i)', (seed, gun) => {
  const look = invaderLookFor('synth', seed)!
  const rig = raiderRig(look)
  const pose = new Pose(rig)
  pose.reset(rig)
  const image = (name: string) =>
    pose.slotAttachment(
      rig,
      rig.slots.findIndex((slot) => slot.name === name)
    )?.image
  expect(image('weapon')).toBe(gun)
  expect(image('head')).toBe('synth-raider-faces-normal')
  expect(REGIONS[image('torso')!]?.page).toBe('race-synth.webp')
  expect(image('hair')).toBeUndefined()
  expect(raiderAtlasPages(look)).toEqual(['race-synth.webp', 'weapons.png'])
})

it('uses distinct assembled bodies for every raider variant', () => {
  expect(
    new Set(
      ['sable', 'rook', 'jinx', 'gristle', 'brick', 'cutter'].map((name) =>
        raiderBody(name as never)
      )
    ).size
  ).toBe(6)
})

it.each(['gristle', 'rook', 'brick', 'cutter'] as const)(
  'fits the full %s swing and overhead entrance inside the live canvas',
  (variant) => {
    const rig = raiderRig(raiderLookFor(variant))
    const pose = new Pose(rig)
    const slot = rig.slots.findIndex((s) => s.name === 'weapon')
    const weapon = rig.slots[slot].attachment!
    const extent = 390 * meleeFrameScale(weapon)
    const family = weapon.charAt(0).toUpperCase() + weapon.slice(1)
    for (const name of ['special', 'idle' + family, 'attack' + family, 'hitMelee']) {
      const clip = rig.animations.find((a) => a.name === name)!
      let top = 0,
        edge = 0
      for (let i = 0; i <= Math.ceil(clip.duration * 30); i++) {
        pose.reset(rig)
        pose.apply(rig, clip, i / 30, 1)
        pose.updateWorld(rig)
        for (const [x, y] of pose.quads(rig).find((q) => q.slot === slot)!.positions) {
          top = Math.max(y, top)
          edge = Math.max(edge, Math.abs(x))
        }
      }
      expect(top + 10).toBeLessThan(extent)
      expect(edge).toBeLessThan(extent / 2)
    }
  }
)

it.each(['violet', 'aurora', 'black', 'blonde', 'brunette', 'brown', 'gray', 'red'] as const)(
  'keeps Piper’s %s hair on the headwear layer across expressions',
  (dye) => {
    const rig = createStudySkeleton('piper', false, undefined, undefined, 'live', dye)
    const pose = new Pose(rig)
    pose.reset(rig)
    const head = rig.slots.findIndex((slot) => slot.name === 'head')
    const hair = rig.slots.findIndex((slot) => slot.name === 'headwear')
    pose.attachment[hair] = 'original'
    for (const emotion of ['smile', 'angry']) {
      pose.attachment[head] = emotion
      expect(pose.slotAttachment(rig, head)?.image).toBe('piper-faces-' + emotion)
      expect(pose.slotAttachment(rig, hair)?.image).toBe('piper-dye-' + dye)
    }
    expect(REGIONS['piper-dye-' + dye].page).toBe(dye + '.webp')
  }
)

it.each([
  ['butch-modular', 'violet', 12],
  ['king-male', 'black', 12],
  ['sports-fan-male', 'gray', 12, 'Vault33Suit_{sex}'],
  ['cleric-male', 'red', 12],
  ['king-male', undefined, 0],
  ['butch-modular', undefined, 12],
  ['piper', 'aurora', 0],
  ['paladin', undefined, 12],
  ['dr.-henry', undefined, 12],
  ['paladin-danse', undefined, 0],
] as const)(
  'aligns the live hairline for %s (%s) without shifting the jaw',
  (body, dye, lift, outfit) => {
    const look = outfit
      ? { outfit, headwear: 'none', hair: 'none', expression: 'normal' }
      : undefined
    const rig = createStudySkeleton(body, false, look, undefined, 'live', dye)
    rig.animations.length = 0
    const { json } = writeSkeletonJson(rig)
    const skins = json.skins as Array<{
      name: string
      attachments: Record<string, Record<string, { vertices: number[] }>>
    }>
    const slots = skins.find((skin) => skin.name === 'default')!.attachments
    const hair = slots.headwear!.original!.vertices
    const face = slots.head!.normal!.vertices
    expect(hair.slice(0, 8).map((v, i) => Math.round(v - face[i]!))).toEqual([
      0,
      0,
      0,
      lift,
      0,
      lift,
      0,
      0,
    ])
  }
)

it.each(['male', 'female'] as const)('keeps hair under every %s helmet', (sex) => {
  const wearers = ASSEMBLED_IDS.filter((id) => ASSEMBLED.characters[id].sex === sex)
  // Identical layers share a rectangle. Open helmets retain glasses and beards.
  const layers = (hat: string, ids = wearers) =>
    new Set(ids.map((id) => REGIONS[`${id}-faces-${hat}`].rect.join(',')))
  for (const [key, label] of Object.entries(ASSEMBLED.headwear)) {
    if (!label.endsWith('helmet')) continue
    const open = ['combat_armor', 'military', 'VaultSecurityOutfit_{sex}_helmet'].includes(key)
    const ids = open ? wearers.filter((id) => !ASSEMBLED.characters[id].faceMask) : wearers
    expect(layers(key, ids).size).toBe(1)
  }
  expect(layers('none').size).toBeGreaterThan(1)
  expect(layers('cowboy_hat').size).toBeGreaterThan(1)
})

it('shares the original sealed power helmet across hairstyles', () => {
  expect(REGIONS['sarah-lyons-faces-original'].rect).toEqual(
    REGIONS['star-paladin-cross-faces-original'].rect
  )
})
it('keeps independent jewelry and exposed ink above the correct bones through a rig export', () => {
  const look = {
    expression: 'smile',
    headwear: 'none',
    outfit: 'combat_armor',
    earrings: 'drop',
    septum: 'ring',
    lip: 'labret',
    tattoo: 'rose',
  }
  const rig = createStudySkeleton('bittercup', false, look)
  bakeActiveSkinAttachments(rig)
  const { skeleton } = readSkeletonJson(JSON.parse(JSON.stringify(writeSkeletonJson(rig).json)))
  const pose = new Pose(skeleton)
  const slot = (name: string) => skeleton.slots.findIndex((s) => s.name === name)
  expect(slot('earrings')).toBeLessThan(slot('headwear'))
  for (const [name, anchor, image] of [
    ['earrings', 'head', 'drop'],
    ['septum', 'head', 'ring'],
    ['lip', 'head', 'labret'],
    ['frontArmInk', 'frontArm', 'rose-upperArm'],
    ['frontForearmInk', 'frontForearm', 'rose-forearm'],
  ] as const) {
    expect(slot(name)).toBeGreaterThan(slot(anchor))
    expect(skeleton.slots[slot(name)].bone).toBe(skeleton.slots[slot(anchor)].bone)
    expect(pose.slotAttachment(skeleton, slot(name))?.image).toBe(image)
    expect(REGIONS[image].page).toBe('adornments.svg')
  }
  const covered = createStudySkeleton('bittercup', false, { ...look, outfit: 'lab', lip: 'none' })
  expect(covered.slots.some((s) => s.name.endsWith('Ink') || s.name === 'lip')).toBe(false)
  expect(covered.slots.some((s) => s.name === 'septum')).toBe(true)
})

it.each([
  ['bittercup', 'smile', 46, 'labret'],
  ['maximus', 'smile', 38, 'bites'],
  ['bittercup', 'kiss', 44, 'bites'],
  ['maximus', 'angry', 35, 'labret'],
] as const)('centers %s’s %s lip jewelry under the mouth', (body, expression, center, lip) => {
  const rig = createStudySkeleton(body, false, {
    outfit: 'original',
    headwear: 'none',
    expression,
    lip,
  })
  const { json } = writeSkeletonJson(rig)
  const skins = json.skins as Array<{
    name: string
    attachments: Record<string, Record<string, { x: number }>>
  }>
  const metal = skins.find((s) => s.name === 'default')!.attachments.lip.metal
  const { xy } = ASSEMBLED.characters[body].bindings.head
  const width = REGIONS[body + '-faces-' + expression].rect[2]
  const pixel = ((metal.x / 160 - xy[2]) * width) / (xy[4] - xy[2])
  expect(Math.abs(pixel - center)).toBeLessThan(1)
})

it('packs hair for both head shapes and keeps legendary facial features separate', () => {
  for (const [id, member] of Object.entries(ASSEMBLED.characters)) {
    for (const cut of ['mohawk', 'spikes', 'flat']) {
      const region = REGIONS[member.sex + '-' + cut]
      expect(region.page).toBe('raider-hair.webp')
      expect(region.rect.slice(2)).toEqual(REGIONS[id + '-faces-smile'].rect.slice(2))
    }
    expect(Boolean(REGIONS['features-' + id])).toBe(Boolean(member.faceMask))
  }
  const look = { outfit: 'raider', headwear: 'none', expression: 'smile', hair: 'mohawk' }
  const rig = createStudySkeleton('three-dog', false, look)
  const pose = new Pose(rig)
  const image = (name: string) =>
    pose.slotAttachment(
      rig,
      rig.slots.findIndex((s) => s.name === name)
    )?.image
  expect(image('hair')).toBe('male-mohawk')
  expect(image('features')).toBe('features-three-dog')
  expect(rig.slots.some((s) => s.name === 'headwear')).toBe(false)
  const bearded = createStudySkeleton('maximus', false, { ...look, hair: 'bearded' })
  const index = bearded.slots.findIndex((s) => s.name === 'features')
  expect(new Pose(bearded).slotAttachment(bearded, index)?.image).toBe('male-beard')
})

it('maps the free-form build trait onto bounded body-width factors', () => {
  expect(buildScale(undefined)).toBe(1)
  expect(buildScale('average')).toBe(1)
  expect(buildScale('slim')).toBeLessThan(1)
  expect(buildScale('lean')).toBe(buildScale('slim'))
  expect(buildScale('athletic')).toBeCloseTo(0.98)
  expect(buildScale('muscular')).toBeGreaterThan(1)
  expect(buildScale('broad')).toBe(buildScale('muscular'))
  expect(buildScale('stocky')).toBeGreaterThan(buildScale('muscular'))
  expect(buildScale('overweight')).toBeGreaterThan(buildScale('stocky'))
  expect(buildScale('unknown')).toBe(1)
})

it.each(['male', 'female'] as const)(
  'packages every saved face detail for the %s head crop',
  (sex) => {
    for (const key of Object.keys(ASSEMBLED.faceDetails)) {
      expect(REGIONS[`face-detail-${sex}-${key}`]?.page).toBe('face-details.webp')
    }
  }
)

it('places face details below headwear and above the base head layer', () => {
  const rig = createStudySkeleton('engineer-female', false, {
    outfit: 'original',
    headwear: 'none',
    expression: 'smile',
    faceDetails: ['glitter', 'scar'],
  })
  const order = rig.slots.map((slot) => slot.name)
  expect(order.indexOf('head')).toBeLessThan(order.indexOf('faceDetail0'))
  expect(order.indexOf('faceDetail0')).toBeLessThan(order.indexOf('faceDetail1'))
  expect(order.indexOf('faceDetail1')).toBeLessThan(order.indexOf('headwear'))
})

it.each([
  ['male', ['long', 'ponytail', 'bun', 'braided', 'dreadlocks']],
  ['female', ['bun', 'braided', 'dreadlocks']],
] as const)('packages every layered hair style for the %s head crop', (sex, styles) => {
  for (const style of styles) {
    for (const dye of hairDyes)
      expect(REGIONS[`hair-style-${sex}-${style}-dye-${dye}`]?.page).toBe(`${dye}.webp`)
    expect(ASSEMBLED.hairStyles[style]).toBeTruthy()
  }
})

it('renders a layered hair style on the headwear slot with its saved dye color', () => {
  const look = {
    expression: 'normal',
    headwear: 'none',
    outfit: 'original',
    hair: 'none',
    hairStyle: 'dreadlocks',
  }
  const rig = createStudySkeleton('engineer-female', false, look, undefined, 'live', 'blonde')
  const pose = new Pose(rig)
  pose.reset(rig)
  const head = rig.slots.findIndex((slot) => slot.name === 'head')
  const headwear = rig.slots.findIndex((slot) => slot.name === 'headwear')
  expect(pose.slotAttachment(rig, headwear)?.image).toBe('hair-style-female-dreadlocks-dye-blonde')
  pose.attachment[head] = 'angry'
  expect(pose.slotAttachment(rig, headwear)?.image).toBe('hair-style-female-dreadlocks-dye-blonde')

  const hatted = createStudySkeleton(
    'engineer-female',
    false,
    { ...look, headwear: 'beanie' },
    undefined,
    'live',
    'blonde'
  )
  const hatPose = new Pose(hatted)
  hatPose.reset(hatted)
  const hat = hatted.slots.findIndex((slot) => slot.name === 'headwear')
  expect(hatPose.slotAttachment(hatted, hat)?.image).toBe('engineer-female-faces-beanie')
})

it('ships all remaining APK piece classes: tools, helmet masks and outfit coloring masks', () => {
  expect(Object.keys(ASSEMBLED.tools)).toHaveLength(90)
  expect(new Set(Object.values(ASSEMBLED.tools).map((tool) => tool.path)).size).toBe(88)
  for (const [key, tool] of Object.entries(ASSEMBLED.tools)) {
    expect(tool.label).toBeTruthy()
    expect(tool.path).toMatch(/^Tools\//)
    expect(REGIONS[`tool-${key}`]).toMatchObject({ page: 'tools.webp', rect: tool.rect })
  }
  expect(Object.keys(ASSEMBLED.outfitMasks)).toHaveLength(39)
  const masks = new Set(Object.values(ASSEMBLED.outfitMasks).map((entry) => entry.mask))
  expect(masks.size).toBe(36)
  for (const mask of masks) {
    expect(REGIONS[outfitMaskRegion(mask)]?.page).toBe('outfit-masks.webp')
  }
  expect(ASSEMBLED.characters.piper.helmetMask).toBe('Female/helmets/piper_hat-mask.png')
  expect(ASSEMBLED.characters['sarah-lyons'].outfitMask).toBe('Female/outfits/power_armor_mask.png')
  // Special outfits carry their source palette so the builder can tint the masked cloth.
  expect(ASSEMBLED.characters['engineer-female'].outfitColors[0]).toEqual([1, 0.72414, 0, 1])
  expect(ASSEMBLED.characters['greaser-male'].outfitColors[0]).toEqual([
    0.78824, 0.18824, 0.18824, 1,
  ])
  expect(ASSEMBLED.characters['librarian-female'].outfitColors[0]).toEqual([
    0.96471, 0.71373, 0.34902, 1,
  ])
  expect(ASSEMBLED.characters['abraham-washington'].outfitColors[0]).toEqual([
    0.32941, 0.77255, 0.81176, 1,
  ])
  expect(ASSEMBLED.characters['child-male'].outfitColors.length).toBeGreaterThan(1)
  expect(ASSEMBLED.characters.amata.outfitColors).toEqual([])
})

it('resolves the two DwellerLargeHeadgear pieces for the bishop and the mayor', () => {
  const cleric = ASSEMBLED.characters['cleric-male']
  expect(cleric.helmet).toBe('Tools/mitre.png')
  expect(cleric.largeHeadgear).toBeNull()
  const mayor = ASSEMBLED.characters['the-mayor-male']
  expect(mayor.helmet).toBe('Male/faceMasks/monocle.png')
  expect(mayor.largeHeadgear).toBe('Tools/top_hat.png')
  for (const body of ['cleric-male', 'the-mayor-male'] as const) {
    const rig = createStudySkeleton(
      body,
      false,
      { outfit: 'original', expression: 'smile', headwear: 'original' },
      undefined,
      'live'
    )
    const pose = new Pose(rig)
    pose.reset(rig)
    const headwear = rig.slots.findIndex((entry) => entry.name === 'headwear')
    expect(pose.slotAttachment(rig, headwear)?.image).toBe(`${body}-faces-original`)
    expect(REGIONS[`${body}-faces-original`]?.page).toBe('faces.webp')
  }
})

it('attaches a selected tool prop to the front hand and round-trips it', () => {
  const rig = createStudySkeleton('piper', false, {
    expression: 'smile',
    outfit: 'original',
    headwear: 'none',
    hair: 'none',
    tool: 'pick_axe',
  })
  const pose = new Pose(rig)
  pose.reset(rig)
  const slot = rig.slots.findIndex((entry) => entry.name === 'tool')
  expect(slot).toBeGreaterThan(-1)
  expect(rig.bones[rig.slots[slot]!.bone]?.name).toBe('frontHand')
  expect(pose.slotAttachment(rig, slot)?.image).toBe('tool-pick_axe')
  expect(REGIONS['tool-pick_axe']?.page).toBe('tools.webp')
  const { json, warnings } = writeSkeletonJson(rig)
  expect(warnings).toEqual([])
  const { skeleton } = readSkeletonJson(JSON.parse(JSON.stringify(json)))
  expect(skeleton.slots.some((entry) => entry.name === 'tool')).toBe(true)
})

it('keeps Butch’s boots inside the live frame throughout idle', () => {
  const rig = createStudySkeleton('butch', false, undefined, undefined, 'live')
  const pose = new Pose(rig)
  const idle = rig.animations.find((a) => a.name === 'idle')!
  const floor = 4 + dwellerPadding
  let bottom = Infinity
  for (let i = 0; i < 30; i++) {
    pose.reset(rig)
    pose.apply(rig, idle, (i / 30) * idle.duration, 1)
    Object.assign(pose.local[0], { x: 80, y: floor, scale_x: 160 / 390, scale_y: 160 / 390 })
    pose.updateWorld(rig)
    for (const quad of pose.quads(rig)) {
      for (const [, y] of quad.positions) bottom = Math.min(bottom, y)
    }
  }
  expect(bottom).toBeGreaterThan(4)
})

it('includes both pickaxe tips without sampling the adjacent cleaver', () => {
  const { json } = writeSkeletonJson(studyRig('piper'))
  const skin = (json as { skins: { attachments: { weapon: { pickaxe: { uvs: number[] } } } }[] })
    .skins[0].attachments
  const [x, y, w, h] = firearms.pickaxe.rect
  expect(x).toBeLessThanOrEqual(1550)
  expect(x + w).toBeGreaterThanOrEqual(1723)
  const { uvs } = skin.weapon.pickaxe
  for (let i = 0; i < uvs.length; i += 2) {
    expect(x + uvs[i]! * w < 1693 || y + uvs[i + 1]! * h < 76).toBe(true)
  }
})

it.each(['piper', 'jericho'] as const)(
  'keeps the raised hydrant clear of %s and the pickaxe between both fists',
  (body) => {
    const rig = studyRig(body)
    const pose = new Pose(rig)
    const bone = (name: string) => pose.world[rig.bones.findIndex((b) => b.name === name)]!
    const weaponAtStart = (name: string) => {
      const a = rig.animations.find((c) => c.name === name)!
      pose.reset(rig)
      pose.apply(rig, a, 0, 1)
      pose.updateWorld(rig)
      return bone('weapon')
    }
    for (const name of ['idlePickaxe', 'attackPickaxe', 'attackPickaxe2', 'attackPickaxe3']) {
      const w = weaponAtStart(name)
      const hand = bone('frontHand')
      const dx = hand.tx - 9 * hand.c - w.tx
      const dy = hand.ty - 9 * hand.d - w.ty
      const { x, y, height } = firearms.pickaxe
      expect(Math.abs(dx * w.a + dy * w.b - x)).toBeLessThan(12)
      expect(dx * w.c + dy * w.d).toBeGreaterThan(y - height / 2)
    }
    for (const name of ['idleHydrant', 'attackHydrant', 'attackHydrant2']) {
      const w = weaponAtStart(name)
      expect(w.c).toBeGreaterThan(0)
      expect(w.d).toBeGreaterThan(0)
    }
  }
)

it('stows equipped weapons for work and restores them when interrupted', () => {
  const rig = createStudySkeleton('piper', false, undefined, undefined, 'live')
  const slot = rig.slots.findIndex((part) => part.name === 'weapon')
  rig.slots[slot]!.attachment = 'rifle'
  const pose = new Pose(rig)
  const equipped = (clip: string) => {
    pose.reset(rig)
    pose.apply(
      rig,
      rig.animations.find((a) => a.name === clip)!,
      0.1,
      1
    )
    return pose.slotAttachment(rig, slot)?.image
  }
  expect(equipped('idle')).toBe('rifle')
  expect(equipped('workChemistry')).toBeUndefined()
  expect(equipped('attackRifle')).toBe('rifle')
  expect(equipped('workButcher')).toBeUndefined()
  expect(equipped('walk')).toBe('rifle')
})
