import type { IncidentAftermath, IncidentType, Incident } from '@/modules/combat/models/incident'
import { SHAFT_X } from '@/modules/rooms/models/grid'

export type RoomIncident = Pick<
  Incident,
  | 'id'
  | 'type'
  | 'room_id'
  | 'status'
  | 'difficulty'
  | 'progress'
  | 'rooms_affected'
  | 'enemies_defeated'
  | 'unclaimed_loot'
>

export const invaderKeys: Record<IncidentType, string | null> = {
  raider_attack: 'raider',
  synth_raid: 'synth',
  feral_ghoul_attack: 'feral-ghoul',
  deathclaw_attack: 'deathclaw',
  radroach_infestation: 'radroach',
  mole_rat_attack: 'mole-rat',
  radscorpion_attack: 'radscorpion',
  fire: null,
}

export function invaderCount(difficulty: number) {
  return Math.min(3, Math.max(1, Math.ceil((difficulty * 3) / 10)))
}

const doorAttackers = new Set<string>([
  'raider_attack',
  'synth_raid',
  'feral_ghoul_attack',
  'deathclaw_attack',
])

/** Still in the first room it broke into, so it came past the entrance and through the vault door. */
export const cameThroughDoor = (incident: Pick<RoomIncident, 'type' | 'rooms_affected'>) =>
  doorAttackers.has(incident.type) && incident.rooms_affected.length === 1

/** How long door attackers take to cross the entrance before the vault door. */
export const ENTRANCE_RUN_MS = 800

/** The wall a threat comes through: the vault door for its first room, the lift's side after that. */
export function entrySide(
  x: number,
  shaft = SHAFT_X,
  incident?: Pick<RoomIncident, 'type' | 'rooms_affected'> | null
) {
  return x < shaft && !(incident && cameThroughDoor(incident)) ? 'right' : 'left'
}

// Progress reports containment. A newly ignited room burns hottest.
export function fireIntensity(progress: RoomIncident['progress']) {
  const contained = progress?.target > 0 ? progress.current / progress.target : 0
  return contained >= 0.75 ? 'low' : contained >= 0.4 ? 'medium' : 'high'
}

/** What a finished incident leaves in its room: how it ended and loot still waiting. */
export type RoomAftermath = Pick<IncidentAftermath, 'incidentId' | 'outcome' | 'unclaimed'>

/** Invaders already beaten, from the fight's progress toward its target. */
export function invadersDown(progress: RoomIncident['progress'], count: number) {
  if (!(progress?.target > 0)) return 0
  return Math.min(count, Math.floor((count * progress.current) / progress.target))
}

// Two steps for entry, then a pair of staggered strikes from each side.
// Rotate large squads through the two slots without inventing extra hits.
export const exchangeStepMs = 400
export function exchangeStrike(step: number, defenders: number, invaders: number) {
  if (step < 3 || !defenders || !invaders) return undefined
  const beat = (step - 3) % 8
  const slot = beat % 4
  const incoming = beat >= 4
  const attackers = incoming ? invaders : defenders
  const targets = incoming ? defenders : invaders
  if (slot >= 2 || slot >= attackers) return undefined
  const turn = 2 * Math.floor((step - 3) / 8) + slot
  return { incoming, source: turn % attackers, target: turn % targets }
}

export function exchangeAction(
  step: number,
  rank: number,
  invader: boolean,
  defenders = 2,
  invaders = 2
) {
  if (step < 2) return { clip: invader && step >= 0 ? 'special' : 'idle' }
  const contact = exchangeStrike(step, defenders, invaders)
  if (contact && contact.incoming !== invader && contact.target === rank) return { clip: 'hit' }
  const seconds = exchangeStepMs / 1000
  if (contact?.incoming === invader && contact.source === rank)
    return { clip: 'attack', roomBeat: { phase: 'impact' as const, seconds } }
  const windup = exchangeStrike(step + 1, defenders, invaders)
  if (windup?.incoming === invader && windup.source === rank)
    return { clip: 'attack', roomBeat: { phase: 'prepare' as const, seconds } }
  return { clip: 'idle' }
}
