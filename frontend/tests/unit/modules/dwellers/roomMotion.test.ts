import {
  challengeClips,
  equipmentClip,
  isSourceClip,
  standardClips,
  sourceClips,
  flavorClips,
  reactions,
  weaponKicks,
  meleeAttacks,
  specialistFamilies,
  stateClips,
  workClips,
} from '@fallout/rigby2d/motion'
import { muzzlePoint } from '@fallout/rigby2d/weapons'
import { expect, it } from 'vitest'
import { Pose } from '@fallout/rigby2d'
import { ASSEMBLED, ASSEMBLED_IDS, createStudySkeleton } from '@fallout/rigby2d/dwellers'
import roomWorkClipData from '@/modules/dwellers/models/roomWorkClips.json'
import roomWorkPointData from '@/modules/dwellers/models/roomWorkPoints.json'
import { gripPoint, poseGesture, seated } from '../../../../packages/rigby2d/src/gestures'
import {
  companionClip,
  faceFor,
  faceForExpression,
  incidentPanicClip,
  isIncidentPanicClip,
  locomotionClip,
  roomClip,
  roomWorkClip,
} from '@/modules/dwellers/models/roomMotion'
import { workPoints } from '@/modules/dwellers/models/roomWorkPoints'

it.each(['Piper', 'Butch'])(
  'keeps both extinguisher grips closed during the sweep for %s',
  (name) => {
    const id = ASSEMBLED_IDS.find((key) => ASSEMBLED.characters[key].name === name)!
    const rig = createStudySkeleton(id, false, undefined, undefined, 'live')
    const pose = new Pose(rig)
    for (const t of [0, 0.4, 0.9, 1.6]) {
      pose.reset(rig)
      pose.apply(
        rig,
        rig.animations.find((a) => a.name === 'idle')!,
        t,
        1
      )
      poseGesture(pose, rig, 'extinguish', t)
      pose.updateWorld(rig)
      for (const side of ['frontHand', 'backHand'] as const) {
        const slot = rig.slots.findIndex((s) => s.name === side)
        expect(pose.attachment[slot]).toBe('fist')
        const points = pose.worldVertices(rig, slot, pose.slotAttachment(rig, slot)!)
        const grip = gripPoint(pose, rig, side)!
        expect(grip.x).toBeCloseTo((points[0] + points[2] + points[4] + points[6]) / 4)
        expect(grip.y).toBeCloseTo((points[1] + points[3] + points[5] + points[7]) / 4)
      }
    }
  }
)

it('exposes every extracted work, challenge and remaining state clip to the lab', () => {
  expect(workClips).toHaveLength(65)
  expect(challengeClips).toHaveLength(12)
  expect(workClips).toEqual(
    expect.arrayContaining(['work', 'workWater', 'workButcher', 'workSitWriting', 'workDrinking'])
  )
  expect(challengeClips).toEqual(
    expect.arrayContaining(['challengeIdle', 'challengeHacking', 'challengePickAxe'])
  )
  expect(stateClips).toEqual(
    expect.arrayContaining([
      'incidentRun',
      'walkHappy',
      'walkCrippled',
      'levelUp',
      'nukaRush',
      'hangLeft',
      'kiss',
      'idleGun',
    ])
  )
  const exposed = new Set([...workClips, ...challengeClips, ...stateClips])
  expect(exposed.has('special')).toBe(true)
  expect(exposed.has('attack')).toBe(false)
  expect(exposed.has('work')).toBe(true)
  expect(exposed.size).toBe(workClips.length + challengeClips.length + stateClips.length)
  expect([...exposed].every(isSourceClip)).toBe(true)

  const selectable = new Set([
    ...exposed,
    ...standardClips,
    ...flavorClips,
    ...reactions,
    ...meleeAttacks,
    'kick',
    ...weaponKicks,
    equipmentClip('attack', 'pistol'),
    equipmentClip('attack', 'fatMan'),
    ...specialistFamilies.map((family) => equipmentClip('attack', 'none', family)),
  ])
  expect(sourceClips).toHaveLength(244)
  expect(selectable).toEqual(new Set(sourceClips))
})

