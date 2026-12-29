import { useAuthStore } from '@/modules/auth/stores/auth'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import * as objectiveService from '../services/objectiveService'
import {
  currentObjective,
  isOfficeObjective,
  isObjectiveClaimable,
  type Objective,
  type ObjectiveCreate,
} from '../models/objective'
import { refreshNukaColaCount } from '@/modules/vault/composables/useNukaColaCount'

export const useObjectivesStore = defineStore('objectives', () => {
  // State
  const objectives = ref<Objective[]>([])
  const objectivesVaultId = ref<string | null>(null)
  const currentStarter = computed(() => {
    const next = currentObjective(objectives.value)
    return next?.category === 'starter' ? next : null
  })
  const objectivesUnlocked = computed(
    () =>
      !currentStarter.value ||
      objectives.value.some((item) => isOfficeObjective(item) && item.is_completed)
  )
  const claimableObjectives = computed(() =>
    objectives.value.filter(
      (item) =>
        (item.category === 'starter' || objectivesUnlocked.value) && isObjectiveClaimable(item)
    )
  )

  let fetchGeneration = 0

  function captureSession() {
    const vault = useVaultStore()
    const auth = useAuthStore()
    const generation = vault.currentSessionGeneration()
    const session = auth.sessionGeneration
    return () =>
      generation === vault.currentSessionGeneration() && session === auth.sessionGeneration
  }

  // Actions
  async function fetchObjectives(vaultId: string, skip = 0, limit = 100): Promise<void> {
    const isCurrent = captureSession()
    const generation = ++fetchGeneration
    if (objectivesVaultId.value !== vaultId) objectives.value = []
    objectivesVaultId.value = vaultId
    const objectivesData = await objectiveService.fetchObjectives(vaultId, skip, limit)
    if (generation === fetchGeneration && isCurrent()) objectives.value = objectivesData
  }

  async function addObjective(vaultId: string, objectiveData: ObjectiveCreate): Promise<void> {
    await objectiveService.addObjective(vaultId, objectiveData)
    await fetchObjectives(vaultId)
  }

  async function getObjective(vaultId: string, objectiveId: string): Promise<Objective> {
    return objectiveService.getObjective(vaultId, objectiveId)
  }

  async function completeObjective(vaultId: string, objectiveId: string): Promise<Objective> {
    const objective = objectives.value.find((item) => item.id === objectiveId)
    if (!objective) throw new Error('Objective no longer available')
    ++fetchGeneration
    const isCurrent = captureSession()
    const progress = await objectiveService.claimObjective(vaultId, objectiveId)
    const completed = { ...objective, ...progress }
    if (!isCurrent()) return completed
    void refreshNukaColaCount(vaultId)
    if (objectivesVaultId.value === vaultId) {
      ++fetchGeneration
      const index = objectives.value.findIndex((item) => item.id === objectiveId)
      if (index !== -1) objectives.value[index] = completed
      // Claiming an achievement unlocks the next stage server-side.
      if (objective.category === 'achievement') await fetchObjectives(vaultId)
    }
    return completed
  }

  async function updateProgress(
    vaultId: string,
    objectiveId: string,
    progress: number
  ): Promise<Objective> {
    const updated = await objectiveService.updateProgress(vaultId, objectiveId, progress)
    const index = objectives.value.findIndex((obj) => obj.id === objectiveId)
    if (index !== -1) {
      objectives.value[index] = updated
    }
    return updated
  }

  return {
    objectives,
    objectivesVaultId,
    currentStarter,
    objectivesUnlocked,
    claimableObjectives,
    fetchObjectives,
    addObjective,
    getObjective,
    completeObjective,
    captureSession,
    updateProgress,
  }
})
