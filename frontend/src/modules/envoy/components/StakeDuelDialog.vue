<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Icon } from '@iconify/vue'
import { Alert, AlertDescription, AlertTitle } from '@/core/components/ui/alert'
import TerminalModal from '@/core/components/common/TerminalModal.vue'
import TerminalModalActions from '@/core/components/common/TerminalModalActions.vue'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'
import DwellerPartyPicker from '@/modules/pvp/components/DwellerPartyPicker.vue'
import type { EnvoySignal } from '../models/envoy'

/** The same party cap the exhibition board enforces; the server owns the real limit. */
const MAX_PARTY = 3

const props = withDefaults(
  defineProps<{
    open: boolean
    signal: EnvoySignal | null
    /** Living dwellers of this vault; the view fetches them when the dialog opens. */
    roster: DwellerShort[]
    partyLoading?: boolean
    busy?: boolean
    error?: string | null
  }>(),
  { partyLoading: false, busy: false, error: null }
)

const emit = defineEmits<{ 'update:open': [open: boolean]; confirm: [dwellerIds: string[]] }>()

const selectedIds = ref<string[]>([])
/** A player who cleared the party by hand keeps it cleared when the roster lands. */
let touched = false

function seed(): void {
  selectedIds.value = props.roster.slice(0, MAX_PARTY).map((dweller) => dweller.id)
}

watch(
  () => props.open,
  (open) => {
    touched = false
    selectedIds.value = []
    if (open) seed()
  }
)

// The roster usually arrives after the dialog opens; only fill a party nobody touched.
// A touched party is still reconciled: a dweller who leaves the roster (death, transfer) must not
// stay selected as a hidden ID — it would count against the cap and be submitted.
watch(
  () => props.roster,
  (roster) => {
    if (!props.open) return
    const known = new Set(roster.map((dweller) => dweller.id))
    const kept = selectedIds.value.filter((id) => known.has(id))
    if (kept.length !== selectedIds.value.length) selectedIds.value = kept
    if (!touched) seed()
  }
)

/** What will actually be submitted: never an id the roster no longer holds. */
const party = computed(() => {
  const known = new Set(props.roster.map((dweller) => dweller.id))
  return selectedIds.value.filter((id) => known.has(id))
})

function select(ids: string[]): void {
  touched = true
  selectedIds.value = ids
}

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
    title="STAKE DUEL"
    icon="mdi:sword"
    size="md"
    :show-close="!busy"
    @update:open="emit('update:open', $event)"
    @close="close"
  >
    <div class="flex flex-col gap-4 px-6 py-5">
      <div class="flex flex-col gap-1">
        <span class="text-xs font-bold tracking-[0.12em] text-theme-primary/60">TARGET</span>
        <span class="text-sm font-bold text-theme-primary">{{ target }}</span>
      </div>

      <div class="rounded border border-theme-primary/20 bg-surface-sunken p-4">
        <p class="text-xs font-bold tracking-[0.12em] text-theme-primary/60">TERMS</p>
        <p class="mt-2 text-sm leading-6 text-theme-primary/80">
          A stake duel is legal only inside a war. The server prices the stake from this vault's
          purse and escrows it when the bout is posted — the terminal never names an amount. The
          winner takes the escrow; an unanswered bout returns it.
        </p>
      </div>

      <div class="flex flex-col gap-2">
        <span class="text-xs font-bold tracking-[0.12em] text-theme-primary/60">PARTY</span>
        <DwellerPartyPicker
          :roster="roster"
          :selected-ids="selectedIds"
          :max="MAX_PARTY"
          :loading="partyLoading"
          :disabled="busy"
          @update:selected-ids="select"
        />
      </div>

      <Alert v-if="error" variant="destructive">
        <Icon icon="mdi:alert-circle-outline" />
        <AlertTitle>BOUT REFUSED</AlertTitle>
        <AlertDescription>{{ error }}</AlertDescription>
      </Alert>
    </div>

    <template #footer>
      <TerminalModalActions
        cancel-label="CANCEL"
        confirm-label="STAKE DUEL"
        confirm-icon="mdi:sword"
        :confirm-disabled="busy || partyLoading || !party.length"
        @cancel="close"
        @confirm="emit('confirm', [...party])"
      />
    </template>
  </TerminalModal>
</template>