it.each([
  ['cook', 'workButcher'],
  ['repair', 'workFactoryHammer'],
  ['water', 'workWater'],
  ['broadcast', 'workMusic'],
])('uses %s only during the work stop', (task, clip) => {
  expect([0.2, 0.4, 0.8, 0.95].map((phase) => roomClip(task, phase, 0, true))).toEqual([
    'walk',
    clip,
    'walk',
    'idle',
  ])
})

it.each([
  ['power', 0, 'workLever'],
  ['power', 1, 'work'],
  ['bubble', 0, 'workComputer'],
  ['exercise', 0, 'workTreadmill'],
  ['play', 0, 'workCards'],
  ['lift', 0, 'lift'],
  ['read', 0, 'workSitWriting'],
  ['glint', 0, 'workInventory'],
])('uses a dedicated work clip for %s', (task, cycle, clip) => {
  expect(roomClip(task, 0.4, cycle, true)).toBe(clip)
})

it.each([
  ['Diner', 'workCleaning'],
  ['Water Treatment', 'workPipes'],
  ['Water purification', 'workWater'],
  ['Nuka-Cola bottler', 'workInventory'],
  ['Barbershop', 'workFactoryMend'],
  ['Weight room', 'workHammerCurls'],
  ['Armory', 'workInventory'],
  ['Weapon Workshop', 'workWeaponMachinery'],
  ['Mystery Room', 'idle'],
])('maps %s detail cards to a work clip', (roomName, clip) => {
  expect(roomWorkClip(roomName)).toBe(clip)
})

it('never leaves a worker floating on equipment the room art lacks', () => {
  const unsupported =
    /^work(LegMachine|Bicycle|Stair|Rope|Bar|BarberFace|BarberHaircut|BuildingGun)$/
  for (const [name, sizes] of Object.entries(roomWorkClipData.rooms))
    for (const [sections, tiers] of Object.entries(sizes))
      for (const [tier, clips] of Object.entries(tiers))
        clips.forEach((_, slot) => {
          const clip = roomWorkClip(name, 'idle', {
            size: Number(sections) * 3,
            tier: Number(tier),
            slot,
          })
          expect(clip).not.toMatch(unsupported)
          // Every seated work clip brings its own chair.
          if (/^workSit(?!Ups)|^workCards$|^sit$/.test(clip)) expect(seated.has(clip)).toBe(true)
        })
})

it('maps every APK room and worker slot through tier and footprint', () => {
  const apkRooms = [
    'Power Generator',
    'Nuclear reactor',
    'Diner',
    'Water Treatment',
    'Water purification',
    'Medbay',
    'Science Lab',
    'Radio studio',
    'Garden',
    'Nuka-Cola bottler',
    'Weapon workshop',
    'Outfit workshop',
    'Theme workshop',
    'Weight room',
    'Athletics room',
    'Armory',
    'Classroom',
    'Fitness room',
    'Lounge',
    'Game room',
    'Storage room',
    'Barbershop',
  ]
  for (const room of apkRooms) expect(roomWorkClip(room)).not.toBe('idle')
  expect(roomWorkClip('Diner', 'idle', { size: 3, tier: 1, slot: 0 })).toBe('workCleaning')
  expect(roomWorkClip('Diner', 'idle', { size: 3, tier: 1, slot: 1 })).toBe('workSitWriting')
  expect(roomWorkClip('Diner', 'idle', { size: 9, tier: 1, slot: 0 })).toBe('workButcher')
  expect(roomWorkClip('Diner', 'idle', { size: 9, tier: 3, slot: 4 })).toBe('workSitWriting')
  expect(roomWorkClip('Water Treatment', 'idle', { size: 9, tier: 1, slot: 1 })).toBe('workWater')
  expect(roomWorkClip('Water purification', 'idle', { size: 3, tier: 1, slot: 0 })).toBe(
    'workWater'
  )
  expect(roomWorkClip('Nuka-Cola bottler', 'idle', { size: 9, tier: 1, slot: 3 })).toBe('workPipes')
  expect(roomWorkClip('Weight room', 'idle', { size: 6, tier: 1, slot: 0 })).toBe('workSitUps')
  expect(roomWorkClip('Athletics room', 'idle', { size: 6, tier: 1, slot: 0 })).toBe('workBoxing')
  expect(roomWorkClip('Fitness room', 'idle', { size: 9, tier: 2, slot: 2 })).toBe('workTreadmill')
  expect(roomWorkClip('Lounge', 'idle', { size: 9, tier: 3, slot: 0 })).toBe('workSinging')
  expect(roomWorkClip('Game room', 'idle', { size: 9, tier: 3, slot: 1 })).toBe('workPingPong')
  // BuildingGun travels between stations; its slot stays at the fixed bench.
  expect(roomWorkClip('Weapon workshop', 'idle', { size: 9, tier: 1, slot: 2 })).toBe(
    'workInventory'
  )
})

