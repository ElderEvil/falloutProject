import { computed, getCurrentScope, onScopeDispose, readonly, ref, watch } from 'vue'
import type { Update } from '@tauri-apps/plugin-updater'
import { isDesktopShell } from '@/core/utils/desktop'
import { handleStoreError } from '@/core/utils/errorHandler'

/**
 * In-app update state for the packaged desktop build.
 *
 * Module-scope state on purpose: the check is armed once from `App.vue` and the
 * modal renders the same singletons, so a second caller cannot schedule a second
 * check. Everything here is a no-op outside Tauri — the browser build never
 * imports the updater, and `checkForUpdate` returns before it does.
 *
 * Download and install are deliberately separate steps. On Windows `install()`
 * launches the NSIS installer and exits the process, so the player has to ask
 * for that explicitly instead of losing the game mid-download.
 */
const CHECK_DELAY_MS = 5000
const DISMISSED_KEY = 'fallout_desktop_update_dismissed'

export type DesktopUpdatePhase =
  | 'idle'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'installing'
  | 'installed'
  | 'error'

export interface DesktopUpdateInfo {
  currentVersion: string
  version: string
  /** Release notes from `latest.json`; rendered as text, never as HTML. */
  notes: string
  date: string | null
}

const phase = ref<DesktopUpdatePhase>('idle')
const updateInfo = ref<DesktopUpdateInfo | null>(null)
const downloadedBytes = ref(0)
const totalBytes = ref<number | null>(null)
const errorMessage = ref('')

/** The plugin-side handle; only set while the prompt is on screen. */
let pending: Update | null = null
let checkTimer: ReturnType<typeof setTimeout> | null = null
/**
 * Bumped whenever eligibility changes or a newer check starts. A check that
 * resolves against a stale token belongs to a session that no longer exists
 * (logout, auth route, reset) and must not publish anything.
 */
let checkToken = 0

const visible = computed(() => phase.value !== 'idle' && updateInfo.value !== null)

const progress = computed<number | null>(() => {
  const total = totalBytes.value
  if (total === null || total <= 0) return null
  return Math.min(100, Math.round((downloadedBytes.value / total) * 100))
})

/**
 * Deferral is only safe when nothing is running: recording a dismissal mid
 * download would hide a failure whose native operation keeps going.
 */
const deferAllowed = computed(
  () => phase.value === 'available' || phase.value === 'error' || phase.value === 'installed'
)

function dismissedVersion(): string {
  try {
    return localStorage.getItem(DISMISSED_KEY) ?? ''
  } catch {
    // Private-mode webviews can throw on storage access; the prompt is optional.
    return ''
  }
}

function rememberDismissed(version: string): void {
  if (!version) return
  try {
    localStorage.setItem(DISMISSED_KEY, version)
  } catch {
    // Ignore: a forgotten dismissal only means the same prompt returns once.
  }
}

/**
 * Background failures must be visible to a maintainer reading the webview console
 * but invisible to the player: no toast, no dialog, no state change.
 */
function logQuietly(error: unknown, context: string): string {
  console.warn(`[desktop-update] ${context}`, error)
  return handleStoreError(error, context, false)
}

function releasePending(): void {
  const update = pending
  pending = null
  if (!update) return
  // Frees the Rust-side resource and any bytes already downloaded.
  void update.close().catch((error) => logQuietly(error, 'Unable to release the update handle'))
}

/**
 * `install()` runs the Windows installer, which relaunches the app when asked;
 * elsewhere the caller has to relaunch through the process plugin. The webview
 * user agent is the only platform signal available without another plugin.
 */
export function isWindowsDesktop(): boolean {
  return /Windows/i.test(globalThis.navigator?.userAgent ?? '')
}

/**
 * The predicates come from `App.vue`; the modal calls this composable without
 * arguments and shares whatever was registered first, so there is one definition
 * of "eligible to prompt" for the timer, the check and the render guard.
 */
const guards: Required<DesktopUpdateOptions> = {
  isAuthenticated: () => false,
  isAuthRoute: () => false,
}

function eligibleNow(): boolean {
  return isDesktopShell() && guards.isAuthenticated() && !guards.isAuthRoute()
}

/**
 * Asks the configured endpoint for a newer version. Up-to-date, offline and
 * malformed-manifest cases all end silently: an update is never a precondition
 * for playing.
 */
async function checkForUpdate(): Promise<void> {
  // Captured before the awaits: a logout or an auth route during `check()`
  // invalidates the request instead of publishing onto a dead session.
  if (!eligibleNow()) return
  const token = ++checkToken
  try {
    const { check } = await import('@tauri-apps/plugin-updater')
    const update = await check()
    if (token !== checkToken || !eligibleNow()) {
      // Superseded (logout, route change or a newer check): drop this result.
      if (update)
        await update.close().catch((error) => logQuietly(error, 'Unable to release a stale update'))
      return
    }
    if (!update) return
    // "Later" holds until the next version rather than re-opening on every boot.
    if (update.version === dismissedVersion()) {
      await update.close()
      return
    }
    releasePending()
    pending = update
    updateInfo.value = {
      currentVersion: update.currentVersion,
      version: update.version,
      notes: update.body ?? '',
      date: update.date ?? null,
    }
    downloadedBytes.value = 0
    totalBytes.value = null
    errorMessage.value = ''
    phase.value = 'available'
  } catch (error) {
    // A failed check must leave the running app untouched, so it only logs.
    if (token === checkToken) logQuietly(error, 'Unable to check for desktop updates')
  }
}

