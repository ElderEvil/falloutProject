import { onBeforeUnmount, watch, type Ref } from 'vue'
import { useRoute } from 'vue-router'
import { clearDiagnostics, diagnostics, listenForErrors } from '@/core/utils/bugDiagnostics'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { submitBugReport } from '../services/bugReportService'

// Install before the first screen renders. Only the manual dialog needs a lazy chunk.
export function useBugReports(vaultId: Ref<string>) {
  const auth = useAuthStore()
  const route = useRoute()
  const snapshot = () => diagnostics(route.matched.at(-1)?.path || 'unknown', vaultId.value)
  let scope = new AbortController()
  const stop = listenForErrors((description) => {
    const { signal } = scope
    void submitBugReport({ description, context: snapshot() }, undefined, signal).catch(() => {
      if (!signal.aborted) console.warn('Automatic bug report unavailable')
    })
  })
  watch(
    [() => auth.sessionGeneration, () => auth.user?.id, vaultId],
    () => {
      scope.abort()
      scope = new AbortController()
      clearDiagnostics()
    },
    { flush: 'sync' }
  )
  onBeforeUnmount(() => {
    scope.abort()
    stop()
  })
  return snapshot
}
