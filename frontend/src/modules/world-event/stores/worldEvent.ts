import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { handleStoreError } from '@/core/utils/errorHandler'
import { bountyTiers } from '../models/weeks'
import { worldEventService, type WorldEvent } from '../services/worldEventService'

export const useWorldEventStore = defineStore('worldEvent', () => {
  const event = ref<WorldEvent | null>(null)
  const loading = ref(false)
  const error = ref<string | null>(null)

  const hasEvent = computed(() => Boolean(event.value?.event_id))

  const progressPercent = computed(() => {
    const target = event.value?.target_amount ?? 0
    if (target <= 0) return 0
    return Math.min(100, Math.round(((event.value?.progress_amount ?? 0) / target) * 100))
  })

  const tiers = computed(() =>
    bountyTiers(event.value?.reward ?? [], event.value?.progress_amount ?? 0)
  )

  /** Never throws: background polls pass `silent` so a flaky tick stays quiet. */
  async function load(vaultId: string, { silent = false } = {}): Promise<void> {
    if (!event.value) loading.value = true
    try {
      event.value = await worldEventService.getEvent(vaultId)
      error.value = null
    } catch (err) {
      if (!silent) error.value = handleStoreError(err, 'Failed to load world event')
    } finally {
      loading.value = false
    }
  }

  return { event, hasEvent, progressPercent, tiers, loading, error, load }
})

export type { WorldEvent }