it.each(['Piper', 'Butch'])(
  'preserves hair and headwear for %s through expression changes',
  (name) => {
    const id = ASSEMBLED_IDS.find((key) => ASSEMBLED.characters[key].name === name)!
    const skeleton = createStudySkeleton(id, false, undefined, undefined, 'live')
    const pose = new Pose(skeleton)
    const hat = skeleton.slots.findIndex((s) => s.name === 'headwear')
    pose.attachment[hat] = 'original'
    expect(pose.slotAttachment(skeleton, hat)?.image).toBe(
      `${id}-faces-${name === 'Piper' ? 'original' : 'none'}`
    )
  }
)

it.each([
  ['healthy, medium mood', { health: 80, maxHealth: 100, radiation: 0, happiness: 60 }, 'walk'],
  ['high happiness', { health: 80, maxHealth: 100, radiation: 0, happiness: 90 }, 'walkHappy'],
  ['low happiness', { health: 80, maxHealth: 100, radiation: 0, happiness: 30 }, 'walkUnhappy'],
  [
    'critical happiness',
    { health: 80, maxHealth: 100, radiation: 0, happiness: 10 },
    'walkUnhappy',
  ],
  ['low health', { health: 40, maxHealth: 100, radiation: 0, happiness: 90 }, 'walkCrippled'],
  ['near death', { health: 20, maxHealth: 100, radiation: 0, happiness: 90 }, 'walkConcussed'],
  [
    'severe radiation',
    { health: 80, maxHealth: 100, radiation: 50, happiness: 90 },
    'walkPoisoned',
  ],
  ['missing state', undefined, 'walk'],
] as const)('selects the status walk clip for %s', (_label, state, clip) => {
  expect(locomotionClip(state)).toBe(clip)
  expect(roomClip('bubble', 0.2, 0, true, undefined, state)).toBe(clip)
})

it.each([
  ['Science Lab', 'bubble', 'workInventory'],
  ['Diner', 'cook', 'workCleaning'],
  ['Storage Room', 'glint', 'workInventory'],
  ['Classroom', 'read', 'sit'],
  ['Weight room', 'lift', 'workHammerCurls'],
  ['Armory', 'box', 'workInventory'],
  ['Storage', 'glint', 'workInventory'],
  ['Mystery Room', 'bubble', 'workComputer'],
])('uses the %s room work clip for grid actors', (roomName, task, clip) => {
  expect(roomClip(task, 0.4, 0, true, undefined, undefined, roomName)).toBe(clip)
})

