import { parseUtcMs } from '@/core/utils/time'
import type { Raid } from '@/modules/envoy/models/envoy'
import type { PlayerVaultMarkerRead } from '../models/map'

export interface MapPoint {
  coord_x: number
  coord_y: number
}

export interface RaidRoute {
  raid: Raid
  from: MapPoint
  angle: number
  length: number
  bend: number
  x: number
  y: number
  heading: number
}

/**
 * Draw only between discovered endpoints. Travel must never reveal an attacker's tile.
 * Pure so the view stays cheap: the clock is isolated in MapRaidRoutes and only the
 * active route group re-renders on each tick.
 */
export function buildRaidRoutes(
  raids: readonly Raid[],
  vaults: readonly PlayerVaultMarkerRead[],
  home: MapPoint | null | undefined,
  now: number,
  enabled = true
): RaidRoute[] {
  if (!enabled || !home) return []
  return raids.flatMap((raid) => {
    const vault = vaults.find((candidate) => candidate.vault_id === raid.target_vault_id)
    if (!vault || !raid.created_at || raid.status !== 'TRAVELLING') return []
    const from = raid.incoming ? vault : home
    const to = raid.incoming ? home : vault
    const dx = to.coord_x - from.coord_x
    const dy = to.coord_y - from.coord_y
    const start = parseUtcMs(raid.created_at)
    const duration = Math.max(1, parseUtcMs(raid.resolves_at) - start)
    const progress = Math.max(0, Math.min(1, (now - start) / duration))
    // Bow the track clear of nearby markers. Reciprocal raids bend to opposite sides.
    const length = Math.hypot(dx, dy)
    const bend = Math.min(14, length * 1.6)
    const x = length * progress
    const y = -2 * bend * progress * (1 - progress)
    const heading = (Math.atan2(2 * bend * (2 * progress - 1), length) * 180) / Math.PI
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI
    return [{ raid, from, angle, length, bend, x, y, heading }]
  })
}
