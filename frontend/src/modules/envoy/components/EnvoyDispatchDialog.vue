<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Alert, AlertDescription, AlertTitle } from '@/core/components/ui/alert'
import TerminalMetric from '@/core/components/common/TerminalMetric.vue'
import TerminalModal from '@/core/components/common/TerminalModal.vue'
import TerminalModalActions from '@/core/components/common/TerminalModalActions.vue'
import type { EnvoySignal, TreatyKind } from '../models/envoy'
import { TREATY_LABEL } from '../models/labels'

/** What the caller knows and the dialog cannot: which offer, and its numbers. */
export type DispatchOffer =
  | { variant: 'hail'; ttlHours: number }
  | {
      variant: 'treaty'
      kind: TreatyKind
      upkeepPerDay: number
      ceasefireDays: number
      /** Percent the pair's standing moves the quoted upkeep; 0 when the line is neutral. */
      standingPct?: number
    }

const props = withDefaults(
  defineProps<{
    open: boolean
    signal: EnvoySignal | null
    offer: DispatchOffer
    busy?: boolean
    error?: string | null
  }>(),
  { busy: false, error: null }
)

const emit = defineEmits<{ 'update:open': [open: boolean]; confirm: [] }>()

const TREATY_TERMS: Record<TreatyKind, string> = {
  ACCORD:
    'A trade pact opens the trade gate between both vaults. Each side pays its daily upkeep while the pact holds, and either side can offer the next rung.',
  COMPACT:
    'An alliance is the top of the ladder: the trade gate stays open and the daily upkeep is the higher alliance rate. It holds until it is refused or voided.',
  CEASEFIRE:
    'A truce stops the war drain and freezes the pair at TRUCE. It lapses back to an open line when the clock runs out, unless another filing lands first.',
}

const HAIL_NOTE =
  'A hail is one canned dispatch — the band carries no free text. The answer opens the line or locks it; the log keeps the receipt either way.'
const TREATY_NOTE =
  'Nothing moves until the recipient answers. A refusal costs 5 standing and locks the band for this pair — and an unanswered filing counts as a refusal. The log keeps the receipt either way.'

const content = computed(() => {
  const offer = props.offer

  if (offer.variant === 'hail') {
    return {
      title: 'TRANSMIT HAIL',
      icon: 'mdi:radio-tower',
      copyLabel: 'CANNED DISPATCH',
      copy: 'UNMET VAULT, THIS IS A CALLSIGN ON EMERGENCY BAND 47.2. WE HAVE YOU ON THE ATLAS AND ARE IN RADIO RANGE. ACKNOWLEDGE THIS HAIL AND WE OPEN A LINE.',
      metrics: [
        { label: 'COST', value: '0 CAPS', icon: 'mdi:coins', tone: 'caps' as const },
        { label: 'EXPIRES IN', value: `${offer.ttlHours} H`, icon: 'mdi:timer-sand' },
      ],
      note: HAIL_NOTE,
      confirmLabel: 'TRANSMIT',
      confirmIcon: 'mdi:access-point',
      errorTitle: 'TRANSMISSION REFUSED',
    }
  }

  const ceasefire = offer.kind === 'CEASEFIRE'
  return {
    title: `PROPOSE ${TREATY_LABEL[offer.kind]}`,
    icon: 'mdi:handshake-outline',
    copyLabel: 'TERMS',
    copy: TREATY_TERMS[offer.kind],
    metrics: [
      {
        label: ceasefire ? 'WAR DRAIN' : 'UPKEEP',
        value: offer.standingPct
          ? `${offer.upkeepPerDay} CAPS/DAY (${offer.standingPct > 0 ? '+' : ''}${offer.standingPct}% STANDING)`
          : `${offer.upkeepPerDay} CAPS/DAY`,
        icon: 'mdi:coins',
        tone: 'caps' as const,
      },
      {
        label: ceasefire ? 'TRUCE' : 'BILLED',
        value: ceasefire ? `${offer.ceasefireDays} DAYS` : 'PER WHOLE DAY',
        icon: 'mdi:timer-sand',
      },
    ],
    note: TREATY_NOTE,
    confirmLabel: `FILE ${TREATY_LABEL[offer.kind]}`,
    confirmIcon: 'mdi:file-document-outline',
    errorTitle: 'FILING REFUSED',
  }
})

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
    :title="content.title"
    :icon="content.icon"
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
        <p class="text-xs font-bold tracking-[0.12em] text-theme-primary/60">
          {{ content.copyLabel }}
        </p>
        <p class="mt-2 text-sm leading-6 text-theme-primary/80">{{ content.copy }}</p>
      </div>

      <div class="grid grid-cols-2 gap-2">
        <TerminalMetric
          v-for="metric in content.metrics"
          :key="metric.label"
          :icon="metric.icon"
          :label="metric.label"
          :value="metric.value"
          :tone="metric.tone"
          compact
        />
      </div>

      <p class="text-xs leading-5 text-theme-primary/60">{{ content.note }}</p>

      <Alert v-if="error" variant="destructive">
        <Icon icon="mdi:alert-circle-outline" />
        <AlertTitle>{{ content.errorTitle }}</AlertTitle>
        <AlertDescription>{{ error }}</AlertDescription>
      </Alert>
    </div>

    <template #footer>
      <TerminalModalActions
        cancel-label="CANCEL"
        :confirm-label="content.confirmLabel"
        :confirm-icon="content.confirmIcon"
        :confirm-disabled="busy"
        @cancel="close"
        @confirm="emit('confirm')"
      />
    </template>
  </TerminalModal>
</template>