it('selects a worker slot clip from the room tier and footprint', () => {
  expect(
    roomClip('cook', 0.4, 0, true, undefined, undefined, 'Diner', {
      size: 9,
      tier: 1,
      slot: 0,
    })
  ).toBe('workButcher')
  expect(
    roomClip('read', 0.4, 0, true, undefined, undefined, 'Classroom', {
      size: 3,
      tier: 1,
      slot: 1,
    })
  ).toBe('workTeaching')
})

it.each([
  ['Power generator', 'workComputer'],
  ['Nuclear reactor', 'workChecking'],
])('uses the APK work clip for %s instead of cycling', (name, clip) => {
  expect(
    [0, 1].map((cycle) => roomClip('power', 0.4, cycle, true, undefined, undefined, name))
  ).toEqual([clip, clip])
})

it('keeps the fallback power cycle when no room is known', () => {
  expect([0, 1].map((cycle) => roomClip('power', 0.4, cycle, true))).toEqual(['workLever', 'work'])
})

it('keeps social, rest and idle stops ahead of room work clips', () => {
  expect(roomClip('speaker', 0.4, 0, true, 'bonding', undefined, 'Barbershop')).toBe('talk')
  expect(roomClip('rest', 0.4, 1, true, undefined, undefined, 'Diner')).toBe('stretch')
  expect(roomClip('look', 0.4, 0, true, undefined, undefined, 'Science Lab')).toBe('idle')
})

it.each([
  ['Athletics Room', 2, 'workEasel'],
  ['Game Room', 3, 'workBowling'],
  ['Lounge', 2, 'workDrunk'],
])('keeps %s workers standing in their slot', (room, sections, clip) => {
  const clips = [1, 2, 3].flatMap((tier) =>
    Array.from({ length: 12 }, (_, slot) =>
      roomWorkClip(room, 'idle', { tier, size: sections * 3, slot })
    )
  )
  expect(clips).not.toContain(clip)
})

it.each([
  ['neutral', 'normal'],
  ['stoic', 'normal'],
  ['smiling', 'smile'],
  ['laughing', 'laugh'],
  ['proud', 'smile'],
  ['heroic', 'smile'],
  ['mischievous', 'smile'],
  ['flirty', 'smile'],
  ['angry', 'normal'],
  ['frustrated', 'sad'],
  ['determined', 'normal'],
  ['skeptical', 'skeptical'],
  ['suspicious', 'skeptical'],
  ['sad', 'sad'],
  ['terrified', 'fear'],
  ['shocked', 'fear'],
  ['confused', 'skeptical'],
  ['awkward', 'sad'],
] as const)('maps persisted expression %s to the %s rig face', (saved, expected) => {
  expect(faceForExpression(saved)).toBe(expected)
  expect(faceFor('idle', 95, false, saved)).toBe(expected)
})

it('keeps action and mood faces ahead of the saved resting expression', () => {
  expect(faceFor('cower', 50, false, 'smiling')).toBe('fear')
  expect(faceFor('incidentExtinguish', 50, false, 'smiling')).toBe('sad')
  expect(faceFor('incidentSheathe', 50, false, 'smiling')).toBe('normal')
  expect(faceFor('operate', 50, false, 'smiling')).toBe('smile')
  expect(faceFor('attack', 50, false, 'sad')).toBe('normal')
  expect(faceFor('victory', 10, false, 'sad')).toBe('smile')
  expect(faceFor('hit', 95, true, 'smile')).toBe('fear')
  expect(faceFor('operate', 95, false, 'stoic')).toBe('normal')
  expect(faceFor('idle', 95, false, 'unknown')).toBe('smile')
  expect(faceForExpression(null)).toBeUndefined()
})

it('shows severe radiation on the resting face, but not over actions', () => {
  expect(faceFor('idle', 95, false, 'smiling', true)).toBe('sick')
  expect(faceFor('operate', 95, false, null, true)).toBe('sick')
  expect(faceFor('attack', 95, false, null, true)).toBe('normal')
  expect(faceFor('dance', 95, false, null, true)).toBe('smile')
})

