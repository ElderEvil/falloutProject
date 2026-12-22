import { computed, type ComputedRef } from 'vue'
import { getActivePinia } from 'pinia'
import { useProfileStore } from '@/modules/profile/stores/profile'

/**
 * Whether the player opted into the classic legendary portraits. Missing
 * preference (or no active profile/pinia, e.g. isolated component tests) means
 * the new art (false).
 */
export function useClassicLegendaryPortraits(): ComputedRef<boolean> {
  const pinia = getActivePinia()
  if (!pinia) return computed(() => false)
  const profileStore = useProfileStore(pinia)
  return computed(() => profileStore.profile?.preferences?.classic_legendary_portraits === true)
}
