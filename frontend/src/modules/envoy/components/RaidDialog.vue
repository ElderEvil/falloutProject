<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Alert, AlertDescription, AlertTitle } from '@/core/components/ui/alert'
import { Button } from '@/core/components/ui/button'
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
    /**
     * Survival vaults kill for good; standard vaults only wound. Modes are paired on the launch
     * path — a survival vault can only raid survival vaults — so this covers the target as well.
     */
    lethal?: boolean
  }>(),
  { partyLoading: false, busy: false, error: null, maxParty: 3, durationMinutes: 30, lethal: true }
)

const emit = defineEmits<{ 'update:open': [open: boolean]; confirm: [dwellerIds: string[]] }>()

const selectedIds = ref<string[]>([])
const acknowledged = ref(false)
let touched = false

function seed(): void {
  selectedIds.value = props.roster.slice(0, props.maxParty).map((dweller) => dweller.id)
}

watch(
  () => props.open,
  async (open) => {
    touched = false
    selectedIds.value = []
    acknowledged.value = false
    if (!open) return
    seed()
    if (!props.lethal) return
    // Land the keyboard on the gate, not on SEND RAID: the raid is one Enter away otherwise.
    await nextTick()
    document.getElementById('raid-lethal-ack')?.focus()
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

const sendDisabled = computed(
  () =>
    props.busy || props.partyLoading || !party.value.length || (props.lethal && !acknowledged.value)
)

/** The acknowledgement is a decision, not decoration: no send path skips it. */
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
          <template v-if="!lethal">
            Raiders from this vault come home wounded, never killed; defenders die only if their
            vault is set to survival.
          </template>
        </p>
      </div>

      <!-- The rule lives here, not in the fine print: the send stays locked until it is acknowledged. -->
      <div v-if="lethal" class="rounded border-2 border-destructive/60 bg-destructive/10 p-4">
        <p class="flex items-center gap-2 text-xs font-bold tracking-[0.12em] text-destructive">
          <Icon icon="mdi:skull-crossbones" class="h-4 w-4" :ariaHidden="true" />
          LETHAL RULES
        </p>
        <p id="raid-lethal-terms" role="alert" class="mt-2 text-sm leading-6 text-theme-primary/90">
          Survival vaults bury their dead for good: nobody revives. Defenders at that door and the
          raiders you send both stay dead. SEND RAID unlocks once you acknowledge it.
        </p>
        <Button
          id="raid-lethal-ack"
          type="button"
          variant="destructive"
          size="sm"
          class="mt-3 w-full justify-start text-left"
          :disabled="busy || acknowledged"
          :aria-describedby="'raid-lethal-terms'"
          :aria-pressed="acknowledged"
          @click="acknowledged = true"
        >
          <Icon
            :icon="acknowledged ? 'mdi:check-bold' : 'mdi:skull-crossbones'"
            class="h-4 w-4"
            :ariaHidden="true"
          />
          <span>
            {{
              acknowledged
                ? 'ACKNOWLEDGED — LETHAL TERMS ACCEPTED'
                : 'I UNDERSTAND — A SURVIVAL RAID KILLS PERMANENTLY'
            }}
          </span>
        </Button>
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
        :confirm-disabled="sendDisabled"
        @cancel="close"
        @confirm="send"
      />
    </template>
  </TerminalModal>
</template>
