<script setup lang="ts">
import { computed, ref } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'
import ItemIcon from '@/core/components/common/ItemIcon.vue'
import { useCountdown } from '@/core/composables/useCountdown'
import { computeRemainingSeconds } from '@/core/utils/time'
import type { CaravanState, CaravanStockLine } from '../services/caravanService'
import VaultActor from '@/modules/dwellers/components/VaultActor.vue'
import { formatCountdown } from '../utils/countdown'
import { TRADER_LOOKS } from '../models/traderLooks'

/** The shop itself: the trader, the cart and the caps. Pure presentation — the page owns the data. */
const props = defineProps<{ state: CaravanState; busyItem?: string | null }>()
const emit = defineEmits<{ buy: [itemName: string, quantity: number] }>()

const quantities = ref<Record<string, number>>({})

const departureSeconds = computed(() => {
  const departure = props.state.departure_at
  return departure ? computeRemainingSeconds(departure, Date.now()) : 0
})
const arrivalSeconds = computed(() =>
  computeRemainingSeconds(props.state.next_arrival_at, Date.now())
)
const { secondsLeft: untilDeparture } = useCountdown(departureSeconds)
const { secondsLeft: untilArrival } = useCountdown(arrivalSeconds)

const inTown = computed(() => props.state.status === 'in_town' && props.state.merchant !== null)
// Bare durations: the sentence already says "Leaves in", so a "left" suffix would read twice.
const departureRemaining = computed(() =>
  untilDeparture.value <= 0 ? 'packing up' : formatCountdown(untilDeparture.value)
)
const arrivalRemaining = computed(() =>
  untilArrival.value <= 0 ? 'due any moment' : formatCountdown(untilArrival.value)
)

function quantityFor(line: CaravanStockLine): number {
  const wanted = quantities.value[line.item_name] ?? 1
  return Math.min(Math.max(1, wanted), Math.max(line.remaining, 1))
}

function setQuantity(line: CaravanStockLine, value: number): void {
  quantities.value[line.item_name] = Math.min(
    Math.max(1, Math.floor(value) || 1),
    Math.max(line.remaining, 1)
  )
}

/** "Stimpak · common · stimpak" says the name twice; the type only earns its place when it differs. */
function showsType(line: CaravanStockLine): boolean {
  return line.item_type.toLowerCase() !== line.item_name.toLowerCase()
}

function canAfford(line: CaravanStockLine): boolean {
  return line.remaining > 0 && props.state.bottle_caps >= line.unit_price * quantityFor(line)
}

function buy(line: CaravanStockLine): void {
  emit('buy', line.item_name, quantityFor(line))
}

const trader = computed(() => TRADER_LOOKS[props.state.merchant?.id ?? ''])

/** A merchant titled "chems and meds" should not also be introduced as trading in chems. */
const specialtyLine = computed(() => {
  const title = props.state.merchant?.title?.toLowerCase() ?? ''
  const specialty = props.state.merchant?.specialty ?? ''
  return specialty && !title.includes(specialty.toLowerCase())
    ? `${props.state.merchant?.title} · trades in ${specialty}`
    : (props.state.merchant?.title ?? '')
})

const rarityTone: Record<string, string> = {
  common: 'text-terminal-green/60',
  uncommon: 'text-(--color-uncommon)',
  rare: 'text-(--color-rare)',
  legendary: 'text-(--color-legendary)',
}
</script>

