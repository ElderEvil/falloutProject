import { computed, type WritableComputedRef } from 'vue'
import { useRoute, useRouter } from 'vue-router'

/**
 * A preview's state kept in the URL query, so a link reopens the same scenario. Unknown values
 * fall back; the fallback itself is left out of the URL to keep plain links plain.
 */
export function useDevQuery<T extends string>(
  key: string,
  allowed: readonly T[],
  fallback: T
): WritableComputedRef<T> {
  const route = useRoute()
  const router = useRouter()
  return computed({
    get: () => {
      const value = route.query[key]
      return allowed.find((option) => option === value) ?? fallback
    },
    set: (value) => {
      void router.replace({
        query: { ...route.query, [key]: value === fallback ? undefined : value },
      })
    },
  })
}
