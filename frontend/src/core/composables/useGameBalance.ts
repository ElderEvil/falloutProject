import { computed, ref } from 'vue'
import { ApiError, apiGet } from '@/core/utils/api'
import { handleStoreError } from '@/core/utils/errorHandler'

/** What a SPECIAL point takes to learn, in seconds. */
export interface TrainingSettings {
  base_duration_seconds: number
  per_level_increase_seconds: number
  tier_1_multiplier: number
  tier_2_multiplier: number
  tier_3_multiplier: number
}

interface GameBalanceResponse {
  training?: TrainingSettings
  resource?: {
    base_production_rate?: number
    happiness_output_per_point?: number
    junior_worker_output_multiplier?: number
  }
  breeding?: { child_growth_duration_hours?: number }
  rush?: {
    happiness_delta?: number
    xp_per_worker?: number
  }
}

const BALANCE_LOAD_ATTEMPTS = 3

// Live backend value; null until /balance answers. No hardcoded fallback so the
// room UI can never drift from ResourceConfig again (see useRoomProduction).
const baseProductionRateSetting = ref<number | null>(null)
// Absent on a backend that predates the mechanic, and absence means "off" there.
const happinessOutputPerPointSetting = ref<number>(0)
const juniorWorkerOutputSetting = ref<number>(0)
const rushHappinessDeltaSetting = ref<number | null>(null)
const rushXpPerWorkerSetting = ref<number | null>(null)
const childGrowthHours = ref<number | null>(null)
const trainingSettings = ref<TrainingSettings | null>(null)
let loadPromise: Promise<void> | null = null

async function fetchGameBalance(): Promise<void> {
  for (let attempt = 1; attempt <= BALANCE_LOAD_ATTEMPTS; attempt += 1) {
    try {
      const settings = await apiGet<GameBalanceResponse>('/api/v1/game/balance')
      const rate = settings?.resource?.base_production_rate
      if (typeof rate !== 'number')
        throw new Error('Game balance response has no base production rate')
      const happinessDelta = settings?.rush?.happiness_delta
      const xpPerWorker = settings?.rush?.xp_per_worker
      const happinessPerPoint = settings?.resource?.happiness_output_per_point
      childGrowthHours.value = settings.breeding?.child_growth_duration_hours ?? null
      trainingSettings.value = settings.training ?? null
      baseProductionRateSetting.value = rate
      happinessOutputPerPointSetting.value =
        typeof happinessPerPoint === 'number' ? happinessPerPoint : 0
      juniorWorkerOutputSetting.value = settings.resource?.junior_worker_output_multiplier ?? 0
      rushHappinessDeltaSetting.value = typeof happinessDelta === 'number' ? happinessDelta : null
      rushXpPerWorkerSetting.value = typeof xpPerWorker === 'number' ? xpPerWorker : null
      return
    } catch (error: unknown) {
      if (attempt === BALANCE_LOAD_ATTEMPTS || !isRetryableBalanceError(error)) {
        handleStoreError(error, 'Failed to load game balance settings')
        return
      }
    }
  }
}

function isRetryableBalanceError(error: unknown): boolean {
  // Client errors repeat identically — only network failures (no status) and
  // server errors are worth another attempt.
  if (error instanceof ApiError) return error.status === null || error.status >= 500
  return true
}

function loadGameBalance(): void {
  if (baseProductionRateSetting.value !== null || loadPromise !== null) return
  loadPromise = fetchGameBalance().finally(() => {
    loadPromise = null
  })
}

export function useGameBalance() {
  loadGameBalance()
  return {
    training: computed(() => trainingSettings.value),
    childGrowthHours: computed(() => childGrowthHours.value),
    baseProductionRate: computed(() => baseProductionRateSetting.value),
    happinessOutputPerPoint: computed(() => happinessOutputPerPointSetting.value),
    juniorWorkerOutput: computed(() => juniorWorkerOutputSetting.value),
    rushHappinessDelta: computed(() => rushHappinessDeltaSetting.value),
    rushXpPerWorker: computed(() => rushXpPerWorkerSetting.value),
  }
}
