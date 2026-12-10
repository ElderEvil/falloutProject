<script setup lang="ts">
import { computed, ref } from 'vue'
import PageContentRail from '@/core/components/common/PageContentRail.vue'
import PageHeader from '@/core/components/common/PageHeader.vue'
import CaravanShop from '../components/CaravanShop.vue'
import type { CaravanState } from '../services/caravanService'

/** Dev-only preview of the shop with no server: the same component the page renders, fed fixtures. */

const now = Date.now()
const hours = (count: number) => new Date(now + count * 3_600_000).toISOString()

const inTown: CaravanState = {
  status: 'in_town',
  merchant: {
    id: 'wolfgang',
    name: 'Crazy Wolfgang',
    title: 'Junk merchant, Canterbury Commons',
    specialty: 'junk',
  },
  departure_at: hours(2.4),
  next_arrival_at: hours(8),
  bottle_caps: 1240,
  stock: [
    {
      item_name: 'Scrap metal',
      rarity: 'common',
      item_type: 'junk',
      quantity: 6,
      remaining: 4,
      unit_price: 24,
    },
    {
      item_name: 'Circuit board',
      rarity: 'uncommon',
      item_type: 'junk',
      quantity: 3,
      remaining: 3,
      unit_price: 68,
    },
    {
      item_name: 'Laser pistol',
      rarity: 'rare',
      item_type: 'weapon',
      quantity: 1,
      remaining: 1,
      unit_price: 420,
    },
    {
      item_name: 'Ashur’s power armor',
      rarity: 'legendary',
      item_type: 'outfit',
      quantity: 1,
      remaining: 0,
      unit_price: 2100,
    },
  ],
}

const away: CaravanState = {
  status: 'away',
  merchant: null,
  departure_at: null,
  next_arrival_at: hours(3.1),
  bottle_caps: 1240,
  stock: [],
}

const scenarios = [
  { id: 'in_town', label: 'In town', state: inTown },
  { id: 'away', label: 'Away', state: away },
] as const

const activeId = ref<'in_town' | 'away'>('in_town')
const active = computed(
  () => scenarios.find((scenario) => scenario.id === activeId.value) ?? scenarios[0]
)

const receipts = ref<string[]>([])

function recordBuy(itemName: string, quantity: number): void {
  receipts.value.unshift(`bought ${quantity} × ${itemName}`)
}
</script>

<template>
  <div class="relative min-h-screen bg-terminal-background font-mono text-terminal-green">
    <PageContentRail class="flex flex-col gap-6">
      <PageHeader
        title="Caravan shop"
        icon="mdi:truck-delivery"
        subtitle="Preview only — fixtures, no server, no sales"
      />

      <div class="flex flex-wrap gap-2">
        <button
          v-for="scenario in scenarios"
          :key="scenario.id"
          type="button"
          class="rounded border px-3 py-1 text-xs font-bold tracking-[0.12em]"
          :class="
            activeId === scenario.id
              ? 'border-terminal-green bg-terminal-green text-black'
              : 'border-terminal-green/40 text-terminal-green/70'
          "
          @click="activeId = scenario.id"
        >
          {{ scenario.label.toUpperCase() }}
        </button>
      </div>

      <CaravanShop :state="active.state" @buy="recordBuy" />

      <div
        v-if="receipts.length"
        class="rounded border border-terminal-green/30 bg-surface-raised p-4"
      >
        <p class="text-xs font-bold tracking-[0.14em] text-terminal-green/50">RECEIPTS</p>
        <p v-for="(receipt, index) in receipts" :key="index" class="text-sm text-terminal-green/80">
          {{ receipt }}
        </p>
      </div>
    </PageContentRail>
  </div>
</template>