/**
 * Downloads the package and stops at `ready`. Nothing is installed and nothing
 * restarts until the player confirms on the next click.
 */
async function downloadUpdate(): Promise<void> {
  const update = pending
  if (!update || (phase.value !== 'available' && phase.value !== 'error')) return
  phase.value = 'downloading'
  errorMessage.value = ''
  downloadedBytes.value = 0
  totalBytes.value = null
  try {
    await update.download((event) => {
      if (event.event === 'Started') totalBytes.value = event.data.contentLength ?? null
      else if (event.event === 'Progress') downloadedBytes.value += event.data.chunkLength
    })
    phase.value = 'ready'
  } catch (error) {
    // A failed download or a rejected signature: the installed build is untouched.
    // The player gets plain language; the detail (status codes, URLs) stays in the console.
    phase.value = 'error'
    logQuietly(error, 'Unable to download the desktop update')
    errorMessage.value = 'The download did not finish.'
  }
}

/**
 * Installs an already downloaded update after an explicit player action.
 * Windows closes the app here, so it asks the installer to relaunch into the new
 * version; Linux and macOS stay alive and offer "Restart now" instead.
 */
async function installUpdate(): Promise<void> {
  const update = pending
  if (!update || phase.value !== 'ready') return
  const restartAfterInstall = isWindowsDesktop()
  phase.value = 'installing'
  errorMessage.value = ''
  try {
    await update.install({ restartAfterInstall })
    phase.value = 'installed'
  } catch (error) {
    // Failed install or a rejected signature: the installed build is untouched.
    phase.value = 'error'
    logQuietly(error, 'Unable to install the desktop update')
    errorMessage.value = 'The update could not be installed.'
  }
}

async function relaunchApp(): Promise<void> {
  try {
    const { relaunch } = await import('@tauri-apps/plugin-process')
    await relaunch()
  } catch (error) {
    logQuietly(error, 'Unable to restart Fallout Shelter')
  }
}

/**
 * Dismisses the prompt and remembers the version so it does not nag. Refused
 * while a download or install is in flight: hiding the prompt would hide its
 * result and record a dismissal for a version that is already being worked on.
 */
function dismiss(): void {
  if (!deferAllowed.value) return
  if (phase.value === 'available') rememberDismissed(updateInfo.value?.version ?? '')
  releasePending()
  phase.value = 'idle'
  updateInfo.value = null
  errorMessage.value = ''
}

/** Test-only: drops all module state between cases. */
export function resetDesktopUpdate(): void {
  if (checkTimer !== null) clearTimeout(checkTimer)
  checkTimer = null
  checkToken += 1
  releasePending()
  phase.value = 'idle'
  updateInfo.value = null
  downloadedBytes.value = 0
  totalBytes.value = null
  errorMessage.value = ''
}

export interface DesktopUpdateOptions {
  isAuthenticated?: () => boolean
  /** Login/register screens must not get an update dialog over their submit. */
  isAuthRoute?: () => boolean
}

export function useDesktopUpdate(options: DesktopUpdateOptions = {}) {
  if (options.isAuthenticated) guards.isAuthenticated = options.isAuthenticated
  if (options.isAuthRoute) guards.isAuthRoute = options.isAuthRoute

  const clearTimer = () => {
    if (checkTimer === null) return
    clearTimeout(checkTimer)
    checkTimer = null
  }

  // Wait for authentication and a settled first screen: the check must not
  // compete with the boot splash, the login redirect or the first game tick.
  // Eligibility is re-evaluated on every change: logging out clears the pending
  // timer (and invalidates a check already in flight), logging back in re-arms it.
  watch(
    [() => guards.isAuthenticated(), () => guards.isAuthRoute(), () => isDesktopShell()],
    ([authenticated, authRoute, desktop]) => {
      clearTimer()
      checkToken += 1
      if (!authenticated || authRoute || !desktop) return
      checkTimer = setTimeout(() => {
        checkTimer = null
        void checkForUpdate()
      }, CHECK_DELAY_MS)
    },
    { immediate: true }
  )

  if (getCurrentScope()) onScopeDispose(clearTimer)

  return {
    visible,
    phase: readonly(phase),
    updateInfo: readonly(updateInfo),
    progress,
    downloadedBytes: readonly(downloadedBytes),
    totalBytes: readonly(totalBytes),
    errorMessage: readonly(errorMessage),
    deferAllowed,
    checkForUpdate,
    downloadUpdate,
    installUpdate,
    relaunchApp,
    dismiss,
  }
}
