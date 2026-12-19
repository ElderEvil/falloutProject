<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Alert, AlertDescription, AlertTitle } from '@/core/components/ui/alert'
import TerminalModal from '@/core/components/common/TerminalModal.vue'
import TerminalModalActions from '@/core/components/common/TerminalModalActions.vue'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'
import DwellerPartyPicker from '@/modules/envoy/components/DwellerPartyPicker.vue'
import { raidXpTerms, type GuardReport, type RaidLootTerms } from '../models/envoy'
import { Switch } from '@/core/components/ui/switch'

const props = withDefaults(
  defineProps<{
    open: boolean
    /** Anything the sheet can name: an envoy signal or an atlas marker. */
    signal: { number: number; owner_username: string } | null
    guardReport?: GuardReport | null
    roster: DwellerShort[]
    partyLoading?: boolean
    busy?: boolean
    error?: string | null
    durationMinutes?: number
    maxParty?: number
    /** Survival vaults can kill raiders; standard vaults only wound them. */
    lethal?: boolean
    /** The server's loot terms, so the sheet never invents numbers or an item name. */
    loot?: RaidLootTerms | null
  }>(),
  { partyLoading: false, busy: false, error: null, maxParty: 3, durationMinutes: 30, lethal: true }
)

const emit = defineEmits<{ 'update:open': [open: boolean]; confirm: [dwellerIds: string[]] }>()

const selectedIds = ref<string[]>([])
/** Survival raids stay one click from launch only until the player says they understand. */
const lethalAcknowledged = ref(false)
let touched = false

function seed(): void {
  selectedIds.value = props.roster.slice(0, props.maxParty).map((dweller) => dweller.id)
}

watch(
  () => props.open,
  async (open) => {
    touched = false
    selectedIds.value = []
    lethalAcknowledged.value = false
    if (!open) return
    seed()
    if (!props.lethal) return
    // Focus the gate, not SEND RAID: the raid would otherwise be one Enter away.
    await nextTick()
    document.getElementById('raid-lethal-ack')?.focus()
  }
)

watch([() => props.roster, () => props.maxParty], () => {
  if (!props.open) return
  // The atlas fetches limits separately. Only resize the suggested party automatically.
  if (touched) selectedIds.value = party.value
  else seed()
})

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

/** Caps are a transfer in both modes; the junk is survival's payment for real death. */
const payout = computed(() => {
  const caps = props.loot
    ? `${props.loot.pct}% of their caps, ${props.loot.min}–${props.loot.max} (never more than they hold)`
    : 'a share of their caps, never more than they hold'
  if (!props.lethal) return `Caps only — ${caps}.`
  const item = props.loot?.itemName ?? 'salvage item'
  return `Caps plus one ${item} if storage has room — ${caps}.`
})

const sendDisabled = computed(
  () =>
    props.busy ||
    props.partyLoading ||
    !party.value.length ||
    party.value.length > props.maxParty ||
    (props.lethal && !lethalAcknowledged.value)
)

/** The acknowledgement is a decision, not decoration: no confirm path may skip it. */
function send(): void {
  if (sendDisabled.value) return
  emit('confirm', [...party.value])
}

function close(): void {
  emit('update:open', false)
}
</script>

<template>
  <TerminalModal
    :open="open"
    :title="`RAID VAULT ${signal?.number ?? ''}`"
    icon="mdi:sword-cross"
    size="xl"
    max-height="90"
    :show-close="!busy"
    @update:open="emit('update:open', $event)"
    @close="close"
  >
    <div class="flex min-h-0 flex-col gap-4 overflow-y-auto px-4 py-4 sm:px-6">
      <div class="flex flex-col gap-1">
        <span class="text-xs font-bold tracking-[0.12em] text-theme-primary/60">TARGET</span>
        <span class="text-sm font-bold text-theme-primary">{{ target }}</span>
        <p v-if="guardReport" role="status" class="text-sm text-theme-primary/85">
          <template v-if="guardReport.state === 'checking'">Checking defences…</template>
          <template v-else-if="guardReport.state === 'ready'">
            <span>Guard estimate · {{ guardReport.estimate }}</span>
            <span class="block text-xs text-theme-primary/60">Weaker guard: smaller cut</span>
          </template>
          <span v-else class="text-warning">Scouting unavailable · {{ guardReport.reason }}</span>
        </p>
      </div>

      <div class="flex flex-col gap-1">
        <span class="text-xs font-bold tracking-[0.12em] text-theme-primary/60"
          >LOOT ON VICTORY</span
        >
        <span class="text-sm text-theme-primary/80">{{ payout }}</span>
        <span v-if="loot?.baseXp" class="text-sm text-theme-primary">
          {{ raidXpTerms(loot.baseXp, loot.winXp) }}
        </span>
      </div>

      <div
        class="rounded border p-4"
        :class="lethal ? 'border-danger/60 bg-danger/10' : 'border-warning/40 bg-warning/5'"
      >
        <p
          class="text-xs font-bold tracking-[0.12em]"
          :class="lethal ? 'text-danger' : 'text-warning'"
        >
          {{ lethal ? 'LETHAL RAID' : 'TERMS' }}
        </p>
        <p
          :id="lethal ? 'raid-lethal-terms' : undefined"
          :role="lethal ? 'alert' : undefined"
          class="mt-2 text-sm leading-6 text-theme-primary/80"
        >
          Your raiders leave their posts for {{ durationMinutes }} minutes. The defenders at the
          door take the hit first. Guards can change until launch.
          <template v-if="lethal">
            This vault runs survival rules: anything at 0 HP is lost permanently, the raiders you
            send included. The party cannot be recalled once it is away.
          </template>
          <template v-else>
            Standard raid: raiders and defenders come home wounded, never killed.
          </template>
        </p>
        <div v-if="lethal" class="mt-3 flex items-center gap-3">
          <Switch
            id="raid-lethal-ack"
            :checked="lethalAcknowledged"
            aria-label="I understand this raid can kill dwellers permanently"
            aria-describedby="raid-lethal-terms"
            @update:checked="lethalAcknowledged = $event"
          />
          <span class="text-sm text-theme-primary">I understand dwellers can die permanently.</span>
        </div>
      </div>

      <div class="flex flex-col gap-2">
        <span class="text-xs font-bold tracking-[0.12em] text-theme-primary/60">RAID PARTY</span>
        <DwellerPartyPicker
          :roster="roster"
          :selected-ids="party"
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
        :confirm-disabled="sendDisabled"
        @cancel="close"
        @confirm="send"
      />
    </template>
  </TerminalModal>
</template>
