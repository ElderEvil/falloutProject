import type { Room } from './room'
import { isCorridor } from './roomParts'
import gridImages from './roomGridImages.json'

/** Curated backgrounds shared by room previews and grid cells. */
export const ARENA_DETAIL_SCENES: Record<number, string> = {
  1: '/assets/room-scenes/arena-cartoon-tier-1-v1.webp',
  2: '/assets/room-scenes/arena-cartoon-tier-2-v1.webp',
  3: '/assets/room-scenes/arena-cartoon-tier-3-v1.webp',
}

export const RESPONSE_DETAIL_SCENES: Record<number, string> = {
  3: '/assets/room-scenes/response-bay-size-3-v1.webp',
  6: '/assets/room-scenes/response-bay-size-6-v1.webp',
  9: '/assets/room-scenes/response-bay-size-9-v1.webp',
}

type SceneRoom = Pick<Room, 'name' | 'category' | 'tier'> & Partial<Pick<Room, 'size' | 'size_min'>>

export function getRoomDetailScene(room: SceneRoom | null): string | null {
  if (!room || ![1, 2, 3].includes(room.tier)) return null
  if (isCorridor(room)) return '/assets/room-scenes/corridor-v2.webp'
  if (room.category.toLowerCase() === 'response')
    return RESPONSE_DETAIL_SCENES[room.size ?? room.size_min ?? 3] ?? null
  return room.name.trim().toLowerCase() === 'arena' && room.category.toLowerCase() === 'arena'
    ? (ARENA_DETAIL_SCENES[room.tier] ?? null)
    : null
}

/** Smaller, content-addressed variants for the grid; detail views keep the source artwork. */
export function getRoomGridScene(room: SceneRoom & Pick<Room, 'image_url'>): string | null {
  return gridSceneForSource(getRoomDetailScene(room) ?? room.image_url)
}

export function gridSceneForSource(source?: string | null): string | null {
  return source ? ((gridImages as Record<string, string>)[source] ?? null) : null
}
