import type { VaultBoyAnimationId } from '@/core/utils/vaultBoyAnimations'
import type { SoundKey } from '@/core/audio/soundManifest'
import type { components } from '@/core/types/api.generated'

export interface NotificationNavigationContext {
  vault_id?: string | null
  from_dweller_id?: string | null
  notification_type: string
  meta_data?: Record<string, unknown> | null
}

const NOTIFICATION_SOUNDS = {
  exploration_update: 'explorationLoot',
  exploration_complete: 'explorationComplete',
  level_up: 'levelUp',
  training_complete: 'trainingComplete',
  training_started: 'trainingStart',
  crafting_complete: 'craftComplete',
  storage_item_degraded: 'resourceLow',
  storage_item_upgraded: 'craftComplete',
  recipe_unlocked: 'recipeUnlocked',
  relationship_formed: 'relationshipFormed',
  petition_opened: 'notification',
  pregnancy_detected: 'pregnancyDetected',
  baby_born: 'babyBorn',
  // The incident store already plays the per-threat and victory/defeat cues when
  // the incident stream updates, so the bell stays on the generic alert here.
  combat_started: 'notification',
  combat_victory: 'notification',
  combat_defeat: 'notification',
  arena_morale_boost: 'arenaMorale',
  dweller_injured: 'dwellerInjured',
  dweller_died: 'dwellerDied',
  dweller_exit_requested: 'dwellerExit',
  hazard_team_joined: 'hazardTeamJoined',
  resource_low: 'resourceLow',
  resource_critical: 'resourceCritical',
  power_outage: 'powerOutage',
  rush_succeeded: 'rushSuccess',
  rush_failed: 'rushFail',
  quest_complete: 'questComplete',
  objective_completed: 'objectiveReady',
  objectives_refreshed: 'objectivesRefreshed',
  achievement_unlocked: 'success',
  collectible_found: 'success',
  room_unlocked: 'success',
  radio_new_dweller: 'radioRecruit',
  radio_auto_switched_to_happiness: 'tabSwitch',
  map_registration_failed: 'mapRegistrationFailed',
  location_cleared: 'locationCleared',
  location_ready: 'locationReady',
  world_event_completed: 'success',
  world_event_started: 'notification',
  overseer_elected: 'notification',
  assembly_ruled: 'notification',
} as const satisfies Record<components['schemas']['NotificationType'], SoundKey>

/** Resolve a notification type (and event metadata) to its bell cue. */
export function getNotificationSound(
  notificationType: string,
  metaData?: Record<string, unknown> | null
): SoundKey {
  if (notificationType === 'quest_complete' && metaData?.phase === 'failed') return 'questFailure'
  if (notificationType === 'exploration_update' && metaData?.event === 'site_found')
    return 'questDiscover'
  return NOTIFICATION_SOUNDS[notificationType as keyof typeof NOTIFICATION_SOUNDS] ?? 'notification'
}

const NOTIFICATION_ANIMATIONS: Record<string, VaultBoyAnimationId> = {
  baby_born: 'baby',
  level_up: 'ok',
  training_complete: 'ok',
  room_unlocked: 'ok',
  achievement_unlocked: 'ok',
  objective_completed: 'ok',
  quest_complete: 'ok',
  combat_victory: 'ok',
  collectible_found: 'ok',
}

export function getNotificationAnimation(notificationType: string): VaultBoyAnimationId | null {
  return NOTIFICATION_ANIMATIONS[notificationType] ?? null
}

function metadataString(notification: NotificationNavigationContext, key: string): string | null {
  const value = notification.meta_data?.[key]
  return typeof value === 'string' && value.length > 0 ? value : null
}

/**
 * Resolves a bell notification to the most specific screen that can act on it.
 * Older notifications may lack context, so each route has a safe vault-level fallback.
 */
