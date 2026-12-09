<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import TerminalModal from '@/core/components/common/TerminalModal.vue'
import TerminalModalActions from '@/core/components/common/TerminalModalActions.vue'
import HealthRadiationBar from '@/core/components/common/HealthRadiationBar.vue'
import FormattedChangeDescription from '@/modules/profile/components/FormattedChangeDescription.vue'
import { formatReleaseNotes } from '@/core/utils/releaseNotes'
import { isWindowsDesktop, useDesktopUpdate } from '@/core/composables/useDesktopUpdate'

/**
 * Signed-update prompt for the packaged desktop build. It only ever renders on
 * top of the running game: nothing here blocks gameplay, and both actions are
 * the player's to take. The check itself is armed by `App.vue`; this reads the
 * shared module state rather than starting a second one.
 *
 * Download and install are separate clicks on purpose: on Windows installing
 * closes the game, so that only happens after an explicit "Install and restart".
 */
const {
  visible,
  phase,
  updateInfo,
  progress,
  downloadedBytes,
  totalBytes,
  errorMessage,
  deferAllowed,
  downloadUpdate,
  installUpdate,
  relaunchApp,
  dismiss,
} = useDesktopUpdate()

const onWindows = isWindowsDesktop()

const title = computed(() => {
  if (phase.value === 'downloading') return 'Downloading update'
  if (phase.value === 'ready') return 'Update ready to install'
  if (phase.value === 'installing') return 'Installing update'
  if (phase.value === 'installed') return 'Update installed'
  if (phase.value === 'error') return 'Update failed'
  return 'Update available'
})

const busy = computed(() => phase.value === 'downloading' || phase.value === 'installing')

const confirmLabel = computed(() => {
  if (phase.value === 'downloading') return 'Downloading…'
  if (phase.value === 'ready') return 'Install and restart'
  if (phase.value === 'installing') return 'Installing…'
  if (phase.value === 'installed') return 'Restart now'
  if (phase.value === 'error') return 'Try again'
  return 'Download'
})

const confirmIcon = computed(() => {
  if (phase.value === 'installed') return 'mdi:refresh'
  if (phase.value === 'ready') return 'mdi:package-up'
  return 'mdi:package-down'
})

const formattedNotes = computed(() => formatReleaseNotes(updateInfo.value?.notes ?? ''))

/**
 * Deferral is refused while an operation is running, so the secondary control
 * stays disabled and says why instead of silently recording a dismissal.
 */
const cancelLabel = computed(() => {
  if (phase.value === 'downloading') return 'Downloading…'
  if (phase.value === 'ready') return 'Install first'
  if (phase.value === 'installing') return 'Installing…'
  if (phase.value === 'installed') return 'Restart later'
  return 'Later'
})

const cancelAriaLabel = computed(() => {
  if (phase.value === 'downloading') return 'Wait for the download to finish before closing'
  if (phase.value === 'ready') return 'Install or wait; the prompt cannot be dismissed now'
  if (phase.value === 'installing') return 'Wait for the install to finish before closing'
  return undefined
})

const sizeLabel = computed(() => {
  if (totalBytes.value === null || totalBytes.value <= 0) return ''
  const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${mb(downloadedBytes.value)} of ${mb(totalBytes.value)}`
})

function confirm(): void {
  if (phase.value === 'installed') void relaunchApp()
  else if (phase.value === 'ready') void installUpdate()
  else if (!busy.value) void downloadUpdate()
}

function cancel(): void {
  if (!deferAllowed.value) return
  dismiss()
}
</script>

<template>
  <TerminalModal
    v-if="updateInfo"
    :open="visible"
    :title="title"
    icon="mdi:package-down"
    size="xl"
    max-height="80"
    :show-close="false"
    @close="cancel"
  >
    <div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-5">
      <p class="flex flex-wrap items-baseline gap-2 text-lg">
        <span class="text-muted-foreground">Version</span>
        <span class="font-mono font-bold text-theme-primary">{{ updateInfo.currentVersion }}</span>
        <Icon icon="mdi:arrow-right" class="h-4 w-4 text-theme-primary/60" />
        <span class="font-mono font-bold text-theme-primary">{{ updateInfo.version }}</span>
      </p>

      <section v-if="formattedNotes" class="flex flex-col gap-2">
        <h3 class="text-sm font-bold tracking-wide text-muted-foreground uppercase">
          Release notes
        </h3>
        <!-- FormattedChangeDescription renders text and links only (never v-html),
             so a release body cannot inject markup into the shell. -->
        <FormattedChangeDescription
          :description="formattedNotes"
          class="text-sm leading-relaxed whitespace-pre-line text-foreground"
        />
      </section>

      <!-- Progress only exists while downloading: installing has no byte count. -->
      <div v-if="phase === 'downloading'" class="flex flex-col gap-2">
        <HealthRadiationBar
          :value="progress ?? 0"
          :aria-label="`Update download progress${progress === null ? '' : `: ${progress}%`}`"
          glow
        />
        <p class="text-sm text-muted-foreground">
          Downloading{{ progress === null ? '…' : ` ${progress}%` }}
          <span v-if="sizeLabel"> ({{ sizeLabel }})</span>
        </p>
      </div>

      <p v-else-if="phase === 'installing'" class="text-sm text-muted-foreground">
        Installing the signed update… Do not close the game.
      </p>

      <p v-if="phase === 'ready'" class="flex items-start gap-2 text-sm text-foreground">
        <Icon icon="mdi:inbox-arrow-down" class="mt-0.5 h-4 w-4 shrink-0 text-theme-primary" />
        <span v-if="onWindows">
          The update is downloaded. Installing starts the installer and
          <strong>closes Fallout Shelter</strong>; it reopens on the new version once the installer
          finishes.
        </span>
        <span v-else>
          The update is downloaded. Installing swaps the files in place; the game keeps running
          until you choose to restart.
        </span>
      </p>

      <p v-if="phase === 'installed'" class="flex items-start gap-2 text-sm text-foreground">
        <Icon icon="mdi:check-circle" class="mt-0.5 h-4 w-4 shrink-0 text-theme-primary" />
        <span
          >Fallout Shelter will restart to finish updating. Nothing restarts until you choose.</span
        >
      </p>

      <p v-if="phase === 'error'" class="flex items-start gap-2 text-sm text-danger" role="alert">
        <Icon icon="mdi:alert-circle-outline" class="mt-0.5 h-4 w-4 shrink-0" />
        <span>
          {{ errorMessage || 'The update could not be installed.' }} Your current version keeps
          working; try again later.
        </span>
      </p>
    </div>

    <template #footer>
      <TerminalModalActions
        :cancel-label="cancelLabel"
        :cancel-disabled="!deferAllowed"
        :cancel-aria-label="cancelAriaLabel"
        :confirm-label="confirmLabel"
        :confirm-icon="confirmIcon"
        :confirm-disabled="busy"
        @cancel="cancel"
        @confirm="confirm"
      />
    </template>
  </TerminalModal>
</template>
