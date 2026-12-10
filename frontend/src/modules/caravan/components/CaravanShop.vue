<script setup lang="ts">
import { computed, ref } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'
import { Input } from '@/core/components/ui/input'
import { Label } from '@/core/components/ui/label'
import { useCountdown } from '@/core/composables/useCountdown'
import { computeRemainingSeconds, formatDuration } from '@/core/utils/time'
import type { CaravanState, CaravanStockLine } from '../services/caravanService'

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
const departureLabel = computed(() =>
  untilDeparture.value <= 0
    ? 'packing up'
    : formatDuration(untilDeparture.value, { omitZeroHours: true, suffix: 'left' })
)
const arrivalLabel = computed(() =>
  untilArrival.value <= 0
    ? 'due any moment'
    : formatDuration(untilArrival.value, { omitZeroHours: true, suffix: 'away' })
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

function canAfford(line: CaravanStockLine): boolean {
  return line.remaining > 0 && props.state.bottle_caps >= line.unit_price * quantityFor(line)
}

function buy(line: CaravanStockLine): void {
  emit('buy', line.item_name, quantityFor(line))
}

const rarityTone: Record<string, string> = {
  common: 'text-terminal-green/60',
  uncommon: 'text-(--color-uncommon)',
  rare: 'text-(--color-rare)',
  legendary: 'text-(--color-legendary)',
}
</script>

<template>
  <div
    v-if="!inTown"
    class="rounded border-2 border-terminal-green/30 bg-surface-raised p-8 text-center"
  >
    <Icon
      icon="mdi:road-variant"
      class="mx-auto mb-3 h-8 w-8 text-terminal-green/40"
      ariaHidden="true"
    />
    <p class="text-terminal-green/80">The road is empty.</p>
    <p class="mt-2 text-sm text-terminal-green/60">
      Next caravan arrives in <span class="font-bold text-terminal-green">{{ arrivalLabel }}</span>
    </p>
  </div>

  <template v-else-if="state.merchant">
    <div class="rounded border-2 border-terminal-green/40 bg-surface-raised p-6">
      <div class="flex flex-wrap items-baseline gap-3">
        <h2 class="text-2xl font-bold">{{ state.merchant.name }}</h2>
        <span
          class="inline-flex items-center gap-1.5 rounded border border-terminal-green/40 px-2 py-0.5 text-xs font-bold tracking-[0.12em]"
        >
          <Icon icon="mdi:access-point" class="h-3.5 w-3.5" ariaHidden="true" />
          IN TOWN
        </span>
      </div>
      <p class="mt-1 text-sm text-terminal-green/70">{{ state.merchant.title }}</p>
      <div class="mt-4 flex flex-wrap gap-6 text-sm">
        <span class="flex items-center gap-1.5">
          <Icon icon="mdi:tag-outline" class="h-4 w-4 text-terminal-green/60" ariaHidden="true" />
          Trades in <strong class="ml-1">{{ state.merchant.specialty }}</strong>
        </span>
        <span class="flex items-center gap-1.5">
          <Icon icon="mdi:clock-outline" class="h-4 w-4 text-terminal-green/60" ariaHidden="true" />
          Leaves in <strong class="ml-1">{{ departureLabel }}</strong>
        </span>
        <span class="flex items-center gap-1.5">
          <Icon icon="mdi:coins" class="h-4 w-4 text-(--color-caps)" ariaHidden="true" />
          <strong>{{ state.bottle_caps }}</strong> caps
        </span>
      </div>
    </div>

    <div class="rounded border-2 border-terminal-green/40 bg-surface-raised">
      <div
        class="grid grid-cols-[1fr_auto_auto_auto] items-center gap-3 border-b border-terminal-green/20 px-4 py-2 text-xs font-bold tracking-[0.14em] text-terminal-green/50"
      >
        <span>ON THE CART</span>
        <span class="text-right">LEFT</span>
        <span class="text-right">EACH</span>
        <span class="w-[104px]" />
      </div>

      <ul>
        <li
          v-for="(line, index) in state.stock"
          :key="line.item_name"
          class="grid grid-cols-[1fr_auto_auto_auto] items-center gap-3 border-b border-terminal-green/10 px-4 py-3 last:border-b-0"
          :class="{ 'opacity-40': line.remaining === 0 }"
        >
          <div class="min-w-0">
            <p class="truncate font-bold">{{ line.item_name }}</p>
            <p class="text-xs">
              <span :class="rarityTone[line.rarity] ?? 'text-terminal-green/60'">{{
                line.rarity
              }}</span>
              <span class="text-terminal-green/40"> · {{ line.item_type }}</span>
            </p>
          </div>

          <span class="text-right text-sm tabular-nums">
            {{ line.remaining }}<span class="text-terminal-green/40">/{{ line.quantity }}</span>
          </span>

          <span class="flex items-center justify-end gap-1 text-sm tabular-nums">
            <Icon icon="mdi:coins" class="h-3.5 w-3.5 text-(--color-caps)" ariaHidden="true" />
            {{ line.unit_price }}
          </span>

          <div class="flex w-[104px] items-center justify-end gap-2">
            <Label :for="`caravan-qty-${index}`" class="sr-only">
              Quantity of {{ line.item_name }}
            </Label>
            <Input
              :id="`caravan-qty-${index}`"
              type="number"
              :disabled="line.remaining === 0"
              :model-value="String(quantityFor(line))"
              class="w-12 px-1 py-1 text-right text-sm tabular-nums"
              @update:model-value="setQuantity(line, Number($event))"
            />
            <Button
              size="sm"
              :disabled="!canAfford(line) || busyItem === line.item_name"
              @click="buy(line)"
            >
              {{ line.remaining === 0 ? 'SOLD' : 'BUY' }}
            </Button>
          </div>
        </li>
      </ul>
    </div>

    <p class="text-xs text-terminal-green/40">
      Caps leave at the sale; nothing is reserved while the cart is open. The trader keeps the shelf
      until departure.
    </p>
  </template>
</template>
