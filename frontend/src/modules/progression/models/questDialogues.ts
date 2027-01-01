import dialogueIndex from './questDialogues.json'

export interface QuestDialogueReply {
  party?: string
  npc?: string
}

export interface QuestDialogueConversation {
  step: number
  npc_start: string[]
  replies: QuestDialogueReply[]
}

export interface QuestDialogueEntry {
  apk_id: string
  title: string
  conversations: QuestDialogueConversation[]
}

const index: { source: string; quests: Record<string, QuestDialogueEntry> } = dialogueIndex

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
