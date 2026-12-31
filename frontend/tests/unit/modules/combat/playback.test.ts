import { describe, expect, it } from 'vitest'
import {
  combatActorClip,
  combatActorSound,
  combatCreatureSound,
  combatImpactSound,
  combatSex,
  combatSoundCues,
  creatureCombatClip,
  isMeleeEffect,
  raiderCombatClip,
  roomWeapon,
  type PlayingCombatAction,
} from '@/modules/combat/models/playback'

const action: PlayingCombatAction = {
  id: '1:0',
  message: 'Alpha attacks Bravo',
  action: {
    actor_id: 'alpha',
    actor_body: 'human',
    effect: 'strike',
    targets: [{ target_id: 'bravo', damage: 5, body: 'human' }],
  },
}

describe('combatActorClip', () => {
  it('switches the actor, target and bystander through idle, attack and hit clips', () => {
    expect(combatActorClip(null, null, 'alpha')).toBe('idle')
    expect(combatActorClip(action, 'prepare', 'alpha')).toBe('attackBat')
    expect(combatActorClip(action, 'impact', 'bravo')).toBe('hitMelee')
    expect(combatActorClip(action, 'prepare', 'bravo')).toBe('idle')
    expect(combatActorClip(action, 'impact', 'charlie')).toBe('idle')
  })

  it.each([
    ['strike', 'melee-edged', 'attackSword'],
    ['sweep', 'melee-blunt', 'attackBat'],
    ['thrust', 'melee-pointed', 'attackKnife'],
    ['punch', 'melee-blunt', 'attack'],
    ['chop', 'melee-blunt', 'attackPickaxe'],
    ['ripper', 'melee-edged', 'attackKnife'],
    ['strike', 'unarmed', 'attack'],
    ['sweep', null, 'attackSword'],
    ['thrust', null, 'attackPipe'],
    ['chop', null, 'attackPickaxe'],
    ['ripper', null, 'attackKnife'],
    ['shot', null, 'attack'],
    ['flame', 'heavy-flamer', 'attackFlamer'],
    ['blast', 'heavy-explosive', 'attackMissile'],
    ['arc', 'heavy-explosive', 'attackMissile'],
    ['missile', 'heavy-explosive', 'attackMissile'],
    ['burst', 'heavy-automatic', 'attackMinigun'],
    ['beam', 'heavy-automatic', 'attackGatlin'],
    ['debris', 'heavy-explosive', 'attackJunkJet'],
    ['pulse', 'energy-pistol', 'attackInstitutePistol'],
    ['beam', 'energy-rifle', 'attackInstituteRifle'],
    ['gauss', 'gun-pistol', 'attackGun'],
    ['gauss', 'gun-rifle', 'attackRifle'],
    ['railway', 'gun-rifle', 'attackRifle'],
    ['dart', 'gun-pistol', 'attackGun'],
    ['discharge', 'energy-pistol', 'attackInstitutePistol'],
    ['debris', null, 'attackJunkJet'],
    ['flame', null, 'attackFlamer'],
    ['blast', null, 'attackMissile'],
    ['burst', null, 'attackRifle'],
    ['beam', null, 'attackInstituteRifle'],
    ['pulse', null, 'attackInstitutePistol'],
  ] as const)('maps %s with %s to %s', (effect, skill_icon, expected) => {
    const event = { ...action, action: { ...action.action, effect, skill_icon } }
    expect(combatActorClip(event, 'impact', 'alpha')).toBe(expected)
  })

  it.each([
    ['shot', null, 'hitGun'],
    ['pulse', 'energy-rifle', 'hitRifle'],
    ['beam', 'energy-pistol', 'hitGun'],
    ['burst', null, 'hitRifle'],
    ['blast', null, 'hitRifle'],
    ['arc', null, 'hitRifle'],
    ['missile', null, 'hitRifle'],
    ['gauss', null, 'hitGun'],
    ['railway', null, 'hitRifle'],
    ['dart', null, 'hitGun'],
    ['discharge', null, 'hitGun'],
    ['thrust', null, 'hitMelee'],
    ['chop', null, 'hitMelee'],
    ['ripper', null, 'hitMelee'],
    ['punch', null, 'hit'],
  ] as const)('reacts to %s / %s on impact for either rig', (effect, skill_icon, expected) => {
    const event = { ...action, action: { ...action.action, effect, skill_icon } }
    expect(combatActorClip(event, 'impact', 'bravo')).toBe(expected)
    expect(raiderCombatClip(event, 'impact', 'bravo', null)).toBe(expected)
    expect(raiderCombatClip(event, 'impact', 'other', 'bat')).toBe('idleBat')
  })

  it.each([
    ['bat', 'hitBat'],
    ['cleaver', 'hitCleaver'],
    ['pipe', 'hitPipe'],
    ['sword', 'hitMelee'],
  ] as const)('uses the raider %s reaction when struck', (weapon, expected) => {
    for (const effect of ['shot', 'strike', 'flame'] as const) {
      const event = { ...action, action: { ...action.action, effect } }
      expect(raiderCombatClip(event, 'impact', 'bravo', weapon)).toBe(expected)
    }
  })

  it('cycles melee combo variants per actor strike count', () => {
    const strike = (turn: number): PlayingCombatAction => ({
      ...action,
      strike: turn,
      action: { ...action.action, effect: 'strike', skill_icon: 'melee-blunt' },
    })
    expect(combatActorClip(strike(1), 'prepare', 'alpha')).toBe('attackBat')
    expect(combatActorClip(strike(2), 'prepare', 'alpha')).toBe('attackBat2')
    expect(combatActorClip(strike(3), 'prepare', 'alpha')).toBe('attackBat3')
    expect(combatActorClip(strike(4), 'prepare', 'alpha')).toBe('attackBat')
    const edged = strike(3)
    edged.action.skill_icon = 'melee-edged'
    expect(combatActorClip(edged, 'prepare', 'alpha', false, 'cleaver')).toBe('attackCleaver3')
    expect(combatActorClip(strike(4), 'prepare', 'alpha', false, 'hydrant')).toBe('attackHydrant2')

    const raider = (turn: number): PlayingCombatAction => ({
      ...action,
      strike: turn,
      action: { ...action.action, actor_id: 'threat' },
    })
    expect(raiderCombatClip(raider(3), 'prepare', 'threat', 'cleaver')).toBe('attackCleaver3')
    expect(raiderCombatClip(raider(2), 'prepare', 'threat', 'sword')).toBe('attackSword2')
    expect(raiderCombatClip(raider(3), 'prepare', 'threat', 'sword')).toBe('attackSword')
  })

  it('cowers only for a targeted windup and never treats a KO as a death', () => {
    const event: PlayingCombatAction = {
      ...action,
      action: {
        ...action.action,
        effect: 'flame',
        targets: [{ target_id: 'bravo', damage: 5, body: 'human', health_after: 0 }],
      },
    }
    expect(combatActorClip(event, 'prepare', 'bravo')).toBe('cower')
    expect(combatActorClip(event, 'prepare', 'other')).toBe('idle')
    expect(combatActorClip(event, 'impact', 'bravo')).toBe('hitRifle')
    expect(raiderCombatClip(event, 'prepare', 'bravo', 'rifle')).toBe('cower')
    for (const effect of ['blast', 'arc', 'missile'] as const) {
      const heavy = { ...event, action: { ...event.action, effect } }
      expect(raiderCombatClip(heavy, 'prepare', 'bravo', 'rifle')).toBe('cower')
    }
  })

  it('treats chop and ripper as melee effects', () => {
    for (const effect of ['strike', 'thrust', 'punch', 'sweep', 'chop', 'ripper'] as const)
      expect(isMeleeEffect(effect)).toBe(true)
    for (const effect of [
      'shot',
      'beam',
      'pulse',
      'gauss',
      'railway',
      'dart',
      'discharge',
      'burst',
      'flame',
      'blast',
      'arc',
      'missile',
      'debris',
    ] as const)
      expect(isMeleeEffect(effect)).toBe(false)
  })

  it('uses a kick for a basic incident punch and preserves skill punches', () => {
    const event: PlayingCombatAction = {
      ...action,
      action: {
        ...action.action,
        effect: 'punch',
        targets: [{ target_id: 'threat', damage: 2, body: 'human' }],
      },
    }
    expect(combatActorClip(event, 'prepare', 'alpha')).toBe('kick')
    event.action.skill = 'Haymaker'
    expect(combatActorClip(event, 'impact', 'alpha')).toBe('attack')
  })

  it('gives companion pets an attack and idle loop of their own', () => {
    expect(combatActorClip(action, 'impact', 'alpha', true)).toBe('Fight_Attack')
    expect(combatActorClip(action, 'impact', 'bravo', true)).toBe('Idle01')
  })

  it('maps armed raider attacks, hit reactions and the special beat', () => {
    const attack: PlayingCombatAction = {
      ...action,
      action: {
        ...action.action,
        actor_id: 'threat',
        effect: 'shot',
        targets: [{ target_id: 'd1', damage: 5, body: 'human' }],
      },
    }
    expect(raiderCombatClip(null, null, 'threat', 'bat')).toBe('idleBat')
    expect(raiderCombatClip(attack, 'prepare', 'threat', 'cleaver')).toBe('attackCleaver')
    expect(raiderCombatClip(null, null, 'threat', 'pistol')).toBe('idle')
    expect(raiderCombatClip(attack, 'prepare', 'threat', 'pistol')).toBe('attackGun')
    expect(raiderCombatClip(attack, 'prepare', 'threat', 'rifle')).toBe('attackRifle')
    expect(raiderCombatClip(attack, 'prepare', 'threat', 'melee')).toBe('attack')
    expect(raiderCombatClip(attack, 'prepare', 'threat', null)).toBe('attack')
    expect(raiderCombatClip(attack, 'impact', 'd1', 'pistol')).toBe('hitGun')
    expect(raiderCombatClip(attack, 'impact', 'other', 'pistol')).toBe('idle')
    expect(raiderCombatClip(null, null, 'threat', 'pistol', true)).toBe('special')
  })

  it('cycles creature attacks and reactions, then holds death and robot power-off clips', () => {
    const strike = (turn: number, actor = 'claw'): PlayingCombatAction => ({
      ...action,
      strike: turn,
      action: { ...action.action, actor_id: actor, effect: 'strike' },
    })
    expect(creatureCombatClip(undefined, null, null, 'claw')).toBe('idle')
    expect(creatureCombatClip('feral-ghoul', null, null, 'claw')).toBe('idle')
    expect(creatureCombatClip('feral-ghoul', strike(1), 'prepare', 'claw')).toBe('attack')
    expect(creatureCombatClip('feral-ghoul', strike(2), 'prepare', 'claw')).toBe('attack2')
    expect(creatureCombatClip('feral-ghoul', strike(5), 'prepare', 'claw')).toBe('attack5')
    expect(creatureCombatClip('feral-ghoul', strike(6), 'prepare', 'claw')).toBe('attack')
    const targeted = (turn: number): PlayingCombatAction => ({
      ...action,
      strike: turn,
      action: {
        ...action.action,
        actor_id: 'attacker',
        targets: [{ target_id: 'claw', damage: 5, body: 'beast' }],
      },
    })
    expect(creatureCombatClip('mr-handy', targeted(1), 'impact', 'claw')).toBe('hit')
    expect(creatureCombatClip('mr-handy', targeted(2), 'impact', 'claw')).toBe('hit2')
    expect(creatureCombatClip('deathclaw', targeted(1), 'impact', 'claw')).toBe('hit')
    expect(creatureCombatClip('protectron', targeted(1), 'impact', 'claw')).toBe('hit')
    expect(creatureCombatClip('deathclaw', strike(1), 'prepare', 'other')).toBe('idle')

    const skill = {
      ...strike(1),
      action: { ...strike(1).action, skill: 'Roar' },
    }
    expect(creatureCombatClip('deathclaw', skill, 'prepare', 'claw')).toBe('special')
    expect(creatureCombatClip('protectron', skill, 'prepare', 'claw')).toBe('attack')
    expect(creatureCombatClip('mr-handy', strike(1), 'prepare', 'claw', { dead: true })).toBe(
      'death'
    )
    expect(creatureCombatClip('deathclaw', null, null, 'claw', { dead: true, seed: 1 })).toBe(
      'death2'
    )
    expect(
      creatureCombatClip('securitron', null, null, 'claw', {
        dead: true,
        poweredOff: true,
      })
    ).toBe('turnOff')
    expect(creatureCombatClip('mr-handy', null, null, 'claw', { idle: 'working' })).toBe('working')
  })

  it('uses robot movement clips while running and keeps idle fallbacks for other creatures', () => {
    const running: PlayingCombatAction = {
      ...action,
      running: true,
      action: { ...action.action, actor_id: 'claw' },
    }
    expect(creatureCombatClip('mr-handy', running, 'prepare', 'claw', { facing: 'left' })).toBe(
      'goLeft'
    )
    expect(creatureCombatClip('mr-handy', running, 'prepare', 'claw', { facing: 'right' })).toBe(
      'run'
    )
    expect(creatureCombatClip('securitron', running, 'prepare', 'claw', { facing: 'right' })).toBe(
      'goRight'
    )
    expect(creatureCombatClip('deathclaw', running, 'prepare', 'claw', { facing: 'left' })).toBe(
      'run'
    )
  })
})

