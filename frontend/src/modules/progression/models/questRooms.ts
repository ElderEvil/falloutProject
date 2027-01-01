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

export interface DungeonRoomPlan {
  scene: QuestRoomSceneId
  dialogueStep?: number
}

export const QUEST_ROOM_SCENES: Record<string, QuestRoomScene> = roomIndex.rooms

// Explicit room-to-APK-prefab and dialogue-step mapping for the authored interactive
// dungeon rooms. Room names are the backend dungeon catalog's room labels; a room
// without an entry keeps the plain terminal backdrop.
const DUNGEON_ROOMS: Record<string, Record<string, DungeonRoomPlan>> = {
  'wonders of science': {
    laboratory: { scene: 'vault-l1-r2' },
    'research wing': { scene: 'robco-l2-r2', dialogueStep: 1 },
  },
  'wonders of nature': {
    ravine: { scene: 'cave-l1-r3' },
    nest: { scene: 'cave-l2-r2' },
    'field camp': { scene: 'cave-l3-r2', dialogueStep: 1 },
  },
  'wonders of technology': {
    checkpoint: { scene: 'industrial-l1-r2' },
    tripwire: { scene: 'industrial-l2-r2' },
    'guard post': { scene: 'industrial-l3-r2' },
    workshop: { scene: 'industrial-l4-r2', dialogueStep: 1 },
  },
  "can't stop the signal": {
    'listening post': { scene: 'robco-l1-r2' },
    'roof access': { scene: 'robco-l2-r2' },
    'repeater box': { scene: 'robco-l1-r3', dialogueStep: 1 },
  },
  'the de-buggers': {
    'vault 505 playtest lab': { scene: 'vault-l1-r2', dialogueStep: 1 },
    'cooling duct': { scene: 'industrial-l2-r2' },
    'test bench': { scene: 'vault-l2-r2', dialogueStep: 2 },
  },
  'vault 789': {
    'model apartment': { scene: 'vault-l3-r2' },
    'freight lift': { scene: 'vault-l1-r3' },
    'records office': { scene: 'vault-l2-r3' },
    'sales desk': { scene: 'vault-l3-r3', dialogueStep: 1 },
  },
}

const normalize = (value: string) => value.trim().toLowerCase().replace(/\s+/g, ' ')

/** Resolve the scene and optional dialogue step for a dungeon room. */
export function getQuestRoomPlan(
  questTitle: string | null | undefined,
  roomName?: string | null
): DungeonRoomPlan | null {
  if (!questTitle) return null
  const rooms = DUNGEON_ROOMS[normalize(questTitle)]
  if (!rooms) return null
  if (!roomName) return Object.values(rooms)[0] ?? null
  return rooms[normalize(roomName)] ?? null
}

/** Resolve the APK quest room scene for a dungeon room, or the quest's first room. */
export function getQuestRoomScene(
  questTitle: string | null | undefined,
  roomName?: string | null
): QuestRoomScene | null {
  const plan = getQuestRoomPlan(questTitle, roomName)
  return plan ? (QUEST_ROOM_SCENES[plan.scene] ?? null) : null
}

/** Conversation step shown in a dungeon room, when that room owns a dialogue beat. */
export function getQuestDialogueStep(
  questTitle: string | null | undefined,
  roomName?: string | null
): number | null {
  return getQuestRoomPlan(questTitle, roomName)?.dialogueStep ?? null
}
