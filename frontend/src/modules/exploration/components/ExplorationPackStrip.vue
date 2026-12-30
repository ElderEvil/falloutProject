<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Progress } from '@/core/components/ui/progress'
import { getItemIcon, getRarityBorderClass, getRarityTextClass } from '@/core/models/items'
import type { Exploration, LootItem } from '@/modules/exploration/stores/exploration'

const props = withDefaults(
  defineProps<{
    exploration: Exploration
    /** List every carried pack item with its icon, rarity and quantity. */
    detailed?: boolean
  }>(),
  { detailed: false }
)

// Keep this filter in step with the backend pack rule in
// backend/app/utils/exploration_carry.py: capacity is 15 + 2 x Strength, and
// equipped gear plus stimpaks/radaways (the medical pouch) never take pack slots.
const POUCH_ITEM_TYPES = new Set(['stimpak', 'radaway'])

const isPouchItem = (item: LootItem) => {
  const type = (item.item_type ?? '').trim().toLowerCase()
  if (type) return POUCH_ITEM_TYPES.has(type)
  // Legacy entries may predate item_type; the name is the only signal left.
  return POUCH_ITEM_TYPES.has((item.item_name ?? '').trim().toLowerCase())
}

const packItems = computed<LootItem[]>(() =>
  (props.exploration.loot_collected ?? []).filter((item) => !item.equipped && !isPouchItem(item))
)

const derivedSlotsUsed = computed(() =>
  packItems.value.reduce((total, item) => total + Math.max(1, Number(item.quantity) || 1), 0)
)

// The payload numbers are authoritative once the backend ships them; the local
// derivation keeps the strip honest on payloads that predate the change.
const capacity = computed(
  () => props.exploration.carry_capacity ?? 15 + 2 * (props.exploration.dweller_strength ?? 0)
)
const used = computed(() => props.exploration.pack_slots_used ?? derivedSlotsUsed.value)

const isFull = computed(() => capacity.value > 0 && used.value >= capacity.value)
const fillPercentage = computed(() =>
  capacity.value > 0 ? Math.min(100, (used.value / capacity.value) * 100) : 0
)
</script>

<template>
  <div class="pack-strip grid gap-2 text-xs text-muted-foreground">
    <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span v-if="!detailed" class="text-[0.625rem] uppercase tracking-[0.05em]">Pack</span>
      <span
        class="pack-count font-bold tabular-nums"
        :class="isFull ? 'text-warning' : 'text-foreground'"
      >
        {{ used }} / {{ capacity }}
      </span>
      <Progress
        class="h-1 min-w-16 flex-1"
        size="xs"
        :tone="isFull ? 'warning' : 'default'"
        :model-value="fillPercentage"
        label="Pack capacity"
        :value-text="`${used} of ${capacity} slots`"
      />
      <span
        v-if="isFull"
        class="pack-full-tag rounded-sm border border-warning/40 px-1 text-[0.625rem] font-bold uppercase tracking-[0.05em] text-warning"
      >
        Pack full
      </span>
    </div>

    <div v-if="detailed" class="pack-detail [--color-rarity-rare:var(--color-theme-primary)]">
      <p v-if="packItems.length === 0" class="text-[0.6875rem] italic opacity-70">Pack is empty.</p>
      <ul
        v-else
        class="grid max-h-[260px] grid-cols-[repeat(auto-fill,minmax(min(100%,8.5rem),1fr))] gap-1.5 overflow-y-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-theme-primary"
        tabindex="0"
        aria-label="Pack items"
      >
        <li
          v-for="(item, index) in packItems"
          :key="`${item.item_name}-${item.found_at}-${index}`"
          class="pack-detail-item flex min-w-0 flex-col justify-between gap-1 rounded border-l-[3px] bg-black/30 px-2 py-1.5"
          :class="getRarityBorderClass(item.rarity)"
        >
          <span class="flex items-start gap-1.5">
            <Icon
              :icon="getItemIcon(item.item_type ?? 'item', { name: item.item_name })"
              class="size-4 shrink-0"
              :class="getRarityTextClass(item.rarity)"
            />
            <span class="font-semibold wrap-anywhere" :class="getRarityTextClass(item.rarity)">
              {{ item.item_name }}
            </span>
          </span>
          <span class="flex items-center justify-between gap-1 pl-5.5 text-[0.6875rem]">
            <span class="font-semibold" :class="getRarityTextClass(item.rarity)">
              {{ item.rarity }}
            </span>
            <span class="font-semibold tabular-nums text-foreground">x{{ item.quantity }}</span>
          </span>
        </li>
      </ul>
    </div>
  </div>
</template>
