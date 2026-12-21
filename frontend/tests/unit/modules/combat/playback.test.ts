import { describe, expect, it } from 'vitest'
import {
  combatActorClip,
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
    targets: [{ target_id: 'bravo', damage: 5 }],
  },
}

describe('combatActorClip', () => {
  it('switches the actor, target and bystander through idle, attack and hit clips', () => {
    expect(combatActorClip(null, null, 'alpha')).toBe('idle')
    expect(combatActorClip(action, 'prepare', 'alpha')).toBe('attack')
    expect(combatActorClip(action, 'impact', 'bravo')).toBe('hit')
    expect(combatActorClip(action, 'prepare', 'bravo')).toBe('idle')
    expect(combatActorClip(action, 'impact', 'charlie')).toBe('idle')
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
        targets: [{ target_id: 'd1', damage: 5 }],
      },
    }
    expect(raiderCombatClip(null, null, 'threat', 'pistol')).toBe('idle')
    expect(raiderCombatClip(attack, 'prepare', 'threat', 'pistol')).toBe('attackGun')
    expect(raiderCombatClip(attack, 'prepare', 'threat', 'rifle')).toBe('attackRifle')
    expect(raiderCombatClip(attack, 'prepare', 'threat', 'melee')).toBe('attack')
    expect(raiderCombatClip(attack, 'prepare', 'threat', null)).toBe('attack')
    expect(raiderCombatClip(attack, 'impact', 'd1', 'pistol')).toBe('hit')
    expect(raiderCombatClip(attack, 'impact', 'other', 'pistol')).toBe('idle')
    expect(raiderCombatClip(null, null, 'threat', 'pistol', true)).toBe('special')
  })
})
