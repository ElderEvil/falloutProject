<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import TerminalModal from '@/core/components/common/TerminalModal.vue'
import TerminalModalActions from '@/core/components/common/TerminalModalActions.vue'
import HealthRadiationBar from '@/core/components/common/HealthRadiationBar.vue'
import { useDesktopUpdate } from '@/core/composables/useDesktopUpdate'

/**
 * Signed-update prompt for the packaged desktop build. It only ever renders on
 * top of the running game: nothing here blocks gameplay, and both actions are
 * the player's to take. The check itself is armed by `App.vue`; this reads the
 * shared module state rather than starting a second one.
 */
const {
  visible,
  phase,
  updateInfo,
  progress,
  downloadedBytes,
  totalBytes,
  errorMessage,
  installUpdate,
  relaunchApp,
  dismiss,
} = useDesktopUpdate()

const title = computed(() => {
  if (phase.value === 'installed') return 'Update installed'
  if (phase.value === 'error') return 'Update failed'
  return 'Update available'
})

const busy = computed(() => phase.value === 'downloading' || phase.value === 'installing')

const confirmLabel = computed(() => {
  if (phase.value === 'downloading') return 'Downloading…'
  if (phase.value === 'installing') return 'Installing…'
  if (phase.value === 'installed') return 'Restart now'
  if (phase.value === 'error') return 'Try again'
  return 'Download and install'
})

const confirmIcon = computed(() =>
  phase.value === 'installed' ? 'mdi:refresh' : 'mdi:package-down'
)

const cancelLabel = computed(() => (phase.value === 'installed' ? 'Restart later' : 'Later'))

const sizeLabel = computed(() => {
  if (totalBytes.value === null || totalBytes.value <= 0) return ''
  const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${mb(downloadedBytes.value)} of ${mb(totalBytes.value)}`
})

function confirm(): void {
  if (phase.value === 'installed') void relaunchApp()
  else if (!busy.value) void installUpdate()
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
    @close="dismiss"
  >
    <div class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-6 py-5">
      <p class="flex flex-wrap items-baseline gap-2 text-lg">
        <span class="text-muted-foreground">Version</span>
        <span class="font-mono font-bold text-theme-primary">{{ updateInfo.currentVersion }}</span>
        <Icon icon="mdi:arrow-right" class="h-4 w-4 text-theme-primary/60" />
        <span class="font-mono font-bold text-theme-primary">{{ updateInfo.version }}</span>
      </p>

      <section v-if="updateInfo.notes" class="flex flex-col gap-2">
        <h3 class="text-sm font-bold tracking-wide text-muted-foreground uppercase">
          Release notes
        </h3>
        <!-- Mustache interpolation only: release notes are text from the manifest,
             never HTML, so a release body can never inject markup into the shell. -->
        <p class="text-sm leading-relaxed whitespace-pre-line text-foreground">
          {{ updateInfo.notes }}
        </p>
      </section>

      <div v-if="busy" class="flex flex-col gap-2">
        <HealthRadiationBar
          :value="progress ?? 0"
          :aria-label="`Update download progress${progress === null ? '' : `: ${progress}%`}`"
          glow
        />
        <p class="text-sm text-muted-foreground">
          <template v-if="phase === 'downloading'">
            Downloading{{ progress === null ? '…' : ` ${progress}%` }}
            <span v-if="sizeLabel"> ({{ sizeLabel }})</span>
          </template>
          <template v-else>Installing the signed update…</template>
        </p>
      </div>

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
        :confirm-label="confirmLabel"
        :confirm-icon="confirmIcon"
        :confirm-disabled="busy"
        @cancel="dismiss"
        @confirm="confirm"
      />
    </template>
  </TerminalModal>
</template>
