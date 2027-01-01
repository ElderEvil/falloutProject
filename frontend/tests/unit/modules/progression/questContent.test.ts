import { describe, expect, it } from 'vite-plus/test'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { QUEST_ROOM_SCENES, getQuestRoomScene } from '@/modules/progression/models/questRooms'
import { getQuestConversation, getQuestDialogue } from '@/modules/progression/models/questDialogues'

describe('quest room scenes', () => {
  it('ships an original WebP and matching manifest entry for every quest room', () => {
    const manifest = JSON.parse(
      readFileSync('public/assets/quest-rooms/manifest.json', 'utf8')
    ) as { rooms: Record<string, { file: string; width: number; height: number }> }
    expect(Object.keys(QUEST_ROOM_SCENES).length).toBeGreaterThanOrEqual(80)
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
  })

  it('covers every authored interactive quest dungeon room and rejects unknown rooms', () => {
    const path = resolve('..', 'backend', 'app', 'data', 'exploration', 'quest_dungeons.json')
    expect(existsSync(path)).toBe(true)
    const catalog = JSON.parse(readFileSync(path, 'utf8')) as Record<string, { name: string }[]>
    for (const [title, rooms] of Object.entries(catalog)) {
      expect(getQuestRoomScene(title)).not.toBeNull()
      for (const room of rooms) {
        expect(getQuestRoomScene(title, room.name)).not.toBeNull()
      }
    }
    expect(getQuestRoomScene('Unknown quest', 'Laboratory')).toBeNull()
    expect(getQuestRoomScene('Wonders of Science', 'Unknown room')).toBeNull()
    expect(getQuestRoomScene(null)).toBeNull()
  })
})

describe('quest dialogue catalog', () => {
  it('extracts the APK conversations for the authored dungeon quests', () => {
    const lines = getQuestConversation('Wonders of Science', 1)?.lines ?? []
    expect(lines.map((line) => line.speaker)).toEqual(['npc', 'npc', 'npc', 'npc'])
    expect(lines[0]?.text).toContain('Dr. Hurfburg')
    expect(lines.at(-1)?.text).toBe('Nuka-Cola Quantum!')

    const vault789 = getQuestConversation('Vault 789', 1)?.lines ?? []
    expect(vault789.some((line) => line.speaker === 'party')).toBe(true)
    expect(getQuestDialogue('The De-Buggers')?.raider_lines).toHaveLength(3)
    expect(getQuestConversation('Wonders of Science', 99)).toBeNull()
    expect(getQuestDialogue('Unknown quest')).toBeNull()
  })

  it('stores non-empty conversations for every matched quest', () => {
    const data = JSON.parse(
      readFileSync('src/modules/progression/models/questDialogues.json', 'utf8')
    ) as {
      quests: Record<
        string,
        {
          title: string
          conversations: { step: number; lines: unknown[] }[]
          raider_lines?: string[]
        }
      >
    }
    const entries = Object.values(data.quests)
    expect(entries.length).toBeGreaterThan(200)
    for (const entry of entries) {
      expect(entry.conversations.length > 0 || (entry.raider_lines?.length ?? 0) > 0).toBe(true)
      for (const conversation of entry.conversations) {
        expect(conversation.step).toBeGreaterThan(0)
        expect(conversation.lines.length).toBeGreaterThan(0)
      }
    }
  })
})