it.each([
  ['proud but unhappy', { happiness: 46 }, 'proud'],
  ['neutral and happy', { happiness: 90 }, 'neutral'],
  ['unhappy', { happiness: 20 }, undefined],
  ['happy', { happiness: 90 }, undefined],
  ['limping', { happiness: 90, health: 40, maxHealth: 100 }, 'smiling'],
  ['staggering', { happiness: 90, health: 10, maxHealth: 100 }, undefined],
  ['irradiated', { happiness: 90, health: 60, maxHealth: 100, radiation: 60 }, 'smiling'],
])('keeps one face whether a %s dweller walks or stands', (_, state, saved) => {
  const face = (clip: string, irradiated: boolean) =>
    faceFor(clip, state.happiness, false, saved, irradiated)
  const walk = locomotionClip(state)
  // Ghouls stagger from radiation too, but it never makes them look ill.
  for (const irradiated of [walk === 'walkPoisoned', false]) {
    expect(face(walk, irradiated)).toBe(face('idle', irradiated))
  }
})

it('uses mood between tasks and lets incidents and results override it', () => {
  expect(faceFor('idle', 95)).toBe('smile')
  expect(faceFor('walk', 25)).toBe('sad')
  expect(faceFor('operate', 95)).toBe('normal')
  expect(faceFor('attackRifle', 95)).toBe('normal')
  expect(faceFor('attack', 95, true)).toBe('normal')
  expect(faceFor('idle', 95, true)).toBe('normal')
  expect(faceFor('incidentChildRun', 95, true)).toBe('fear')
  expect(faceFor('incidentPregnantRun', 95, true)).toBe('fear')
  expect(faceFor('hit', 95, true)).toBe('fear')
  expect(faceFor('extinguish', 95)).toBe('sad')
  expect(faceFor('defeat', 95)).toBe('sad')
  expect(faceFor('deathWasteland', 95)).toBe('dead')
  expect(faceFor('victory', 10)).toBe('smile')
  expect(faceFor('laugh', 95)).toBe('laugh')
  expect(faceFor('kiss', 95)).toBe('kiss')
})

it('projects tier-specific controls through a centred cover crop and drops hidden controls', () => {
  const room = { name: 'Power Generator', tier: 1, size: 6 }
  expect(workPoints(room, 255, 83)[0]).toBeCloseTo(51.02, 1)
  expect(workPoints({ ...room, tier: 2 }, 255, 83)[0]).toBeCloseTo(63.06, 1)
  expect(workPoints(room, 150, 83)).toHaveLength(2)
  expect(workPoints(room, 150, 83)[0]).toBeCloseTo(54.3, 1)
  for (const size of [3, 6, 9])
    for (const tier of [1, 2, 3]) {
      const points = workPoints({ ...room, size, tier }, size * 70, 104)
      expect(points.length).toBeGreaterThan(0)
      expect(points.every((x) => x >= 0 && x <= size * 70)).toBe(true)
    }
})

it('projects one in-scene work point for every extracted worker slot', () => {
  const clipRooms = (
    roomWorkClipData as { rooms: Record<string, Record<string, Record<string, string[]>>> }
  ).rooms
  const pointRooms = (
    roomWorkPointData as {
      rooms: Record<string, Record<string, Record<string, number[]>>>
    }
  ).rooms
  for (const [room, sections] of Object.entries(clipRooms)) {
    for (const [sectionKey, tiers] of Object.entries(sections)) {
      for (const [tier, clips] of Object.entries(tiers)) {
        const points = pointRooms[room]?.[sectionKey]?.[tier]
        expect(points, `${room} ${sectionKey} ${tier}`).toHaveLength(clips.length)
        expect(points!.every((x) => x > 0 && x < 1)).toBe(true)
      }
    }
  }
})

