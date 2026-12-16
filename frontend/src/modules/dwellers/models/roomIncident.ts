import type { IncidentType, Incident } from '@/modules/combat/models/incident'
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

export function entrySide(x: number, shaft = SHAFT_X) {
  return x < shaft ? 'right' : 'left'
}

// Progress reports containment. A newly ignited room burns hottest.
export function fireIntensity(progress: RoomIncident['progress']) {
  const contained = progress?.target > 0 ? progress.current / progress.target : 0
  return contained >= 0.75 ? 'low' : contained >= 0.4 ? 'medium' : 'high'
}
