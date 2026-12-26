<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Badge } from '@/core/components/ui/badge'
import { Button } from '@/core/components/ui/button'
import { useNow } from '@/core/composables/useNow'
import { useToast } from '@/core/composables/useToast'
import { getErrorMessage } from '@/core/utils/errorHandler'
import { useAuthStore } from '@/modules/auth/stores/auth'
import DwellerFigure from '@/modules/dwellers/components/DwellerFigure.vue'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import {
  complaintsHeard,
  orderStatus,
  selfGoverned,
  type OrderOption,
  type OverseerCandidate,
  type PetitionBoard,
} from '../../models/petition'
import { useStepFocus } from '../../composables/useStepFocus'
import { usePetitionBoardStore } from '../../stores/petitionBoard'
import OrderEffects from './OrderEffects.vue'
import OverseerPicker from './OverseerPicker.vue'

const props = defineProps<{ vaultId: string; board: PetitionBoard }>()

type Step =
  | { name: 'desk' }
  | { name: 'choose' }
  | { name: 'leave' }
  | { name: 'appoint'; candidate: OverseerCandidate }
  | { name: 'confirm'; order: OrderOption }

const authStore = useAuthStore()
const boardStore = usePetitionBoardStore()
const { filter: dwellers } = useDwellerStore()
const toast = useToast()
const now = useNow(30_000)

const step = ref<Step>({ name: 'desk' })
const exact = ref(false)

const desk = computed(() => props.board.orders ?? null)
const options = computed(() => desk.value?.options ?? [])
const status = computed(() => (desk.value ? orderStatus(desk.value, now.value) : null))
// Never past its time, even when the refresh at expiry fails.
const active = computed(() =>
  status.value?.open
    ? undefined
    : options.value.find((option) => option.key === desk.value?.active_key)
)
const available = computed(() => options.value.filter((option) => !option.locked_reason))
const overseer = computed(() => props.board.overseer)
const elected = computed(() => selfGoverned(props.board))
const residentOf = (id?: string) => dwellers.allDwellers.find((entry) => entry.id === id)
const firstName = (id: string, name: string) => residentOf(id)?.first_name ?? name
const candidate = computed(() => (step.value.name === 'appoint' ? step.value.candidate : null))
const pickedName = computed(() =>
  candidate.value ? firstName(candidate.value.dweller_id, candidate.value.name) : ''
)
const holderName = computed(() =>
  overseer.value ? firstName(overseer.value.dweller_id, overseer.value.name) : ''
)
/** What the picked person would change, in one sentence. */
const pickedBrings = computed(() => {
  if (!candidate.value) return ''
  const { order_keys: keys, capacity } = candidate.value
  const labels = options.value.filter((order) => keys.includes(order.key)).map((o) => o.label)
  const hears = `can hear ${complaintsHeard(capacity)} at a time`
  return labels.length
    ? `${pickedName.value} adds ${labels.join(' and ')}, and ${hears}.`
    : `${pickedName.value} adds no extra orders, and ${hears}.`
})
/** Changing the chair ends a running order, but not the wait for the next one. */
const endsOrder = computed(() =>
  active.value
    ? `${active.value.label} will stop immediately. You must still wait ${status.value?.wait ?? 'out the day'} to give another order.`
    : null
)

// The order has just run out: only the server knows what is in force now.
watch(
  () => status.value?.open,
  (isOpen) => {
    if (isOpen && desk.value?.next_order_at) void boardStore.fetchBoard(props.vaultId)
  }
)
// Someone else's change, a pause or another vault makes a half-made choice meaningless.
watch([() => props.vaultId, () => overseer.value?.dweller_id, () => desk.value?.paused], () => {
  step.value = { name: 'desk' }
})

useStepFocus(useTemplateRef<HTMLElement>('root'), () => step.value.name)

function back(): void {
  step.value =
    step.value.name === 'appoint' || step.value.name === 'leave'
      ? { name: 'choose' }
      : { name: 'desk' }
}

