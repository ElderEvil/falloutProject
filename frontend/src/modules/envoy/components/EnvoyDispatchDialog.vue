<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue'
import { Alert, AlertDescription, AlertTitle } from '@/core/components/ui/alert'
import TerminalMetric from '@/core/components/common/TerminalMetric.vue'
import TerminalModal from '@/core/components/common/TerminalModal.vue'
import TerminalModalActions from '@/core/components/common/TerminalModalActions.vue'
import type { EnvoyDispatchMetric } from './envoyDispatchContent'
import type { EnvoySignal } from '../models/envoy'

/**
 * One offer filed at another vault: a hail on the emergency band or a treaty
 * rung. The shell is shared — the caller supplies the header, the quoted terms,
 * the two headline numbers and the filing action. A `#body` slot takes an extra
 * block under the terms for offers that need one (a party picker, say).
 */
const props = withDefaults(
  defineProps<{
    open: boolean
    signal: EnvoySignal | null
    title: string
    icon: string
    /** Eyebrow over the terms block: `CANNED DISPATCH`, `TERMS`, … */
    copyLabel: string
    copy: string
    metrics: EnvoyDispatchMetric[]
    /** Closing line under the metrics; omitted when the offer needs none. */
    note?: string
    confirmLabel: string
    confirmIcon: string
    errorTitle: string
    busy?: boolean
    error?: string | null
  }>(),
  { note: '', busy: false, error: null }
)

const emit = defineEmits<{ 'update:open': [open: boolean]; confirm: [] }>()

const target = computed(() =>
  props.signal ? `VAULT ${props.signal.number} · OVERSEER ${props.signal.owner_username}` : ''
)

function close(): void {
  emit('update:open', false)
}
</script>

<template>
  <TerminalModal
    :open="open"
    :title="title"
    :icon="icon"
    size="md"
    :show-close="!busy"
    @update:open="emit('update:open', $event)"
    @close="close"
  >
    <div class="flex flex-col gap-4 px-6 py-5">
      <div class="flex flex-col gap-1">
        <span class="text-xs font-bold tracking-[0.12em] text-theme-primary/60">TO</span>
        <span class="text-sm font-bold text-theme-primary">{{ target }}</span>
      </div>

      <div class="rounded border border-theme-primary/20 bg-surface-sunken p-4">
        <p class="text-xs font-bold tracking-[0.12em] text-theme-primary/60">{{ copyLabel }}</p>
        <p class="mt-2 text-sm leading-6 text-theme-primary/80">{{ copy }}</p>
      </div>

      <div v-if="metrics.length" class="grid grid-cols-2 gap-2">
        <TerminalMetric
          v-for="metric in metrics"
          :key="metric.label"
          :icon="metric.icon"
          :label="metric.label"
          :value="metric.value"
          :tone="metric.tone"
          compact
        />
      </div>

      <p v-if="note" class="text-xs leading-5 text-theme-primary/60">{{ note }}</p>

      <slot />

      <Alert v-if="error" variant="destructive">
        <Icon icon="mdi:alert-circle-outline" />
        <AlertTitle>{{ errorTitle }}</AlertTitle>
        <AlertDescription>{{ error }}</AlertDescription>
      </Alert>
    </div>

    <template #footer>
      <TerminalModalActions
        cancel-label="CANCEL"
        :confirm-label="confirmLabel"
        :confirm-icon="confirmIcon"
        :confirm-disabled="busy"
        @cancel="close"
        @confirm="emit('confirm')"
      />
    </template>
  </TerminalModal>
</template>
