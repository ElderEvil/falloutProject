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

vi.mock('@/core/utils/desktop', () => ({
  isDesktop: () => mocks.desktop.value,
  isDesktopShell: () => mocks.desktop.value,
}))
vi.mock('@tauri-apps/plugin-updater', () => ({ check: mocks.check }))
vi.mock('@tauri-apps/plugin-process', () => ({ relaunch: mocks.relaunch }))

type DownloadEvent =
  | { event: 'Started'; data: { contentLength?: number } }
  | { event: 'Progress'; data: { chunkLength: number } }
  | { event: 'Finished' }

function emitDownload(onEvent?: (event: DownloadEvent) => void) {
  onEvent?.({ event: 'Started', data: { contentLength: 100 } })
  onEvent?.({ event: 'Progress', data: { chunkLength: 40 } })
  onEvent?.({ event: 'Progress', data: { chunkLength: 60 } })
  onEvent?.({ event: 'Finished' })
}

/** Stand-in for the plugin's `Update` handle. */
function fakeUpdate(overrides: Record<string, unknown> = {}) {
  return {
    currentVersion: '3.83.4',
    version: '3.84.0',
    body: 'Rooms no longer overfill.',
    date: '2026-12-09T00:00:00Z',
    close: vi.fn().mockResolvedValue(undefined),
    download: vi.fn(async (onEvent?: (event: DownloadEvent) => void) => emitDownload(onEvent)),
    install: vi.fn().mockResolvedValue(undefined),
    // Kept so the split can be asserted: the combined call must never come back.
    downloadAndInstall: vi.fn(),
    ...overrides,
  }
}

function arm(authed: Ref<boolean>) {
  return useDesktopUpdate({
    isAuthenticated: () => authed.value,
    isAuthRoute: () => false,
  })
}

