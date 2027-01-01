import { describe, expect, it } from 'vite-plus/test'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  QUEST_ROOM_SCENES,
  getQuestRoomPlan,
  getQuestRoomScene,
} from '@/modules/progression/models/questRooms'
import { getQuestConversation, getQuestDialogue } from '@/modules/progression/models/questDialogues'

describe('quest room scenes', () => {
  it('ships an original WebP and matching manifest entry for every quest room', () => {
    const manifest = JSON.parse(
      readFileSync('public/assets/quest-rooms/manifest.json', 'utf8')
    ) as {
      rooms: Record<string, { file: string; width: number; height: number; floor_shift_y?: number }>
    }
    expect(Object.keys(QUEST_ROOM_SCENES)).toHaveLength(89)
    for (const [id, scene] of Object.entries(QUEST_ROOM_SCENES)) {
      expect(scene.id).toBe(id)
      expect(scene.file).toBe(`/assets/quest-rooms/${id}.webp`)
      expect(scene.width).toBe(612 * scene.bays)
      expect(scene.height).toBe(400)
      expect(manifest.rooms[id]).toMatchObject({
        file: scene.file,
        width: scene.width,
        height: scene.height,
      })
      const bytes = readFileSync(`public${scene.file}`)
      expect(bytes.toString('ascii', 0, 4)).toBe('RIFF')
      expect(bytes.toString('ascii', 8, 12)).toBe('WEBP')
    }
    // Only the prefab authored above the floor is moved; a shifted room loses its ceiling.
    expect(
      Object.entries(manifest.rooms)
        .filter(([, room]) => room.floor_shift_y)
        .map(([id]) => id)
    ).toEqual(['mausoleum-l1-r2'])
  })

  it('covers every authored interactive quest dungeon room and rejects unknown rooms', () => {
    const path = resolve('..', 'backend', 'app', 'data', 'exploration', 'quest_dungeons.json')
    expect(existsSync(path)).toBe(true)
    const catalog = JSON.parse(readFileSync(path, 'utf8')) as Record<string, { name: string }[]>
    for (const [title, rooms] of Object.entries(catalog)) {
      expect(getQuestRoomScene(title)).not.toBeNull()
      expect(getQuestRoomPlan(title, null)).not.toBeNull()
      for (const room of rooms) {
        expect(getQuestRoomScene(title, room.name)).not.toBeNull()
      }
    }
    expect(getQuestRoomScene('Unknown quest', 'Laboratory')).toBeNull()
    expect(getQuestRoomScene('Wonders of Science', 'Unknown room')).toBeNull()
    expect(getQuestRoomScene(null)).toBeNull()
  })

  it('maps each conversation beat to the room where it belongs', () => {
    expect(getQuestRoomPlan('Wonders of Nature', 'Ravine')?.dialogueStep).toBeUndefined()
    expect(getQuestRoomPlan('Wonders of Nature', 'Field camp')?.dialogueStep).toBe(1)
    expect(getQuestRoomPlan('Wonders of Science', 'Laboratory')?.dialogueStep).toBeUndefined()
    expect(getQuestRoomPlan('Wonders of Science', 'Research wing')?.dialogueStep).toBe(1)
    expect(getQuestRoomPlan('The De-Buggers', 'Cooling duct')?.dialogueStep).toBeUndefined()
    expect(getQuestRoomPlan('The De-Buggers', 'Test bench')?.dialogueStep).toBe(2)
    expect(getQuestRoomPlan('Vault 789', 'Sales desk')?.dialogueStep).toBe(1)
  })
})

describe('quest dialogue catalog', () => {
  it('extracts beats for only the six authored dungeon quests', () => {
    const raw = readFileSync('src/modules/progression/models/questDialogues.json')
    expect(raw.length).toBeLessThan(50_000)
    const data = JSON.parse(raw.toString('utf8')) as {
      quests: Record<
        string,
        {
          title: string
          conversations: {
            step: number
            npc_start: string[]
            replies: { party?: string; npc?: string }[]
          }[]
        }
      >
    }
    expect(Object.keys(data.quests)).toHaveLength(6)
    for (const entry of Object.values(data.quests)) {
      expect(entry.conversations.length).toBeGreaterThan(0)
      for (const conversation of entry.conversations) {
        expect(conversation.step).toBeGreaterThan(0)
        expect(conversation.npc_start.length + conversation.replies.length).toBeGreaterThan(0)
      }
    }
  })

  it('keeps sequential NPC lines and reply pairs separate', () => {
    const wonders = getQuestConversation('Wonders of Science', 1)
    expect(wonders?.npc_start).toHaveLength(4)
    expect(wonders?.npc_start[0]).toContain('Dr. Hurfburg')
    expect(wonders?.npc_start.at(-1)).toBe('Nuka-Cola Quantum!')
    expect(wonders?.replies).toEqual([])

    const vault789 = getQuestConversation('Vault 789', 1)
    expect(vault789?.replies).toEqual([
      {
        party: 'I found an old advertisement while out and about.',
        npc: expect.stringContaining('I remember those!'),
      },
    ])

    const debuggers = getQuestConversation('The De-Buggers', 1)
    expect(debuggers?.npc_start).toHaveLength(4)
    expect(debuggers?.replies).toHaveLength(3)
    expect(debuggers?.replies[0]).toEqual({
      party: "What's your game about?",
      npc: "It's a Vault simulator. We're calling it “Nuclear Bunker.”",
    })
    expect(debuggers?.replies[1]?.party).toContain('silly game')
    expect(getQuestDialogue('The De-Buggers')?.conversations).toHaveLength(2)
    expect(getQuestConversation('Wonders of Science', 99)).toBeNull()
    expect(getQuestDialogue('Unknown quest')).toBeNull()
  })
})
