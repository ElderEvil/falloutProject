import { ref, computed, watch, readonly, getCurrentScope, onScopeDispose } from 'vue'

interface VersionInfo {
  current: string
  lastSeen: string | null
  hasUpdate: boolean
  isFirstTime: boolean
}

const STORAGE_KEY = 'fallout_changelog_last_seen'

export interface VersionDetectionOptions {
  isAuthenticated?: () => boolean
  /** Auth screens must never auto-open a changelog over their primary action. */
  isAuthRoute?: () => boolean
}

export function useVersionDetection({
  isAuthenticated = () => false,
  isAuthRoute = () => false,
}: VersionDetectionOptions = {}) {
  // Get current version from package.json (injected at build time)
  const currentVersion = ref(__APP_VERSION__ || '2.7.0')
  const lastSeenVersion = ref<string | null>(localStorage.getItem(STORAGE_KEY))
  const showChangelogModal = ref(false)
  let autoShowTimer: ReturnType<typeof setTimeout> | null = null

  const clearAutoShowTimer = () => {
    if (autoShowTimer !== null) {
      clearTimeout(autoShowTimer)
      autoShowTimer = null
    }
  }

  // Computed properties
  const versionInfo = computed<VersionInfo>(() => ({
    current: currentVersion.value,
    lastSeen: lastSeenVersion.value,
    hasUpdate: hasVersionUpdate.value,
    isFirstTime: !lastSeenVersion.value,
  }))

  const hasVersionUpdate = computed(() => {
    if (!lastSeenVersion.value) return true

    // Simple version comparison
    const [lastMajor, lastMinor, lastPatch] = lastSeenVersion.value.split('.').map(Number)
    const [currMajor, currMinor, currPatch] = currentVersion.value.split('.').map(Number)

    if (currMajor > lastMajor) return true
    if (currMajor === lastMajor && currMinor > lastMinor) return true
    if (currMajor === lastMajor && currMinor === lastMinor && currPatch > lastPatch) return true

    return false
  })

  // Create a computed property for the version badge
  const versionBadgeVisible = computed(() => {
    return hasVersionUpdate.value && !showChangelogModal.value
  })

  // Actions
  const markVersionAsSeen = (version: string) => {
    clearAutoShowTimer()
    localStorage.setItem(STORAGE_KEY, version)
    lastSeenVersion.value = version
    showChangelogModal.value = false
  }

  const showChangelog = () => {
    showChangelogModal.value = true
  }

  const hideChangelog = () => {
    clearAutoShowTimer()
    showChangelogModal.value = false
  }

  const resetVersionTracking = () => {
    localStorage.removeItem(STORAGE_KEY)
    lastSeenVersion.value = null
  }

  watch(
    [currentVersion, isAuthenticated, isAuthRoute],
    ([newVersion, authenticated, authRoute]) => {
      clearAutoShowTimer()
      if (authRoute || !authenticated || !newVersion || !hasVersionUpdate.value) return
      autoShowTimer = setTimeout(() => {
        autoShowTimer = null
        showChangelogModal.value = true
      }, 1000)
    },
    { immediate: true }
  )

  if (getCurrentScope()) onScopeDispose(clearAutoShowTimer)

  return {
    // State
    currentVersion: readonly(currentVersion),
    lastSeenVersion: readonly(lastSeenVersion),
    showChangelogModal: readonly(showChangelogModal),

    // Computed
    versionInfo: readonly(versionInfo),
    hasVersionUpdate: readonly(hasVersionUpdate),
    versionBadgeVisible: readonly(versionBadgeVisible),

    // Actions
    markVersionAsSeen,
    showChangelog,
    hideChangelog,
    resetVersionTracking,
  }
}