describe('roomWeapon', () => {
  it.each([
    ['pickaxe', 'blunt', 'pickaxe'],
    ['kitchen knife', 'pointed', 'knife'],
    ['fire hydrant bat', 'blunt', 'hydrant'],
    ['butcher knife', 'edged', 'cleaver'],
    ['ripper', 'edged', 'knife'],
    ['surgical ripper', 'edged', 'knife'],
  ] as const)('maps %s to its dedicated %s rig and clips', (family, subtype, expected) => {
    expect(
      roomWeapon({
        weapon_type: 'melee',
        weapon_subtype: subtype,
        weapon_family: family,
      } as Parameters<typeof roomWeapon>[0])
    ).toBe(expected)
  })
})

describe('combatImpactSound', () => {
  it('picks a source weapon cue per effect and keeps the skill cue for skills', () => {
    const base = action.action!
    const sound = (patch: Record<string, unknown>) =>
      combatImpactSound({ ...base, ...patch } as typeof base)
    expect(sound({ effect: 'punch' })).toBe('combatPunch')
    expect(sound({ effect: 'strike' })).toBe('incidentHit')
    expect(sound({ effect: 'thrust' })).toBe('incidentHit')
    expect(sound({ effect: 'shot' })).toBe('combatGun')
    expect(sound({ effect: 'burst' })).toBe('combatBurst')
    expect(sound({ effect: 'beam' })).toBe('combatLaser')
    expect(sound({ effect: 'pulse' })).toBe('combatPlasma')
    expect(sound({ effect: 'gauss' })).toBe('combatLaser')
    expect(sound({ effect: 'railway' })).toBe('combatGun')
    expect(sound({ effect: 'dart' })).toBe('combatGun')
    expect(sound({ effect: 'discharge' })).toBe('combatPlasma')
    expect(sound({ effect: 'flame' })).toBe('combatFlamer')
    expect(sound({ effect: 'blast' })).toBe('combatExplosion')
    expect(sound({ effect: 'arc' })).toBe('combatExplosion')
    expect(sound({ effect: 'missile' })).toBe('combatExplosion')
    expect(sound({ effect: 'debris' })).toBe('combatJunkJet')
    expect(sound({ effect: 'chop' })).toBe('incidentHit')
    expect(sound({ effect: 'ripper' })).toBe('incidentHit')
    expect(sound({ effect: 'beam', skill: 'Beam Sweep' })).toBe('arenaSkill')
  })

  it('selects the equipped weapon cue before the effect fallback', () => {
    const base = action.action!
    const sound = (weapon: Parameters<typeof combatImpactSound>[1], patch = {}) =>
      combatImpactSound({ ...base, ...patch } as typeof base, weapon)
    expect(sound('bat')).toBe('combatBat')
    expect(sound('knife')).toBe('combatKnife')
    expect(sound('cleaver')).toBe('combatKnife')
    expect(sound('pickaxe')).toBe('combatPickaxe')
    expect(sound('pipe')).toBe('combatPipe')
    expect(sound('sword')).toBe('combatSwing')
    expect(sound('pistol', { effect: 'shot' })).toBe('combatPistol')
    expect(sound('rifle', { effect: 'shot' })).toBe('combatRifle')
    expect(sound('shotgun', { effect: 'shot' })).toBe('combatShotgun')
    expect(sound('sniperRifle', { effect: 'shot' })).toBe('combatSniper')
    expect(sound('laserRifle', { effect: 'beam' })).toBe('combatLaser')
    expect(sound('laserPistol', { effect: 'pulse' })).toBe('combatLaserPistol')
    expect(sound('minigun', { effect: 'burst' })).toBe('combatMinigun')
    expect(sound('gatlingLaser', { effect: 'burst' })).toBe('combatGatling')
    expect(sound('flamer', { effect: 'flame' })).toBe('combatFlamer')
    expect(sound('junkJet', { effect: 'debris' })).toBe('combatJunkJet')
    // Basic unarmed punches keep the punch cue even when a weapon is equipped.
    expect(sound('bat', { effect: 'punch' })).toBe('combatPunch')
    expect(sound('bat', { effect: 'beam', skill: 'Beam Sweep' })).toBe('arenaSkill')
  })

  it('prefers creature species cues for creature attackers', () => {
    expect(combatCreatureSound('deathclaw')).toBe('creatureDeathclaw')
    expect(combatCreatureSound('feral-ghoul')).toBe('creatureFeralGhoul')
    expect(combatCreatureSound('mole-rat')).toBe('creatureMoleRat')
    expect(combatCreatureSound('radscorpion')).toBe('creatureRadscorpion')
    expect(combatCreatureSound('radroach')).toBe('creatureRadroach')
    expect(combatCreatureSound('mr-handy')).toBe('creatureMrHandy')
    expect(combatCreatureSound('protectron')).toBeUndefined()
    expect(combatActorSound(action.action!, { creature: 'radroach' })).toBe('creatureRadroach')
    expect(combatActorSound(action.action!, { weapon: 'bat' })).toBe('combatBat')
    expect(combatActorSound({ ...action.action!, skill: 'Roar' }, { creature: 'deathclaw' })).toBe(
      'arenaSkill'
    )
  })
})

