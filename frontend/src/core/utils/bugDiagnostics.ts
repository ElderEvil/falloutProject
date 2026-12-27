import { ref } from 'vue'

export const bugReportOpen = ref(false)
const failures: { method: string; resource: string; status: number | null; request_id?: string }[] =
  []
const errors: string[] = []
export let diagnosticGeneration = 0

export function recordFailure(
  method: string,
  url: string,
  status: number | null,
  requestId: unknown
) {
  // Only the API group, never path parameters, query strings, headers or request bodies.
  const resource = url.match(/^\/api\/v1\/([a-z_-]+)(?:[/?]|$)/)?.[1]
  if (!resource || resource === 'bug-reports') return
  const request_id =
    typeof requestId === 'string' && /^[\w-]{1,80}$/.test(requestId) ? requestId : undefined
  failures.unshift({ method, resource, status, request_id })
  failures.length = Math.min(failures.length, 5)
}

export function clearDiagnostics() {
  diagnosticGeneration++
  failures.length = errors.length = 0
  bugReportOpen.value = false
}

export function diagnostics(route: string, vaultId: string) {
  return {
    route,
    app_version: __APP_VERSION__,
    vault_id: /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(vaultId) ? vaultId : null,
    failed_requests: failures.slice(),
    console_errors: errors.slice(),
  }
}

// A stack location is useful for grouping without forwarding arbitrary player text or credentials.
function signature(value: unknown, skipFrames = 0) {
  if (!(value instanceof Error)) return 'Unknown error'
  const type = /^(Type|Range|Reference|Syntax|URI|Eval)?Error$/.test(value.name)
    ? value.name
    : 'Error'
  const frame =
    typeof value.stack === 'string'
      ? Array.from(
          value.stack.matchAll(
            /^(?:\s*at .*|[^\n]*@)https?:\/\/[^\s?]+\/([\w.-]+\.(?:js|ts|vue):\d+:\d+)/gm
          )
        )[skipFrames]?.[1]
      : undefined
  return frame ? type + ' at ' + frame.slice(0, 100) : type
}

export function listenForErrors(report: (description: string) => void) {
  const original = console.error
  const log: typeof console.error = (...args) => {
    original.apply(console, args)
    const cause = args.find((value) => value instanceof Error)
    // For string-only logs, skip the wrapper frame and keep only the caller's location.
    errors.unshift(cause ? signature(cause) : signature(new Error(), 1))
    errors.length = Math.min(errors.length, 5)
  }
  console.error = log
  const sent = new Set<string>()
  function send(description: string) {
    // Leave plenty of the server's 10/minute allowance for manual submissions.
    if (sent.size >= 3 || sent.has(description)) return
    sent.add(description)
    report(description)
  }
  function onError(event: ErrorEvent) {
    if (!event.error && !event.lineno) return
    send(`Browser error: ${signature(event.error)} (line ${event.lineno})`)
  }
  function onRejection(event: PromiseRejectionEvent) {
    send('Unhandled rejection: ' + signature(event.reason))
  }
  window.addEventListener('error', onError)
  window.addEventListener('unhandledrejection', onRejection)
  return () => {
    if (console.error === log) console.error = original
    window.removeEventListener('error', onError)
    window.removeEventListener('unhandledrejection', onRejection)
    clearDiagnostics()
  }
}
