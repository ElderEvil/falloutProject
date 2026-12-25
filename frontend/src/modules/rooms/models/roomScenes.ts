import type { Room } from './room'
import { isCorridor } from './roomParts'
import gridImages from './roomGridImages.json'
import apkSceneIndex from './apkRoomScenes.json'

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

type ApkSceneIndex = {
  rooms: Record<string, Record<string, Record<string, string>>>
  icons: Record<string, string>
  aspects: Record<string, number>
}

const sceneIndex = apkSceneIndex as ApkSceneIndex
const SCENE_ALIASES: Record<string, string> = {
  'living quarters': 'living room',
  storage: 'storage room',
}
const normalizeName = (name: string) => {
  const normalized = name.trim().toLowerCase()
  return SCENE_ALIASES[normalized] ?? normalized
}

type SceneRoom = Pick<Room, 'name' | 'category' | 'tier'> &
  Partial<Pick<Room, 'size' | 'size_min' | 'room_style'>>

/** The Elevator (1 unit) finds nothing here on purpose: its pack scene is an unlit grey layer. */
function getApkRoomScene(room: SceneRoom | null): string | null {
  if (!room || ![1, 2, 3].includes(room.tier)) return null
  // The APK pack only carries the standard room art; themed variants keep the
  // backend-configured image_url fallback.
  if (room.room_style && room.room_style !== 'default') return null
  return (
    sceneIndex.rooms[normalizeName(room.name)]?.[String(room.tier)]?.[
      String(room.size ?? room.size_min ?? 3)
    ] ?? null
  )
}

export function getRoomDetailScene(room: SceneRoom | null): string | null {
  if (!room || ![1, 2, 3].includes(room.tier)) return null
  if (isCorridor(room)) return '/assets/room-scenes/corridor-v2.webp'
  if (room.category.toLowerCase() === 'response')
    return RESPONSE_DETAIL_SCENES[room.size ?? room.size_min ?? 3] ?? null
  if (room.name.trim().toLowerCase() === 'arena' && room.category.toLowerCase() === 'arena')
    return ARENA_DETAIL_SCENES[room.tier] ?? null
  return getApkRoomScene(room)
}

/** Known aspect ratio for an extracted APK scene URL before the image loads. */
export function getKnownRoomSceneAspect(url?: string | null): number | null {
  return url ? (sceneIndex.aspects[url] ?? null) : null
}

/** APK tile artwork for build-menu room templates when one exists. */
export function getRoomIconScene(room: Pick<Room, 'name'> | null): string | null {
  return room ? (sceneIndex.icons[normalizeName(room.name)] ?? null) : null
}

/** Smaller, content-addressed variants for the grid; detail views keep the source artwork. */
export function getRoomGridScene(room: SceneRoom & Pick<Room, 'image_url'>): string | null {
  return gridSceneForSource(getRoomDetailScene(room) ?? room.image_url)
}

export function gridSceneForSource(source?: string | null): string | null {
  return source ? ((gridImages as Record<string, string>)[source] ?? null) : null
}
