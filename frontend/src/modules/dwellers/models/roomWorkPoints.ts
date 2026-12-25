import { UNITS_PER_ROOM } from '@/modules/rooms/models/grid'
import roomWorkPointData from './roomWorkPoints.json'

// Horizontal work-station fractions extracted from the APK RoomDwellerPosition
// path endpoints and projected through the APK room scene camera. Rows are
// merged sections (1/2/3 bays), then tiers, with one point per worker slot.
type RoomWorkPointTable = Record<string, Record<string, Record<string, number[]>>>
const roomPoints = (roomWorkPointData as { rooms: RoomWorkPointTable }).rooms
const ROOM_ALIASES: Record<string, string> = { storage: 'storage room' }

function nearestKey(keys: number[], wanted: number) {
  return keys.reduce((best, key) => (Math.abs(key - wanted) < Math.abs(best - wanted) ? key : best))
}

export function workPoints(
  room: { name: string; tier?: number; size?: number | null; size_min?: number | null } | undefined,
  width: number,
  height: number
) {
  if (!room) return []
  const name = room.name.trim().toLowerCase()
  const table = roomPoints[ROOM_ALIASES[name] ?? name]
  if (!table) return []
  const segments = Math.min(
    3,
    Math.max(1, Math.ceil((room.size ?? room.size_min ?? UNITS_PER_ROOM) / UNITS_PER_ROOM))
  )
  const sectionKey = String(nearestKey(Object.keys(table).map(Number), segments))
  const tiers = table[sectionKey]
  if (!tiers) return []
  const tier = Math.min(3, Math.max(1, Math.round(room.tier ?? 1)))
  const anchors = tiers[String(nearestKey(Object.keys(tiers).map(Number), tier))]
  if (!anchors) return []
  // object-fit:cover centres the 612 * bays / 400 scene artwork. Discard cropped machines.
  const paintedWidth = Math.max(width, (height * (612 * segments)) / 400)
  return anchors
    .map((x) => width / 2 + (x - 0.5) * paintedWidth)
    .filter((x) => x >= 0 && x <= width)
}
