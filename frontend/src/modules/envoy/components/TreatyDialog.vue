<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue'
import { Alert, AlertDescription, AlertTitle } from '@/core/components/ui/alert'
import TerminalMetric from '@/core/components/common/TerminalMetric.vue'
import TerminalModal from '@/core/components/common/TerminalModal.vue'
import TerminalModalActions from '@/core/components/common/TerminalModalActions.vue'
import type { EnvoySignal, TreatyKind } from '../models/envoy'

const props = withDefaults(
  defineProps<{
    open: boolean
    signal: EnvoySignal | null
    kind: TreatyKind
    /** Caps per whole day at the offered rung, or the war drain a truce would stop. */
    upkeepPerDay: number
    ceasefireDays: number
    busy?: boolean
    error?: string | null
  }>(),
  { busy: false, error: null }
)

const emit = defineEmits<{ 'update:open': [open: boolean]; confirm: [] }>()

const TERMS: Record<TreatyKind, string> = {
  ACCORD:
    'An accord opens the trade gate between both vaults. Each side pays its daily upkeep while the accord holds, and either side can offer the next rung.',
  COMPACT:
    'A compact is the top of the ladder: the trade gate stays open and the daily upkeep is the higher compact rate. It holds until it is refused or voided.',
  CEASEFIRE:
    'A truce stops the war drain and freezes the pair at CEASEFIRE. It lapses back to CONTACT when the clock runs out, unless another filing lands first.',
}

const target = computed(() =>
  props.signal ? `VAULT ${props.signal.number} · OVERSEER ${props.signal.owner_username}` : ''
)

const terms = computed(() => TERMS[props.kind])

function close(): void {
  emit('update:open', false)
}
</script>

<template>
  <TerminalModal
    :open="open"
    :title="`PROPOSE ${kind}`"
    icon="mdi:handshake-outline"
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
        <p class="text-xs font-bold tracking-[0.12em] text-theme-primary/60">TERMS</p>
        <p class="mt-2 text-sm leading-6 text-theme-primary/80">{{ terms }}</p>
      </div>

      <div class="grid grid-cols-2 gap-2">
        <TerminalMetric
          :label="kind === 'CEASEFIRE' ? 'WAR DRAIN' : 'UPKEEP'"
          :value="`${upkeepPerDay} CAPS/DAY`"
          icon="mdi:coins"
          tone="caps"
          compact
        />
        <TerminalMetric
          :label="kind === 'CEASEFIRE' ? 'TRUCE' : 'BILLED'"
          :value="kind === 'CEASEFIRE' ? `${ceasefireDays} DAYS` : 'PER WHOLE DAY'"
          icon="mdi:timer-sand"
          compact
        />
      </div>

      <p class="text-xs leading-5 text-theme-primary/60">
        Nothing moves until the recipient answers. Refusing costs 5 standing and locks the band for
        this pair; the log keeps the receipt either way.
      </p>

      <Alert v-if="error" variant="destructive">
        <Icon icon="mdi:alert-circle-outline" />
        <AlertTitle>FILING REFUSED</AlertTitle>
        <AlertDescription>{{ error }}</AlertDescription>
      </Alert>
    </div>

    <template #footer>
      <TerminalModalActions
        cancel-label="CANCEL"
        :confirm-label="`FILE ${kind}`"
        confirm-icon="mdi:file-document-outline"
        :confirm-disabled="busy"
        @cancel="close"
        @confirm="emit('confirm')"
      />
    </template>
  </TerminalModal>
</template>
