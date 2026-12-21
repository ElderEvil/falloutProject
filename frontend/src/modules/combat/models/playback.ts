import type { components } from '@/core/types/api.generated'

export type CombatAction = components['schemas']['CombatAction']
export type CombatImpact = components['schemas']['CombatImpact']
export type CombatEffect = NonNullable<CombatAction['effect']>
export type CombatSkillIcon = NonNullable<CombatAction['skill_icon']>

export interface CombatPlaybackEvent {
  id: string
  message: string
  action?: CombatAction | null
}

export interface CombatPlaybackSnapshot {
  key: string
  health: Record<string, number>
  events: CombatPlaybackEvent[]
}

export interface PlayingCombatAction extends CombatPlaybackEvent {
  action: CombatAction
  accelerated?: boolean
}

/** Pick the Rigby2D clip for a participant during structured combat playback. */
export function combatActorClip(
  action: PlayingCombatAction | null | undefined,
  phase: 'prepare' | 'impact' | null | undefined,
  fighterId: string,
  pet = false
) {
  const attacking = action?.action.actor_id === fighterId
  if (pet) return attacking ? 'Fight_Attack' : 'Idle01'
  if (attacking) return 'attack'
  if (phase === 'impact' && action?.action.targets.some((target) => target.target_id === fighterId))
    return 'hit'
  return 'idle'
}

/** Pick a raider rig clip from its carried weapon and the current combat beat. */
export function raiderCombatClip(
  action: PlayingCombatAction | null | undefined,
  phase: 'prepare' | 'impact' | null | undefined,
  fighterId: string,
  weapon: 'pistol' | 'rifle' | 'melee' | null,
  special = false
) {
  if (special) return 'special'
  const attacking = action?.action.actor_id === fighterId
  if (attacking)
    return weapon === 'pistol' ? 'attackGun' : weapon === 'rifle' ? 'attackRifle' : 'attack'
  if (phase === 'impact' && action?.action.targets.some((target) => target.target_id === fighterId))
    return 'hit'
  return 'idle'
}
