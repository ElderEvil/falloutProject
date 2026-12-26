export interface OverseerResourceWarning {
  type: string
  message: string
  to?: string
}

export interface OverseerBriefingData {
  vaultNumber: number
  // Required: an omitted flag would render "systems nominal" for a paused vault.
  isPaused: boolean
  activeIncidentCount: number
  activeExplorationCount: number
  trainingCount: number
  questingCount: number
  unassignedCount: number
  populationUtilization: number
  happiness: number
  resourceWarnings: OverseerResourceWarning[]
  dwellersPath: string
  happinessPath: string
  explorationPath: string
  trainingPath: string
  questsPath: string
}

export const ATTENTION_LIMIT = 3
