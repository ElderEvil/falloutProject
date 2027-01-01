import roomIndex from './questRoomScenes.json'

export type QuestRoomSceneId = keyof typeof roomIndex.rooms

export interface QuestRoomScene {
  id: string
  family: string
  label: string
  level: number
  bays: number
  size: number
  width: number
  height: number
  file: string
}

type RoomIndex = { source: string; rooms: Record<string, QuestRoomScene> }

export const QUEST_ROOM_SCENES = (roomIndex as RoomIndex).rooms

// Explicit room-to-APK-prefab mapping for the authored interactive dungeon rooms.
// Room names are the backend dungeon catalog's room labels; a room without an entry
// keeps the plain terminal backdrop.
const DUNGEON_SCENES: Record<string, Record<string, QuestRoomSceneId>> = {
  'wonders of science': {
    laboratory: 'vault-l1-r2',
    'research wing': 'robco-l2-r2',
  },
  'wonders of nature': {
    ravine: 'cave-l1-r3',
    nest: 'cave-l2-r2',
    'field camp': 'cave-l3-r2',
  },
  'wonders of technology': {
    checkpoint: 'industrial-l1-r2',
    tripwire: 'industrial-l2-r2',
    'guard post': 'industrial-l3-r2',
    workshop: 'industrial-l4-r2',
  },
  "can't stop the signal": {
    'listening post': 'robco-l1-r2',
    'roof access': 'robco-l2-r2',
    'repeater box': 'robco-l1-r3',
  },
  'the de-buggers': {
    'vault 505 playtest lab': 'vault-l1-r2',
    'cooling duct': 'industrial-l2-r2',
    'test bench': 'vault-l2-r2',
  },
  'vault 789': {
    'model apartment': 'vault-l3-r2',
    'freight lift': 'vault-l1-r3',
    'records office': 'vault-l2-r3',
    'sales desk': 'vault-l3-r3',
  },
}

const normalize = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ')

/** Resolve the APK quest room scene for a dungeon room, or the quest's first room. */
export function getQuestRoomScene(
  questTitle: string | null | undefined,
  roomName?: string | null
): QuestRoomScene | null {
  if (!questTitle) return null
  const rooms = DUNGEON_SCENES[normalize(questTitle)]
  if (!rooms) return null
  const sceneId = roomName ? rooms[normalize(roomName)] : Object.values(rooms)[0]
  return sceneId ? (QUEST_ROOM_SCENES[sceneId] ?? null) : null
}