/** Run one change; a refusal stays on screen only for the vault and session that asked. */
async function change(
  action: () => Promise<unknown>,
  done: string,
  expectedOrder?: string
): Promise<void> {
  const { vaultId } = props
  const session = authStore.sessionGeneration
  const stillHere = () => vaultId === props.vaultId && session === authStore.sessionGeneration
  if (boardStore.acting) return
  try {
    await action()
    if (!stillHere()) return
    step.value = { name: 'desk' }
    if (expectedOrder && boardStore.boardFor(vaultId)?.orders?.active_key !== expectedOrder) {
      toast.warning('The order is no longer in force. Check the Office for the latest status.')
      return
    }
    toast.success(done)
  } catch (error) {
    if (stillHere()) toast.error(getErrorMessage(error))
  }
}

const appoint = (chosen: OverseerCandidate) =>
  change(
    () => boardStore.appoint(props.vaultId, chosen.dweller_id),
    `${chosen.name} is now Overseer.`
  )
const removeOverseer = () =>
  change(() => boardStore.recall(props.vaultId), 'Your vault has no Overseer now.')
const give = (order: OrderOption) =>
  change(
    () => boardStore.issueOrder(props.vaultId, order.key, overseer.value!.dweller_id),
    `${order.label} is in force.`,
    order.key
  )

const mainAction = computed(() => {
  const current = step.value
  const action = (label: string, icon: string, run: () => void, destructive = false) => ({
    label: boardStore.acting ? 'Saving…' : label,
    icon,
    disabled: boardStore.acting,
    destructive,
    run,
  })
  if (current.name === 'appoint')
    return action(`Appoint ${pickedName.value}`, 'mdi:account-check', () =>
      appoint(current.candidate)
    )
  if (current.name === 'leave')
    return action(`Remove ${holderName.value}`, 'mdi:account-remove', removeOverseer, true)
  if (current.name === 'confirm')
    return action('Give order', 'mdi:check', () => give(current.order))
  if (current.name === 'desk' && !overseer.value && !elected.value)
    return action('Choose an Overseer', 'mdi:account-plus', () => {
      step.value = { name: 'choose' }
    })
  return null
})
defineExpose({ mainAction, back: computed(() => (step.value.name === 'desk' ? null : back)) })
</script>

