import { computed, shallowRef, watch } from 'vue'
import type { ComputedRef, ShallowRef } from 'vue'
import { getErrorMessage } from '@/core/types/utils'

interface WidgetQueryOptions<T> {
  /** Requests run only while the panel is open. */
  isOpen: () => boolean
  /** The ledger an answer must belong to; changing it invalidates in-flight answers. */
  scope: () => string
  fetch: () => Promise<T>
}

/**
 * One request per open, and only the newest answer may write state.
 *
 * The token alone is not enough: a closed panel starts no replacement request, so
 * a slow reply for the previous vault would still land. Moving the token on the
 * scope change — not just on a new load — closes that window.
 */
export interface WidgetQuery<T> {
  data: ShallowRef<T | null>
  loading: ShallowRef<boolean>
  error: ShallowRef<string | null>
  showSkeleton: ComputedRef<boolean>
  load: () => Promise<void>
}

export function useWidgetQuery<T>(options: WidgetQueryOptions<T>): WidgetQuery<T> {
  const data: ShallowRef<T | null> = shallowRef<T | null>(null)
  const loading = shallowRef(false)
  const error = shallowRef<string | null>(null)
  let token = 0

  // A refetch keeps the stale-but-real data on screen; only the first load is a skeleton.
  const showSkeleton = computed(() => loading.value && data.value === null)

  async function load(): Promise<void> {
    const mine = ++token
    loading.value = true
    error.value = null
    try {
      const response = await options.fetch()
      if (mine !== token) return
      data.value = response
    } catch (cause) {
      if (mine !== token) return
      error.value = getErrorMessage(cause)
    } finally {
      if (mine === token) loading.value = false
    }
  }

  watch(
    () => [options.isOpen(), options.scope()] as const,
    ([isOpen], previous) => {
      if (previous && previous[1] !== options.scope()) {
        token += 1
        data.value = null
        loading.value = false
      }
      if (isOpen) void load()
    },
    { immediate: true }
  )

  return { data, loading, error, showSkeleton, load }
}
