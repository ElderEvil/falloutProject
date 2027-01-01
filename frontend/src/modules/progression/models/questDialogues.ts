import dialogueIndex from './questDialogues.json'

export type QuestDialogueSpeaker = 'npc' | 'party'

export interface QuestDialogueLine {
  speaker: QuestDialogueSpeaker
  text: string
}

export interface QuestDialogueConversation {
  step: number
  lines: QuestDialogueLine[]
}

export interface QuestDialogueEntry {
  apk_id: string
  title: string
  conversations: QuestDialogueConversation[]
  raider_lines?: string[]
}

type DialogueIndex = { source: string; quests: Record<string, QuestDialogueEntry> }

const index = dialogueIndex as DialogueIndex

/** Authored APK conversation data for a catalog quest title, when the APK has one. */
export function getQuestDialogue(title?: string | null): QuestDialogueEntry | null {
  if (!title) return null
  return index.quests[title.trim().toLowerCase()] ?? null
}

/** One conversation step for a quest, used as the room's dialogue beat. */
export function getQuestConversation(
  title: string | null | undefined,
  step: number
): QuestDialogueConversation | null {
  return getQuestDialogue(title)?.conversations.find((entry) => entry.step === step) ?? null
}
