import { computed, getCurrentScope, onScopeDispose, readonly, ref, watch } from 'vue'
import type { Update } from '@tauri-apps/plugin-updater'
import { isDesktop } from '@/core/utils/desktop'
import { handleStoreError } from '@/core/utils/errorHandler'

/**
 * In-app update state for the packaged desktop build.
 *
 * Module-scope state on purpose: the check is armed once from `App.vue` and the
 * modal renders the same singletons, so a second caller cannot schedule a second
 * check. Everything here is a no-op outside Tauri — the browser build never
 * imports the updater, and `checkForUpdate` returns before it does.
 */
const CHECK_DELAY_MS = 5000
const DISMISSED_KEY = 'fallout_desktop_update_dismissed'

export type DesktopUpdatePhase =
  | 'idle'
  | 'available'
  | 'downloading'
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
let checkInFlight = false
let armed = false
let checkTimer: ReturnType<typeof setTimeout> | null = null

const visible = computed(() => phase.value !== 'idle' && updateInfo.value !== null)

const progress = computed<number | null>(() => {
  const total = totalBytes.value
  if (total === null || total <= 0) return null
  return Math.min(100, Math.round((downloadedBytes.value / total) * 100))
})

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
 * Asks the configured endpoint for a newer version. Up-to-date, offline and
 * malformed-manifest cases all end silently: an update is never a precondition
 * for playing.
 */
async function checkForUpdate(): Promise<void> {
  if (!isDesktop() || checkInFlight) return
  checkInFlight = true
  try {
    const { check } = await import('@tauri-apps/plugin-updater')
    const update = await check()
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
    logQuietly(error, 'Unable to check for desktop updates')
  } finally {
    checkInFlight = false
  }
}

/**
 * Downloads and installs the pending update. Nothing restarts on its own: the
 * player picks "Restart now" once the install reports success.
 */
async function installUpdate(): Promise<void> {
  const update = pending
  if (!update || (phase.value !== 'available' && phase.value !== 'error')) return
  phase.value = 'downloading'
  errorMessage.value = ''
  downloadedBytes.value = 0
  totalBytes.value = null
  try {
    await update.downloadAndInstall(
      (event) => {
        if (event.event === 'Started') totalBytes.value = event.data.contentLength ?? null
        else if (event.event === 'Progress') downloadedBytes.value += event.data.chunkLength
        else phase.value = 'installing'
      },
      // Windows' installer defaults to relaunching the app; the player decides.
      { restartAfterInstall: false }
    )
    phase.value = 'installed'
  } catch (error) {
    // Failed download or a rejected signature: the installed build is untouched.
    phase.value = 'error'
    errorMessage.value = logQuietly(error, 'Unable to install the desktop update')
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
 * Dismisses the prompt and remembers the version so it does not nag. A failed
 * install is not remembered: the player should be offered the retry next launch.
 */
function dismiss(): void {
  if (phase.value !== 'error') rememberDismissed(updateInfo.value?.version ?? '')
  releasePending()
  phase.value = 'idle'
  updateInfo.value = null
  errorMessage.value = ''
}

/** Test-only: drops all module state between cases. */
export function resetDesktopUpdate(): void {
  if (checkTimer !== null) clearTimeout(checkTimer)
  checkTimer = null
  armed = false
  checkInFlight = false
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

export function useDesktopUpdate({
  isAuthenticated = () => false,
  isAuthRoute = () => false,
}: DesktopUpdateOptions = {}) {
  const clearTimer = () => {
    if (checkTimer === null) return
    clearTimeout(checkTimer)
    checkTimer = null
  }

  // Wait for authentication and a settled first screen: the check must not
  // compete with the boot splash, the login redirect or the first game tick.
  watch(
    () => [isAuthenticated(), isAuthRoute()] as const,
    ([authenticated, authRoute]) => {
      if (armed || authRoute || !authenticated || !isDesktop()) return
      armed = true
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
    checkForUpdate,
    installUpdate,
    relaunchApp,
    dismiss,
  }
}
