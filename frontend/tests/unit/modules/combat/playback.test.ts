import { describe, expect, it } from 'vitest'
import { combatActorClip, type PlayingCombatAction } from '@/modules/combat/models/playback'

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
})
