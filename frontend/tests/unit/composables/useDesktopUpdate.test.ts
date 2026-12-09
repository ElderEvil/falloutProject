import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { ref, type Ref } from 'vue'
import { useDesktopUpdate, resetDesktopUpdate } from '@/core/composables/useDesktopUpdate'

// The updater only exists inside the packaged shell, so every plugin entry point
// is mocked at the module boundary — the dynamic imports in the composable
// resolve to these fakes.
const mocks = vi.hoisted(() => ({
  desktop: { value: true },
  check: vi.fn(),
  relaunch: vi.fn(),
}))

vi.mock('@/core/utils/desktop', () => ({ isDesktop: () => mocks.desktop.value }))
vi.mock('@tauri-apps/plugin-updater', () => ({ check: mocks.check }))
vi.mock('@tauri-apps/plugin-process', () => ({ relaunch: mocks.relaunch }))

type DownloadEvent =
  | { event: 'Started'; data: { contentLength?: number } }
  | { event: 'Progress'; data: { chunkLength: number } }
  | { event: 'Finished' }

/** Stand-in for the plugin's `Update` handle. */
function fakeUpdate(overrides: Record<string, unknown> = {}) {
  return {
    currentVersion: '3.83.4',
    version: '3.84.0',
    body: 'Rooms no longer overfill.',
    date: '2026-12-09T00:00:00Z',
    close: vi.fn().mockResolvedValue(undefined),
    downloadAndInstall: vi.fn(
      async (onEvent?: (event: DownloadEvent) => void, _options?: unknown) => {
        onEvent?.({ event: 'Started', data: { contentLength: 100 } })
        onEvent?.({ event: 'Progress', data: { chunkLength: 40 } })
        onEvent?.({ event: 'Progress', data: { chunkLength: 60 } })
        onEvent?.({ event: 'Finished' })
      }
    ),
    ...overrides,
  }
}

function arm(authed: Ref<boolean>) {
  return useDesktopUpdate({
    isAuthenticated: () => authed.value,
    isAuthRoute: () => false,
  })
}

describe('useDesktopUpdate', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    // Expected failures log quietly; keep the reporter readable.
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    localStorage.clear()
    resetDesktopUpdate()
    mocks.desktop.value = true
    mocks.check.mockReset()
    mocks.relaunch.mockReset()
    mocks.relaunch.mockResolvedValue(undefined)
  })

  afterEach(() => {
    resetDesktopUpdate()
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('does not check before the player is authenticated', async () => {
    const authed = ref(false)
    arm(authed)

    await vi.advanceTimersByTimeAsync(10_000)

    expect(mocks.check).not.toHaveBeenCalled()
  })

  it('does not check in a browser build', async () => {
    mocks.desktop.value = false
    const authed = ref(false)
    arm(authed)
    authed.value = true

    await vi.advanceTimersByTimeAsync(10_000)

    expect(mocks.check).not.toHaveBeenCalled()
  })

  it('waits after authentication, then stays silent when up to date', async () => {
    mocks.check.mockResolvedValue(null)
    const authed = ref(false)
    const state = arm(authed)

    authed.value = true
    await vi.advanceTimersByTimeAsync(4_999)
    expect(mocks.check).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    expect(mocks.check).toHaveBeenCalledTimes(1)
    expect(state.visible.value).toBe(false)
    expect(state.phase.value).toBe('idle')
  })

  it('shows the prompt with both versions and the release notes', async () => {
    mocks.check.mockResolvedValue(fakeUpdate())
    const authed = ref(true)
    const state = arm(authed)

    await vi.advanceTimersByTimeAsync(5_000)

    expect(state.visible.value).toBe(true)
    expect(state.phase.value).toBe('available')
    expect(state.updateInfo.value).toMatchObject({
      currentVersion: '3.83.4',
      version: '3.84.0',
      notes: 'Rooms no longer overfill.',
    })
  })

  it('keeps a dismissed version quiet until the next one', async () => {
    mocks.check.mockResolvedValue(fakeUpdate())
    const authed = ref(true)
    const state = arm(authed)
    await vi.advanceTimersByTimeAsync(5_000)
    state.dismiss()

    expect(state.visible.value).toBe(false)
    expect(localStorage.getItem('fallout_desktop_update_dismissed')).toBe('3.84.0')

    // A later launch re-checks the same version and must not nag.
    resetDesktopUpdate()
    mocks.check.mockResolvedValue(fakeUpdate())
    const relaunched = arm(authed)
    await vi.advanceTimersByTimeAsync(5_000)

    expect(mocks.check).toHaveBeenCalledTimes(2)
    expect(relaunched.visible.value).toBe(false)
  })

  it('treats a failed check as non-fatal', async () => {
    mocks.check.mockRejectedValue(new Error('network unreachable'))
    const authed = ref(true)
    const state = arm(authed)

    await vi.advanceTimersByTimeAsync(5_000)

    expect(state.phase.value).toBe('idle')
    expect(state.visible.value).toBe(false)
  })

  it('installs with restart deferred, then relaunches only on request', async () => {
    const update = fakeUpdate()
    mocks.check.mockResolvedValue(update)
    const authed = ref(true)
    const state = arm(authed)
    await vi.advanceTimersByTimeAsync(5_000)

    await state.installUpdate()

    expect(update.downloadAndInstall).toHaveBeenCalledWith(expect.any(Function), {
      restartAfterInstall: false,
    })
    expect(state.phase.value).toBe('installed')
    expect(state.totalBytes.value).toBe(100)
    expect(state.downloadedBytes.value).toBe(100)
    expect(state.progress.value).toBe(100)
    expect(mocks.relaunch).not.toHaveBeenCalled()

    await state.relaunchApp()
    expect(mocks.relaunch).toHaveBeenCalledTimes(1)
  })

  it('does not remember a dismissal after a failed install', async () => {
    const update = fakeUpdate({
      downloadAndInstall: vi.fn().mockRejectedValue(new Error('signature verification failed')),
    })
    mocks.check.mockResolvedValue(update)
    const authed = ref(true)
    const state = arm(authed)
    await vi.advanceTimersByTimeAsync(5_000)

    await state.installUpdate()
    state.dismiss()

    // The retry has to survive to the next launch.
    expect(localStorage.getItem('fallout_desktop_update_dismissed')).toBeNull()
    expect(state.visible.value).toBe(false)
  })

  it('leaves the running app untouched when the install is rejected', async () => {
    const update = fakeUpdate({
      downloadAndInstall: vi.fn().mockRejectedValue(new Error('signature verification failed')),
    })
    mocks.check.mockResolvedValue(update)
    const authed = ref(true)
    const state = arm(authed)
    await vi.advanceTimersByTimeAsync(5_000)

    await state.installUpdate()

    expect(state.phase.value).toBe('error')
    expect(state.visible.value).toBe(true)
    expect(state.errorMessage.value).toContain('signature verification failed')
    expect(mocks.relaunch).not.toHaveBeenCalled()
  })
})