export function getNotificationRoute(notification: NotificationNavigationContext): string | null {
  const vaultId = notification.vault_id ?? metadataString(notification, 'vault_id')
  if (!vaultId) return null

  const vaultPath = `/vault/${vaultId}`
  const dwellerId = metadataString(notification, 'dweller_id') ?? notification.from_dweller_id

  switch (notification.notification_type) {
    case 'exploration_complete':
      return `${vaultPath}/exploration`
    case 'exploration_update':
      if (notification.meta_data?.event === 'tollbooth') {
        const explorationId = metadataString(notification, 'exploration_id')
        if (explorationId) return `${vaultPath}/exploration/${encodeURIComponent(explorationId)}`
      }
      if (notification.meta_data?.event === 'site_found') {
        const explorationId = metadataString(notification, 'exploration_id')
        const siteId = metadataString(notification, 'site_id')
        if (explorationId && siteId) {
          return `${vaultPath}/exploration/${encodeURIComponent(explorationId)}?siteId=${encodeURIComponent(siteId)}`
        }
      }
      return `${vaultPath}/exploration`
    case 'training_complete': {
      if (dwellerId) {
        const statName = metadataString(notification, 'stat_name')
        const statParam = statName
          ? `?tab=stats&stat=${encodeURIComponent(statName)}`
          : '?tab=stats'
        return `${vaultPath}/dwellers/${dwellerId}${statParam}`
      }
      return `${vaultPath}/training`
    }
    case 'storage_item_degraded':
    case 'storage_item_upgraded':
      return `${vaultPath}/storage`
    case 'training_started':
      return `${vaultPath}/training`
    case 'quest_complete': {
      const questId = metadataString(notification, 'quest_id')
      if (questId && notification.meta_data?.ready_to_claim === true) {
        return `${vaultPath}/quests?claimQuest=${encodeURIComponent(questId)}`
      }
      return `${vaultPath}/quests`
    }
    case 'achievement_unlocked':
      return typeof notification.meta_data?.caps === 'number'
        ? vaultPath
        : `${vaultPath}/objectives`
    case 'recipe_unlocked': {
      const type = metadataString(notification, 'item_type')
      return type === 'weapon' || type === 'outfit' ? `${vaultPath}?room=${type}` : vaultPath
    }
    case 'petition_opened':
      return `${vaultPath}?room=office`
    case 'room_unlocked':
      return vaultPath
    case 'baby_born': {
      const childId = metadataString(notification, 'child_id') ?? dwellerId
      return childId
        ? `${vaultPath}/dwellers/${encodeURIComponent(childId)}`
        : `${vaultPath}/dwellers`
    }
    case 'level_up':
    case 'hazard_team_joined':
    case 'dweller_died':
    case 'dweller_injured':
    case 'dweller_exit_requested':
    case 'relationship_formed':
    case 'pregnancy_detected':
    case 'radio_new_dweller':
    case 'map_registration_failed':
    case 'overseer_elected':
    case 'assembly_ruled':
      return dwellerId ? `${vaultPath}/dwellers/${dwellerId}` : `${vaultPath}/dwellers`
    case 'rush_succeeded':
    case 'rush_failed': {
      const roomId = metadataString(notification, 'room_id')
      return roomId ? `${vaultPath}?roomId=${encodeURIComponent(roomId)}` : vaultPath
    }
    case 'combat_started':
    case 'combat_victory':
    case 'combat_defeat':
    case 'arena_morale_boost': {
      const combatZoneMatchId = metadataString(notification, 'combat_zone_match_id')
      if (combatZoneMatchId)
        return `${vaultPath}/map?combatZoneMatch=${encodeURIComponent(combatZoneMatchId)}`
      const roomId = metadataString(notification, 'room_id')
      return roomId ? `${vaultPath}?roomId=${encodeURIComponent(roomId)}` : vaultPath
    }
    case 'radio_auto_switched_to_happiness':
      return vaultPath
    case 'location_cleared':
    case 'location_ready': {
      const locationId = metadataString(notification, 'location_id')
      return locationId
        ? `${vaultPath}/map?place=${encodeURIComponent(locationId)}`
        : `${vaultPath}/map`
    }
    case 'world_event_started':
    case 'world_event_completed':
      return `${vaultPath}/world-event`
    case 'objectives_refreshed':
    case 'objective_completed':
      return `${vaultPath}/objectives`
    default:
      return vaultPath
  }
}