it.each([
  ['bonding', 'talk', 'laugh'],
  ['romance', 'talk', 'glance'],
  ['friction', 'argue', 'glare'],
  ['rivalry', 'argue', 'glare'],
  ['feud', 'glare', 'glare'],
  ['quiet_company', 'idle', 'idle'],
  ['awkward', 'awkward', 'idle'],
])('reacts to %s only while the pair is together', (kind, first, second) => {
  expect(roomClip('speaker', 0.4, 0, true, kind)).toBe(first)
  expect(roomClip('listener', 0.4, 0, true, kind)).toBe(second)
  expect(roomClip('speaker', 0.6, 0, true, kind)).toBe(second)
  expect(roomClip('speaker', 0.8, 0, true, kind)).toBe('walk')
  expect(roomClip('power', 0.4, 0, true, kind)).toBe('workLever')
})

it.each(['pistol', 'laserPistol', 'minigun', 'rifle', 'shotgun'] as const)(
  'tracks the %s barrel in the projected weapon quad',
  (weapon) => {
    const rig = createStudySkeleton('chet', false, undefined, undefined, 'live')
    const slot = rig.slots.findIndex((s) => s.name === 'weapon')
    rig.slots[slot].attachment = weapon
    const pose = new Pose(rig)
    pose.reset(rig)
    pose.apply(
      rig,
      rig.animations.find(
        (a) =>
          a.name === equipmentClip('attack', weapon, weapon === 'minigun' ? 'Minigun' : undefined)
      )!,
      0.24,
      1
    )
    pose.updateWorld(rig)
    const barrel = muzzlePoint(weapon, pose.world[rig.slots[slot].bone])
    const vertices = pose
      .quads(rig)
      .find((q) => q.slot === slot)!
      .positions.flat()
    const xs = vertices.filter((_, i) => i % 2 === 0)
    const ys = vertices.filter((_, i) => i % 2 === 1)
    expect(barrel.x).toBeGreaterThan(Math.max(...xs) - 12)
    expect(barrel.x).toBeLessThanOrEqual(Math.max(...xs) + 1)
    expect(barrel.y).toBeGreaterThanOrEqual(Math.min(...ys))
    expect(barrel.y).toBeLessThanOrEqual(Math.max(...ys))
  }
)

it.each(['piper', 'chet'] as const)(
  'turns the whole near arm outward and shows both palms in %s victory',
  (body) => {
    const rig = createStudySkeleton(body, false, undefined, undefined, 'live')
    const pose = new Pose(rig)
    const hand = (side: string) => rig.slots.findIndex((slot) => slot.name === side + 'Hand')
    for (const t of [0.32, 0.55, 0.84, 1.1]) {
      pose.reset(rig)
      pose.apply(
        rig,
        rig.animations.find((a) => a.name === 'idle')!,
        t,
        1
      )
      poseGesture(pose, rig, 'victory', t)
      pose.updateWorld(rig)
      for (const part of ['frontArm', 'frontForearm', 'frontHand']) {
        const m = pose.world[rig.bones.findIndex((b) => b.name === part)]
        expect(m.a * m.d - m.b * m.c).toBeLessThan(0)
      }
      expect(pose.slotAttachment(rig, hand('front'))?.image).toBe(
        pose.slotAttachment(rig, hand('back'))?.image
      )
      for (const side of ['front', 'back']) {
        const shoulder = pose.world[rig.bones.findIndex((b) => b.name === side + 'Arm')]
        const wrist = pose.world[rig.slots[hand(side)].bone]
        expect(wrist.ty).toBeGreaterThan(shoulder.ty + 35)
        expect((wrist.tx - shoulder.tx) * (side === 'front' ? -1 : 1)).toBeGreaterThan(20)
      }
    }
  }
)

