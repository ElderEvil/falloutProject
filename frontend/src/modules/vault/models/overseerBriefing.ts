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

export const getOverseerAttentionCount = (briefing: OverseerBriefingData): number =>
  Math.min(
    ATTENTION_LIMIT,
    Number(briefing.activeIncidentCount > 0) +
      briefing.resourceWarnings.length +
      Number(briefing.unassignedCount > 0) +
      Number(briefing.populationUtilization >= 90) +
      Number(briefing.happiness < 50)
  )
