import type { components } from '@/core/types/api.generated'

// Re-export generated API types
export type ChatMessage = components['schemas']['ChatMessage']
export type HappinessImpact = components['schemas']['HappinessImpact']
export type ActionSuggestion =
  | components['schemas']['AssignToRoomAction']
  | components['schemas']['StartTrainingAction']
  | components['schemas']['StartExplorationAction']
  | components['schemas']['RecallExplorationAction']
  | components['schemas']['RequestStimpakAction']
  | components['schemas']['RequestRadawayAction']
  | components['schemas']['BioAddendumAction']
  | components['schemas']['NoAction']

// Individual action types for type guards
export type AssignToRoomAction = components['schemas']['AssignToRoomAction']
export type StartTrainingAction = components['schemas']['StartTrainingAction']
export type StartExplorationAction = components['schemas']['StartExplorationAction']
export type RecallExplorationAction = components['schemas']['RecallExplorationAction']

// Dev diagnostics returned only when a chat turn opts in with ?debug=true.
export type ChatDebug = components['schemas']['ChatDebug']
export type ChatGuardrailDebug = components['schemas']['ChatGuardrailDebug']
export type RequestStimpakAction = components['schemas']['RequestStimpakAction']
export type RequestRadawayAction = components['schemas']['RequestRadawayAction']
export type BioAddendumAction = components['schemas']['BioAddendumAction']
export type NoAction = components['schemas']['NoAction']

// Lightweight happiness data from chat history (only delta + reason stored)
export interface HappinessImpactDisplay {
  delta: number
  reason_text: string
}

export interface MapDiscovery {
  locationId: string
  name: string
}

// Extended message type for frontend display
export interface ChatMessageDisplay {
  type: 'user' | 'dweller'
  content: string
  messageId?: string // Backend dweller_message_id for correlation with WebSocket events
  timestamp?: Date
  fromHistory?: boolean
  /** Local to this open conversation. History never carries model diagnostics. */
  debug?: ChatDebug & {
    transport: 'HTTP' | 'WebSocket'
    elapsedMs: number
    firstTokenMs?: number
  }
  audioUrl?: string
  audioDuration?: number
  happinessImpact?: HappinessImpact | HappinessImpactDisplay | null
  unlockedPlaces?: MapDiscovery[]
  actionSuggestion?: ActionSuggestion | null
  error?: string
}