const WINDOWS_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'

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
    vi.unstubAllGlobals()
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

  it('downloads first and only installs when the player asks', async () => {
    const update = fakeUpdate()
    mocks.check.mockResolvedValue(update)
    const authed = ref(true)
    const state = arm(authed)
    await vi.advanceTimersByTimeAsync(5_000)

    await state.downloadUpdate()

    // Downloading must never trigger the installer on its own.
    expect(update.download).toHaveBeenCalledTimes(1)
    expect(update.downloadAndInstall).not.toHaveBeenCalled()
    expect(update.install).not.toHaveBeenCalled()
    expect(state.phase.value).toBe('ready')
    expect(state.totalBytes.value).toBe(100)
    expect(state.downloadedBytes.value).toBe(100)
    expect(state.progress.value).toBe(100)
    expect(state.visible.value).toBe(true)

    await state.installUpdate()

    expect(update.install).toHaveBeenCalledTimes(1)
    expect(update.install).toHaveBeenCalledWith({ restartAfterInstall: false })
    expect(state.phase.value).toBe('installed')
    expect(mocks.relaunch).not.toHaveBeenCalled()

    await state.relaunchApp()
    expect(mocks.relaunch).toHaveBeenCalledTimes(1)
  })

  it('refuses to install before the download finished', async () => {
    const update = fakeUpdate()
    mocks.check.mockResolvedValue(update)
    const authed = ref(true)
    const state = arm(authed)
    await vi.advanceTimersByTimeAsync(5_000)

    await state.installUpdate()

    expect(update.install).not.toHaveBeenCalled()
    expect(state.phase.value).toBe('available')
  })

  it('asks the Windows installer to relaunch after an explicit install', async () => {
    vi.stubGlobal('navigator', { userAgent: WINDOWS_UA })
    const update = fakeUpdate()
    mocks.check.mockResolvedValue(update)
    const authed = ref(true)
    const state = arm(authed)
    await vi.advanceTimersByTimeAsync(5_000)

    await state.downloadUpdate()
    await state.installUpdate()

    expect(update.install).toHaveBeenCalledWith({ restartAfterInstall: true })
    expect(state.phase.value).toBe('installed')
  })

  it('rejects a dismissal while a download is in flight', async () => {
    let finishDownload: () => void = () => {}
    const update = fakeUpdate({
      download: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            finishDownload = resolve
          })
      ),
    })
    mocks.check.mockResolvedValue(update)
    const authed = ref(true)
    const state = arm(authed)
    await vi.advanceTimersByTimeAsync(5_000)

    const downloading = state.downloadUpdate()
    expect(state.phase.value).toBe('downloading')
    expect(state.deferAllowed.value).toBe(false)

    state.dismiss()

    // The version must not be recorded and the prompt must stay on screen.
    expect(localStorage.getItem('fallout_desktop_update_dismissed')).toBeNull()
    expect(state.phase.value).toBe('downloading')
    expect(state.visible.value).toBe(true)

    finishDownload()
    await downloading
    expect(state.phase.value).toBe('ready')

    // Still refused once downloaded but not yet installed.
    state.dismiss()
    expect(localStorage.getItem('fallout_desktop_update_dismissed')).toBeNull()
    expect(state.phase.value).toBe('ready')
  })

  it('rejects a dismissal while installing', async () => {
    let finishInstall: () => void = () => {}
    const update = fakeUpdate({
      install: vi.fn(
        () =>
          new Promise<void>((resolve) => {
            finishInstall = resolve
          })
      ),
    })
    mocks.check.mockResolvedValue(update)
    const authed = ref(true)
    const state = arm(authed)
    await vi.advanceTimersByTimeAsync(5_000)
    await state.downloadUpdate()

    const installing = state.installUpdate()
    expect(state.phase.value).toBe('installing')

    state.dismiss()

    expect(localStorage.getItem('fallout_desktop_update_dismissed')).toBeNull()
    expect(state.phase.value).toBe('installing')
    expect(state.visible.value).toBe(true)

    finishInstall()
    await installing
    expect(state.phase.value).toBe('installed')
  })

  it('discards a check that resolves after the player logged out', async () => {
    let resolveCheck: (value: unknown) => void = () => {}
    mocks.check.mockReturnValue(
      new Promise((resolve) => {
        resolveCheck = resolve
      })
    )
    const authed = ref(true)
    const state = arm(authed)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(mocks.check).toHaveBeenCalledTimes(1)

    authed.value = false
    // Let the watcher observe the logout before the check resolves.
    await vi.advanceTimersByTimeAsync(0)

    const update = fakeUpdate()
    resolveCheck(update)
    await vi.advanceTimersByTimeAsync(0)

    expect(state.visible.value).toBe(false)
    expect(state.phase.value).toBe('idle')
    expect(state.updateInfo.value).toBeNull()
    expect(update.close).toHaveBeenCalledTimes(1)
  })

  it('cancels the pending check on logout and re-arms it on the next login', async () => {
    mocks.check.mockResolvedValue(null)
    const authed = ref(true)
    arm(authed)
    await vi.advanceTimersByTimeAsync(3_000)

    authed.value = false
    await vi.advanceTimersByTimeAsync(10_000)
    expect(mocks.check).not.toHaveBeenCalled()

    authed.value = true
    await vi.advanceTimersByTimeAsync(5_000)
    expect(mocks.check).toHaveBeenCalledTimes(1)
  })

  it('does not remember a dismissal after a failed install', async () => {
    const update = fakeUpdate({
      install: vi.fn().mockRejectedValue(new Error('signature verification failed')),
    })
    mocks.check.mockResolvedValue(update)
    const authed = ref(true)
    const state = arm(authed)
    await vi.advanceTimersByTimeAsync(5_000)
    await state.downloadUpdate()

    await state.installUpdate()
    state.dismiss()

    // The retry has to survive to the next launch.
    expect(localStorage.getItem('fallout_desktop_update_dismissed')).toBeNull()
    expect(state.visible.value).toBe(false)
  })

  it('leaves the running app untouched when the install is rejected', async () => {
    const update = fakeUpdate({
      install: vi.fn().mockRejectedValue(new Error('signature verification failed')),
    })
    mocks.check.mockResolvedValue(update)
    const authed = ref(true)
    const state = arm(authed)
    await vi.advanceTimersByTimeAsync(5_000)
    await state.downloadUpdate()

    await state.installUpdate()

    expect(state.phase.value).toBe('error')
    expect(state.visible.value).toBe(true)
    // The player sees plain language; the verifier's detail goes to the console only.
    expect(state.errorMessage.value).toBe('The update could not be installed.')
    expect(state.errorMessage.value).not.toContain('signature')
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining('Unable to install the desktop update'),
      expect.objectContaining({ message: 'signature verification failed' })
    )
    expect(mocks.relaunch).not.toHaveBeenCalled()
  })
})