<template>
  <div v-if="!inTown" class="rounded border-2 border-terminal-green/30 bg-surface-raised px-6 py-5">
    <p class="flex items-center gap-2 font-bold">
      <Icon icon="mdi:road-variant" class="h-5 w-5 text-terminal-green/40" ariaHidden="true" />
      The road is empty.
    </p>
    <p class="mt-1 text-sm text-terminal-green/60">
      Next caravan arrives in
      <span class="font-bold text-terminal-green">{{ arrivalRemaining }}</span>
    </p>
  </div>

  <template v-else-if="state.merchant">
    <!-- The trader, in one strip: who, what, how long, how much. -->
    <div class="w-full max-w-3xl rounded border-2 border-terminal-green/40 bg-surface-raised p-4">
      <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div
          class="relative flex shrink-0 items-center justify-center"
          :class="trader ? 'h-28 w-14' : 'size-8'"
        >
          <VaultActor
            :model="trader?.model"
            :outfit="trader?.outfit"
            clip="talk"
            facing="right"
            :label="state.merchant.name"
            variant="fill"
          >
            <Icon
              icon="mdi:truck-delivery"
              class="size-8 text-terminal-green/80"
              ariaHidden="true"
            />
          </VaultActor>
        </div>
        <div class="min-w-0 flex-1">
          <div class="flex flex-wrap items-baseline gap-2">
            <h2 class="text-xl leading-tight font-bold">{{ state.merchant.name }}</h2>
            <span
              class="inline-flex items-center gap-1 rounded border border-terminal-green/40 px-1.5 py-px text-[10px] font-bold tracking-[0.12em]"
            >
              <Icon icon="mdi:access-point" class="h-3 w-3" ariaHidden="true" />
              IN TOWN
            </span>
          </div>
          <p class="truncate text-xs text-terminal-green/60">{{ specialtyLine }}</p>
        </div>
        <div
          class="flex items-center gap-4 border-l border-terminal-green/20 pl-4 text-sm tabular-nums"
        >
          <span class="flex items-center gap-1.5" title="Time until the cart leaves">
            <Icon
              icon="mdi:clock-outline"
              class="h-4 w-4 text-terminal-green/60"
              ariaHidden="true"
            />
            Leaves in <strong>{{ departureRemaining }}</strong>
          </span>
          <span class="flex items-center gap-1.5" title="Caps on hand">
            <Icon icon="mdi:coins" class="h-4 w-4 text-(--color-caps)" ariaHidden="true" />
            <strong>{{ state.bottle_caps }}</strong>
          </span>
        </div>
      </div>
    </div>

    <!-- The cart: picture, name, price, count, buy — nothing else. -->
    <div class="w-full max-w-3xl rounded border-2 border-terminal-green/40 bg-surface-raised">
      <ul>
        <li
          v-for="line in state.stock"
          :key="line.item_name"
          class="grid grid-cols-[3rem_minmax(0,1fr)_3.5rem_4.5rem_auto_auto] items-center gap-3 border-b border-terminal-green/10 px-4 py-2.5 last:border-b-0"
          :class="{ 'opacity-40': line.remaining === 0 }"
        >
          <ItemIcon
            :item="{ name: line.item_name, image_url: line.image_url }"
            :item-type="line.item_type"
            :alt="line.item_name"
            img-class="h-12 w-12 object-contain"
            icon-class="h-8 w-8 text-terminal-green/70"
          />

          <div class="flex min-w-0 items-baseline gap-3">
            <p class="min-w-0 truncate leading-tight font-bold">{{ line.item_name }}</p>
            <span class="shrink-0 text-xs text-terminal-green/60">
              <span :class="rarityTone[line.rarity] ?? 'text-terminal-green/60'">{{
                line.rarity
              }}</span>
              <template v-if="showsType(line)"> · {{ line.item_type }}</template>
            </span>
          </div>

          <span
            class="text-right text-xs tabular-nums"
            :class="line.remaining === 0 ? 'text-terminal-green/40' : 'text-terminal-green/75'"
            :title="`${line.remaining} of ${line.quantity} left on the cart`"
          >
            {{ line.remaining }}/{{ line.quantity }}
          </span>

          <span class="flex items-center justify-end gap-1 text-sm tabular-nums">
            <Icon icon="mdi:coins" class="h-3.5 w-3.5 text-(--color-caps)" ariaHidden="true" />
            {{ line.unit_price }}
          </span>

          <!-- A plain stepper: a number input here grew browser spinners nobody could hit. -->
          <div
            class="flex h-9 items-stretch overflow-hidden rounded border border-terminal-green/40"
          >
            <Button
              type="button"
              variant="ghost"
              size="sm"
              class="h-full w-7 rounded-none px-0 text-base leading-none hover:bg-terminal-green/10 disabled:text-terminal-green/45"
              :disabled="line.remaining === 0 || quantityFor(line) <= 1"
              :aria-label="`One fewer ${line.item_name}`"
              @click="setQuantity(line, quantityFor(line) - 1)"
            >
              −
            </Button>
            <span class="flex w-7 items-center justify-center text-sm tabular-nums">{{
              quantityFor(line)
            }}</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              class="h-full w-7 rounded-none px-0 text-base leading-none hover:bg-terminal-green/10 disabled:text-terminal-green/45"
              :disabled="line.remaining === 0 || quantityFor(line) >= line.remaining"
              :aria-label="`One more ${line.item_name}`"
              @click="setQuantity(line, quantityFor(line) + 1)"
            >
              +
            </Button>
          </div>

          <Button
            size="sm"
            class="h-9 w-16"
            :disabled="!canAfford(line) || !!busyItem"
            @click="buy(line)"
          >
            {{ line.remaining === 0 ? 'SOLD' : 'BUY' }}
          </Button>
        </li>
      </ul>
    </div>

    <p class="max-w-3xl text-xs text-terminal-green/40">
      Caps leave at the sale; nothing is reserved while the cart is open. The trader keeps the shelf
      until departure.
    </p>
  </template>
</template>