describe('combatSoundCues', () => {
  const event = (
    patch: Partial<NonNullable<PlayingCombatAction['action']>> = {},
    extra: Partial<PlayingCombatAction> = {}
  ): PlayingCombatAction => ({
    ...action,
    ...extra,
    action: { ...action.action!, ...patch },
  })
  const cues = (
    weapon: Parameters<typeof combatSoundCues>[1]['weapon'],
    patch: Partial<NonNullable<PlayingCombatAction['action']>> = {},
    extra: Partial<PlayingCombatAction> = {}
  ) => combatSoundCues(event(patch, extra), { weapon })

  it('schedules the authored shot count for basic firearms across the action', () => {
    const rifle = cues('rifle', { effect: 'shot' })
    expect(rifle).toHaveLength(3)
    expect(rifle.every((cue) => cue.sound === 'combatRifle')).toBe(true)
    expect(rifle.map((cue) => cue.atMs)).toEqual([
      expect.closeTo(6.23, 1),
      expect.closeTo(70.95, 1),
      expect.closeTo(163.63, 1),
    ])
    const pistol = cues('pistol', { effect: 'shot' })
    expect(pistol).toHaveLength(2)
    expect(pistol.every((cue) => cue.sound === 'combatPistol')).toBe(true)
    expect(pistol[0]!.atMs).toBeGreaterThan(0)
    expect(pistol[1]!.atMs).toBeGreaterThan(pistol[0]!.atMs)
    expect(combatSex('female')).toBe('w')
    expect(combatSex('male')).toBe('m')
  })

  it('compresses specialist bursts to the live volley window', () => {
    const minigun = cues('minigun', { effect: 'shot' })
    expect(minigun).toHaveLength(12)
    expect(minigun.every((cue) => cue.sound === 'combatMinigun')).toBe(true)
    expect(minigun[0]!.atMs).toBeCloseTo(150, 1)
    expect(minigun.every((cue) => cue.atMs >= 150 && cue.atMs <= 350)).toBe(true)
    const gatling = cues('gatlingLaser', { effect: 'beam', skill_icon: 'heavy-automatic' })
    expect(gatling.length).toBeGreaterThan(10)
    expect(gatling.every((cue) => cue.sound === 'combatGatling')).toBe(true)
    const flamer = cues('flamer', { effect: 'flame' })
    expect(flamer).toHaveLength(1)
    expect(flamer[0]!.sound).toBe('combatFlamer')
    expect(flamer[0]!.atMs).toBeCloseTo(150, 1)
  })

  it('maps melee contact events and falls back when the authored events are skipped', () => {
    const bat = cues('bat', { effect: 'strike' })
    expect(bat).toHaveLength(1)
    expect(bat[0]!.sound).toBe('combatBat')
    expect(bat[0]!.atMs).toBeGreaterThan(130)
    expect(bat[0]!.atMs).toBeLessThan(150)
    const knife = cues('knife', { effect: 'strike' }, { strike: 2 })
    expect(knife).toEqual([{ atMs: 150, sound: 'combatKnife' }])
  })

  it('keeps one fallback cue for skills, creatures, unarmed punches and unknown weapons', () => {
    expect(cues('rifle', { effect: 'shot', skill: 'Aimed Shot', skill_icon: 'gun-rifle' })).toEqual(
      [{ atMs: 250, sound: 'arenaSkill' }]
    )
    expect(combatSoundCues(event(), { creature: 'deathclaw' })).toEqual([
      { atMs: 150, sound: 'creatureDeathclaw' },
    ])
    expect(cues('bat', { effect: 'punch' })).toEqual([{ atMs: 150, sound: 'combatPunch' }])
    expect(combatSoundCues(event(), {})).toEqual([{ atMs: 150, sound: 'incidentHit' }])
    const pet = event(
      { effect: 'shot' },
      { petAttack: { species: 'cat', reach: 0.1, contact: 0.2 } }
    )
    expect(combatSoundCues(pet, { weapon: 'pistol' })).toEqual([
      { atMs: 350, sound: 'combatPistol' },
    ])
  })
})
