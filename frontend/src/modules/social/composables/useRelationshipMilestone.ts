import { formatDuration } from '@/core/utils/time'
import { computed } from 'vue'
import type { Relationship } from '../models/relationship'

export const ROMANCE_THRESHOLD = 70
export const MARRIAGE_THRESHOLD = 85

/** Keep the list filter, card controls and progress hint on the same rules. */
export function relationshipMilestone({
  relationship_type,
  affinity,
  can_make_partners,
  social_blocker,
  bond_change_per_tick: change,
  bond_tick_seconds: seconds,
}: Relationship) {
  const blocked = can_make_partners === false
  const pending = (threshold: number, goal: string) => {
    const remaining = threshold - affinity
    const eta =
      change && change > 0 && seconds && !blocked
        ? formatDuration(Math.ceil(remaining / change) * seconds, {
            omitZeroHours: true,
            includeSeconds: seconds % 60 !== 0,
          })
        : null
    return {
      action: null,
      ready: false,
      hint:
        social_blocker ??
        `${remaining} heart${remaining === 1 ? '' : 's'} until ${goal}${eta ? ` · ~${eta}` : ''}`,
    }
  }
  switch (relationship_type) {
    case 'friend':
    case 'acquaintance':
      if (affinity < ROMANCE_THRESHOLD) return pending(ROMANCE_THRESHOLD, 'romance')
      return {
        action: 'Romance',
        ready: !blocked,
        hint: blocked
          ? (social_blocker ?? 'Check both dwellers’ availability')
          : 'Romance is within reach',
      }
    case 'romantic':
      if (affinity < ROMANCE_THRESHOLD) return pending(ROMANCE_THRESHOLD, 'partnership')
      return {
        action: 'Partner',
        ready: !blocked,
        hint: blocked
          ? (social_blocker ?? 'Check availability or existing partners')
          : 'Ready to become partners',
      }
    case 'partner':
      if (affinity < MARRIAGE_THRESHOLD) return pending(MARRIAGE_THRESHOLD, 'marriage')
      return {
        action: 'Marry',
        ready: !blocked,
        hint: blocked ? (social_blocker ?? 'Check both dwellers’ availability') : 'Ready to marry',
      }
    default:
      return {
        action: null,
        ready: false,
        hint: relationship_type === 'rival' ? 'Rivals can still reconcile' : null,
      }
  }
}

export function useRelationshipMilestone(relationship: () => Relationship) {
  const milestone = computed(() => relationshipMilestone(relationship()))
  return { milestone, nextMilestone: computed(() => milestone.value.hint) }
}
