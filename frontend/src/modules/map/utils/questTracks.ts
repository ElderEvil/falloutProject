import { formatDuration, parseUtcMs } from '@/core/utils/time'
import {
  isQuestReturning,
  questLegEndsAt,
  type VaultQuest,
} from '@/modules/progression/models/quest'

// Authored map pins only. Quest travel is timed and never uncovers terrain.
export const questDestinations = new Map([
  ["Can't Stop the Signal", { coord_x: 91, coord_y: 43 }],
  ['The De-Buggers', { coord_x: 41, coord_y: 92 }],
  ['Vault 789', { coord_x: 121, coord_y: 118 }],
  ['Wonders of Science', { coord_x: 57, coord_y: 61 }],
  ['Wonders of Nature', { coord_x: 113, coord_y: 75 }],
  ['Wonders of Technology', { coord_x: 75, coord_y: 113 }],
])

export function questTracks(quests: VaultQuest[], now: number) {
  return quests.flatMap((quest) => {
    const point = questDestinations.get(quest.title)
    if (!point || !quest.is_visible || quest.is_completed || quest.is_reward_ready) return []
    const returning = isQuestReturning(quest)
    const available = !quest.started_at && !quest.is_locked && quest.can_pack_supplies
    if (!available && !quest.dungeon_status && !returning) return []

    const arrived = quest.dungeon_status === 'waiting' || quest.dungeon_status === 'playing'
    let status = arrived
      ? quest.dungeon_status === 'waiting'
        ? 'Enter dungeon'
        : 'Resume dungeon'
      : 'Choose party'
    let position = null
    if (!available && !arrived) {
      const start = returning ? quest.return_started_at : quest.started_at
      const end = questLegEndsAt(quest)
      if (!start || !end) return []
      const duration = end - parseUtcMs(start)
      if (!(duration > 0)) return []
      const remaining = Math.max(0, Math.min(1, (end - now) / duration))
      position = returning ? remaining : 1 - remaining
      status =
        end <= now
          ? 'Confirming arrival'
          : `${returning ? 'Returning' : 'Outbound'} · ${formatDuration(Math.ceil((end - now) / 1000), { includeSeconds: true })}`
    }
    return [{ quest, point, arrived, status, position }]
  })
}
