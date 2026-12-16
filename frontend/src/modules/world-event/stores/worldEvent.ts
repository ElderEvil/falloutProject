import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { handleStoreError } from '@/core/utils/errorHandler'
import { bountyTiers } from '../models/weeks'
import { worldEventService, type WorldEvent } from '../services/worldEventService'

export const useWorldEventStore = defineStore('worldEvent', () => {
  const event = ref<WorldEvent | null>(null)
  /** The vault `event` was read for: the personal share belongs to that vault only. */
  const vaultId = ref<string | null>(null)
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

  let latest = 0

  /** Never throws: background polls pass `silent` so a flaky tick stays quiet. A response for an
   * older request (another vault) is dropped. */
  async function load(forVault: string, { silent = false } = {}): Promise<void> {
    const request = ++latest
    if (!event.value || vaultId.value !== forVault) loading.value = true
    try {
      const result = await worldEventService.getEvent(forVault)
      if (request !== latest) return
      event.value = result
      vaultId.value = forVault
      error.value = null
    } catch (err) {
      if (request === latest && !silent)
        error.value = handleStoreError(err, 'Failed to load world event')
    } finally {
      if (request === latest) loading.value = false
    }
  }

  return { event, vaultId, hasEvent, progressPercent, tiers, loading, error, load }
})

export type { WorldEvent }