<template>
  <section v-if="desk && status" ref="root" class="order-desk" aria-label="Daily order">
    <!-- Stays while its review is open, so Back returns to the same search and card. -->
    <OverseerPicker
      v-if="['choose', 'appoint', 'leave'].includes(step.name)"
      v-show="step.name === 'choose'"
      :vault-id="vaultId"
      :orders="options"
      :incumbent-id="overseer?.dweller_id"
      @pick="step = { name: 'appoint', candidate: $event }"
      @leave-empty="step = { name: 'leave' }"
    />

    <div
      v-if="step.name !== 'desk' && step.name !== 'choose'"
      class="order-review mx-auto flex max-w-2xl gap-6 p-4"
    >
      <DwellerFigure
        v-if="step.name !== 'confirm'"
        :resident="residentOf(candidate?.dweller_id ?? overseer?.dweller_id)"
        :alt="candidate?.name ?? overseer?.name ?? ''"
        class="h-52 w-32 shrink-0"
      />
      <div class="flex flex-1 flex-col gap-3 text-base">
        <template v-if="step.name === 'appoint'">
          <h3 tabindex="-1" class="outline-none text-xl font-bold text-theme-primary">
            {{
              overseer
                ? `Replace ${overseer.name} with ${step.candidate.name}?`
                : `Appoint ${step.candidate.name}?`
            }}
          </h3>
          <p>{{ pickedBrings }}</p>
          <p class="text-muted-foreground">{{ pickedName }} keeps the same job.</p>
        </template>
        <template v-else-if="step.name === 'leave'">
          <h3 tabindex="-1" class="outline-none text-xl font-bold text-theme-primary">
            Remove {{ holderName }} as Overseer?
          </h3>
          <p>Nobody can give orders until you choose someone else.</p>
          <p>You can still hear {{ complaintsHeard(1) }} at a time.</p>
        </template>
        <template v-else>
          <h3 tabindex="-1" class="outline-none text-xl font-bold text-theme-primary">
            Give the order for {{ step.order.label }}?
          </h3>
          <OrderEffects :effects="step.order.effects" :exact="exact" />
          <p>This costs no caps. You can’t give another order for 24 hours.</p>
          <p v-if="board.election">If someone else wins the election, this order ends.</p>
        </template>
        <p v-if="step.name !== 'confirm' && endsOrder" class="text-warning">{{ endsOrder }}</p>
      </div>
    </div>

    <div
      v-else-if="step.name === 'desk' && !overseer"
      class="flex flex-col items-center gap-2 py-4 text-center"
    >
      <h3 tabindex="-1" class="outline-none text-xl font-bold text-theme-primary">
        {{ elected ? 'Waiting for the election.' : 'Who should lead the vault?' }}
      </h3>
      <template v-if="!elected">
        <p>Your Overseer can give one order a day. Different people bring different choices.</p>
        <p class="text-sm text-muted-foreground">They can keep their current job.</p>
        <p v-if="!status.open" class="order-status text-warning">{{ status.text }}</p>
      </template>
    </div>

    <div v-else-if="step.name === 'desk' && overseer" class="flex flex-col gap-3">
      <div class="flex items-center gap-3 border-b border-theme-primary/20 pb-2">
        <DwellerFigure
          :resident="residentOf(overseer.dweller_id)"
          :alt="overseer.name"
          class="h-16 w-12 shrink-0"
        />
        <div class="min-w-0">
          <p class="overseer-name text-base font-bold text-theme-primary">{{ overseer.name }}</p>
          <p class="text-sm text-muted-foreground">
            Overseer · can hear {{ complaintsHeard(board.capacity) }} at a time
          </p>
        </div>
        <Button
          v-if="!elected"
          variant="outline"
          class="ml-auto h-10"
          @click="step = { name: 'choose' }"
          >Change Overseer</Button
        >
      </div>

      <div
        v-if="active"
        class="order-active flex flex-col gap-2 rounded border border-theme-primary bg-surface-sunken p-3"
      >
        <div class="flex items-center justify-between gap-3">
          <h3 tabindex="-1" class="outline-none text-lg font-bold text-theme-primary">
            {{ active.label }}
          </h3>
          <Badge>In force</Badge>
        </div>
        <OrderEffects :effects="active.effects" exact />
        <p class="order-status text-sm text-muted-foreground">
          {{
            status.wait ? `${status.wait} left` : 'Vault paused. Resume it to continue the clock.'
          }}
        </p>
      </div>
      <p v-else-if="!status.open" class="order-status text-base">{{ status.text }}</p>
      <template v-else>
        <div class="flex flex-wrap items-baseline justify-between gap-x-3">
          <h3 tabindex="-1" class="outline-none text-lg font-bold text-theme-primary">
            What’s today’s order?
          </h3>
          <p class="text-sm text-muted-foreground">
            {{ available.length }} choices, for 24 hours. Happiness changes slowly.
            <Button variant="link" size="xs" @click="exact = !exact">{{
              exact ? 'Hide exact effects' : 'Show exact effects'
            }}</Button>
          </p>
        </div>
        <ul class="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          <li v-for="option in available" :key="option.key">
            <Button
              variant="outline"
              class="order-option h-full w-full flex-col items-stretch justify-start gap-1 whitespace-normal px-3 py-2 text-left font-normal"
              :aria-label="`Review ${option.label}`"
              @click="step = { name: 'confirm', order: option }"
            >
              <span class="flex items-center justify-between text-base font-bold"
                >{{ option.label }}<Icon icon="mdi:chevron-right" class="size-5" :ariaHidden="true"
              /></span>
              <OrderEffects :effects="option.effects" :exact="exact" />
            </Button>
          </li>
        </ul>
      </template>
    </div>
  </section>
</template>