it('keeps flying room companions on their flight clips while walking or hovering', () => {
  expect(companionClip('macaw', 'walk', 0.4, 0)).toBe('Run_Fly')
  expect(companionClip('macaw', 'idle', 0.4, 0)).toBe('Walk_Fly')
  expect(companionClip('drone', 'walkHappy', 0.4, 0)).toBe('Walk_Fly')
  expect(companionClip('drone', 'idle', 0.4, 0)).toBe('Walk_Fly')
  expect(companionClip('dog', 'walk', 0.4, 0)).toBe('Walk')
  expect(companionClip('dog', 'idle', 0.4, 0)).toBe('Idle04')
})

it.each(['butch', 'piper'] as const)(
  'keeps %s at the weapon bench with both hands forward',
  (id) => {
    const rig = createStudySkeleton(id, false, undefined, undefined, 'live')
    const pose = new Pose(rig)
    const room = { size: 9, tier: 1, slot: 4 }
    const name = roomWorkClip('Weapon workshop', 'idle', room)
    expect(name).toBe('workInventory')
    expect(roomClip('glint', 0.4, 0, true, undefined, undefined, 'Weapon workshop', room)).toBe(
      name
    )
    const clip = rig.animations.find((a) => a.name === name)!
    const hands = ['frontHand', 'backHand'].map((hand) =>
      rig.bones.findIndex((bone) => bone.name === hand)
    )
    for (let frame = 0; frame < clip.duration * 30; frame++) {
      pose.reset(rig)
      pose.apply(rig, clip, frame / 30, 1)
      pose.updateWorld(rig)
      for (const hand of hands) {
        expect(pose.world[hand].tx).toBeGreaterThan(0)
        expect(pose.world[hand].tx).toBeLessThan(195)
      }
    }
  }
)

it('picks panic sprint clips for non-mature and pregnant incident residents', () => {
  expect(incidentPanicClip({ age_group: 'child', is_pregnant: false })).toBe('incidentChildRun')
  expect(incidentPanicClip({ age_group: 'teen', is_pregnant: false })).toBe('incidentChildRun')
  expect(incidentPanicClip({ age_group: 'adult', is_pregnant: true })).toBe('incidentPregnantRun')
  expect(incidentPanicClip({ age_group: 'elder', is_pregnant: false })).toBeUndefined()
  expect(incidentPanicClip(undefined)).toBeUndefined()
  expect(isIncidentPanicClip('incidentChildRun')).toBe(true)
  expect(isIncidentPanicClip('incidentPregnantRun')).toBe(true)
  expect(isIncidentPanicClip('attack')).toBe(false)
  expect(isIncidentPanicClip(undefined)).toBe(false)
})

it('leaves the angry and smirk faces to raiders', () => {
  const clips = ['idle', 'attack', 'attackRifle', 'kick', 'guard', 'glare', 'argue', 'walk']
  const saved = ['angry', 'frustrated', 'determined', 'mischievous', 'flirty', undefined]
  const faces = clips.flatMap((clip) =>
    saved.flatMap((face) => [faceFor(clip, 5, false, face), faceFor(clip, 95, true, face)])
  )
  expect(faces).not.toContain('angry')
  expect(faces).not.toContain('smirk')
})

it('lets couples kiss now and then while one of them listens', () => {
  const romance = (role: string, cycle: number) => roomClip(role, 0.4, cycle, false, 'romance')
  expect([0, 1, 2].map((cycle) => romance('speaker', cycle))).toEqual(['talk', 'talk', 'kiss'])
  expect(romance('listener', 2)).toBe('glance')
})

it('keeps a dweller who asked to leave waiting instead of working', () => {
  expect(roomClip('cook', 0.5, 0, true, 'leaving', undefined, 'Diner')).toBe('idleEvict')
  expect(roomClip('cook', 0.2, 0, true, 'leaving')).toBe('walkEvict')
  expect(roomClip('cook', 0.2, 0, false, 'leaving')).toBe('idleEvict')
  expect(faceFor('idleEvict', 95)).toBe('sad')
})
