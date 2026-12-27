import { afterEach, expect, test, vi } from 'vite-plus/test'
import {
  clearDiagnostics,
  diagnostics,
  listenForErrors,
  recordFailure,
} from '@/core/utils/bugDiagnostics'

afterEach(clearDiagnostics)

test('keeps five recent failures without private URLs or report submissions', () => {
  for (let i = 0; i < 7; i++)
    recordFailure('get', '/api/v1/users/private?key=secret', 503, 'req-' + i)
  recordFailure('post', '/api/v1/bug-reports/with-screenshot', 500, 'private')
  const snapshot = diagnostics('/vault/:id', '42')
  clearDiagnostics()
  expect(snapshot.failed_requests).toHaveLength(5)
  expect(snapshot.failed_requests[0]).toEqual({
    method: 'get',
    resource: 'users',
    status: 503,
    request_id: 'req-6',
  })
  expect(JSON.stringify(snapshot)).not.toMatch(/private|secret/)
  expect(diagnostics('/login', '').failed_requests).toEqual([])
})

test('groups and limits automatic reports while preserving console behavior and privacy', () => {
  const original = vi.spyOn(console, 'error').mockImplementation(() => {})
  const report = vi.fn()
  const stop = listenForErrors(report)
  const failure = new TypeError('private /secret.js:12:34')
  failure.stack =
    'TypeError: private /secret.js:12:34\n    at save (https://example.com/assets/app.js:40:2)'
  const emit = (lineno: number) =>
    window.dispatchEvent(new ErrorEvent('error', { error: failure, lineno }))
  try {
    console.error('secret')
    expect(diagnostics('/login', '').console_errors[0]).toMatch(/^Error/)
    console.error('secret', failure)
    expect(original).toHaveBeenCalledWith('secret', failure)
    expect(diagnostics('/login', '').console_errors[0]).toBe('TypeError at app.js:40:2')
    for (const line of [1, 1, 2, 3, 4]) emit(line)
    expect(report).toHaveBeenCalledTimes(3)
    expect(JSON.stringify(report.mock.calls)).not.toMatch(/private|secret/)
  } finally {
    stop()
    original.mockRestore()
  }
  expect(diagnostics('/login', '').console_errors).toEqual([])
})
