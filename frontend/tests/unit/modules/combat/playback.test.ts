import { describe, expect, it } from 'vitest'
import {
  combatActorClip,
  combatImpactSound,
  raiderCombatClip,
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
    ['strike', 'unarmed', 'attack'],
    ['sweep', null, 'attackSword'],
    ['thrust', null, 'attackPipe'],
    ['shot', null, 'attack'],
    ['flame', 'heavy-flamer', 'attackFlamer'],
    ['blast', 'heavy-explosive', 'attackMissile'],
    ['burst', 'heavy-automatic', 'attackMinigun'],
    ['beam', 'heavy-automatic', 'attackGatlin'],
    ['debris', 'heavy-explosive', 'attackJunkJet'],
    ['pulse', 'energy-pistol', 'attackInstitutePistol'],
    ['beam', 'energy-rifle', 'attackInstituteRifle'],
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
    ['thrust', null, 'hitMelee'],
    ['punch', null, 'hit'],
  ] as const)('reacts to %s / %s on impact for either rig', (effect, skill_icon, expected) => {
    const event = { ...action, action: { ...action.action, effect, skill_icon } }
    expect(combatActorClip(event, 'impact', 'bravo')).toBe(expected)
    expect(raiderCombatClip(event, 'impact', 'bravo', 'bat')).toBe(expected)
    expect(raiderCombatClip(event, 'impact', 'other', 'bat')).toBe('idleBat')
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
    expect(sound({ effect: 'flame' })).toBe('combatFlamer')
    expect(sound({ effect: 'blast' })).toBe('combatExplosion')
    expect(sound({ effect: 'debris' })).toBe('combatJunkJet')
    expect(sound({ effect: 'beam', skill: 'Beam Sweep' })).toBe('arenaSkill')
  })
})
