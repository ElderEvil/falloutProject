<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Alert, AlertDescription, AlertTitle } from '@/core/components/ui/alert'
import TerminalModal from '@/core/components/common/TerminalModal.vue'
import TerminalModalActions from '@/core/components/common/TerminalModalActions.vue'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'
import DwellerPartyPicker from '@/modules/envoy/components/DwellerPartyPicker.vue'

const props = withDefaults(
  defineProps<{
    open: boolean
    /** Anything the sheet can name: an envoy signal or an atlas marker. */
    signal: { number: number; owner_username: string } | null
    roster: DwellerShort[]
    partyLoading?: boolean
    busy?: boolean
    error?: string | null
    durationMinutes?: number
    maxParty?: number
    /** Survival vaults can kill raiders; standard vaults only wound them. */
    lethal?: boolean
  }>(),
  { partyLoading: false, busy: false, error: null, maxParty: 3, durationMinutes: 30, lethal: true }
)

const emit = defineEmits<{ 'update:open': [open: boolean]; confirm: [dwellerIds: string[]] }>()

const selectedIds = ref<string[]>([])
let touched = false

function seed(): void {
  selectedIds.value = props.roster.slice(0, props.maxParty).map((dweller) => dweller.id)
}

watch(
  () => props.open,
  (open) => {
    touched = false
    selectedIds.value = []
    if (open) seed()
  }
)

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
    :title="`RAID VAULT ${signal?.number ?? ''}`"
    icon="mdi:sword-cross"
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

      <div class="rounded border border-warning/40 bg-warning/5 p-4">
        <p class="text-xs font-bold tracking-[0.12em] text-warning">TERMS</p>
        <p class="mt-2 text-sm leading-6 text-theme-primary/80">
          Your raiders leave their posts for {{ durationMinutes }} minutes. The defenders at the
          door take the hit first.
          <template v-if="lethal">
            Raiders from this vault can die, and defenders die if theirs is set to survival.
          </template>
          <template v-else>
            Raiders from this vault come home wounded, never killed; defenders die only if their
            vault is set to survival.
          </template>
        </p>
      </div>

      <div class="flex flex-col gap-2">
        <span class="text-xs font-bold tracking-[0.12em] text-theme-primary/60">RAID PARTY</span>
        <DwellerPartyPicker
          :roster="roster"
          :selected-ids="selectedIds"
          :max="maxParty"
          :loading="partyLoading"
          :disabled="busy"
          @update:selected-ids="select"
        />
      </div>

      <Alert v-if="error" variant="destructive">
        <Icon icon="mdi:alert-circle-outline" />
        <AlertTitle>RAID REFUSED</AlertTitle>
        <AlertDescription>{{ error }}</AlertDescription>
      </Alert>
    </div>

    <template #footer>
      <TerminalModalActions
        cancel-label="CANCEL"
        confirm-label="SEND RAID"
        confirm-icon="mdi:sword-cross"
        :confirm-disabled="busy || partyLoading || !party.length"
        @cancel="close"
        @confirm="emit('confirm', [...party])"
      />
    </template>
  </TerminalModal>
</template>
