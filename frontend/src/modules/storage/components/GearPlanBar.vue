<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'
import { useStorageStore } from '../stores/storage'
import type { GearPlanOutfitRow, GearPlanWeaponRow } from '../services/storageService'

const props = defineProps<{ vaultId: string }>()
const storage = useStorageStore()
const { gearPlan } = storeToRefs(storage)
const weaponsListId = useId()
const outfitsListId = useId()

const weaponsExpanded = ref(false)
const outfitsExpanded = ref(false)

const capacity = computed(() => gearPlan.value?.capacity)
const weapons = computed(() => gearPlan.value?.weapons ?? [])
const outfits = computed(() => gearPlan.value?.outfits ?? [])

// A line exists only to say something: spare stock and a row to show.
const showWeapons = computed(
  () => (capacity.value?.weapons_spare ?? 0) > 0 && weapons.value.length > 0
)
const showOutfits = computed(
  () => (capacity.value?.outfits_spare ?? 0) > 0 && outfits.value.length > 0
)

const formatCount = (value: number) => value.toLocaleString('en-US')
const plural = (value: number, singular: string, pluralForm: string) =>
  value === 1 ? singular : pluralForm

const weaponsSummary = computed(
  () =>
    `${formatCount(capacity.value?.weapons_spare ?? 0)} spare ${plural(
      capacity.value?.weapons_spare ?? 0,
      'weapon',
      'weapons'
    )} · ${formatCount(capacity.value?.weapons_unarmed ?? 0)} unarmed`
)
const outfitsSummary = computed(
  () =>
    `${formatCount(capacity.value?.outfits_spare ?? 0)} spare ${plural(
      capacity.value?.outfits_spare ?? 0,
      'outfit',
      'outfits'
    )} · ${formatCount(capacity.value?.outfits_without ?? 0)} without`
)

const weaponsTruncated = computed(() => (capacity.value?.weapons_spare ?? 0) > weapons.value.length)
const outfitsTruncated = computed(() => (capacity.value?.outfits_spare ?? 0) > outfits.value.length)

function weaponDweller(row: GearPlanWeaponRow): string {
  return `${row.dweller_name} (lv ${row.dweller_level})`
}

function outfitDweller(row: GearPlanOutfitRow): string {
  const level = `${row.dweller_name} (lv ${row.dweller_level}`
  if (!row.room_name) return `${level})`
  const tier = row.room_tier == null ? '' : ` T${row.room_tier}`
  return `${level} · ${row.room_name}${tier})`
}

// Vault-scoped like the maintenance panel: reload when the vault changes.
watch(
  () => props.vaultId,
  (vaultId) => {
    if (vaultId) void storage.loadGearPlan(vaultId)
  },
  { immediate: true }
)
</script>

<template>
  <section
    v-if="showWeapons || showOutfits"
    aria-label="Gear plan"
    class="space-y-1 font-mono text-xs"
  >
    <div v-if="showWeapons">
      <Button
        variant="ghost"
        size="xs"
        class="h-auto w-full justify-start gap-1 px-0 py-0 font-normal text-theme-accent/70 hover:bg-transparent hover:text-theme-accent"
        :aria-expanded="weaponsExpanded"
        :aria-controls="weaponsExpanded ? weaponsListId : undefined"
        @click="weaponsExpanded = !weaponsExpanded"
      >
        <span class="min-w-0 truncate">{{ weaponsSummary }}</span>
        <Icon
          :icon="weaponsExpanded ? 'mdi:chevron-up' : 'mdi:chevron-down'"
          class="size-4 shrink-0"
          :ariaHidden="true"
        />
      </Button>
      <ul v-if="weaponsExpanded" :id="weaponsListId" class="mt-1 space-y-1 pl-2">
        <li
          v-for="row in weapons"
          :key="row.item_id"
          class="flex items-baseline justify-between gap-3"
        >
          <span class="min-w-0 truncate">
            <span class="text-theme-accent/70">{{ weaponDweller(row) }}</span
            ><span class="text-theme-accent/40" :aria-hidden="true"> ← </span
            ><span class="text-theme-primary">{{ row.item_name }}</span>
          </span>
          <span class="shrink-0 text-theme-accent">{{ ' ' + row.gain_label }}</span>
        </li>
      </ul>
      <p v-if="weaponsExpanded && weaponsTruncated" class="mt-1 pl-2 text-theme-accent/60">
        showing the first {{ weapons.length }} of {{ formatCount(capacity?.weapons_spare ?? 0) }}
      </p>
    </div>

    <div v-if="showOutfits">
      <Button
        variant="ghost"
        size="xs"
        class="h-auto w-full justify-start gap-1 px-0 py-0 font-normal text-theme-accent/70 hover:bg-transparent hover:text-theme-accent"
        :aria-expanded="outfitsExpanded"
        :aria-controls="outfitsExpanded ? outfitsListId : undefined"
        @click="outfitsExpanded = !outfitsExpanded"
      >
        <span class="min-w-0 truncate">{{ outfitsSummary }}</span>
        <Icon
          :icon="outfitsExpanded ? 'mdi:chevron-up' : 'mdi:chevron-down'"
          class="size-4 shrink-0"
          :ariaHidden="true"
        />
      </Button>
      <ul v-if="outfitsExpanded" :id="outfitsListId" class="mt-1 space-y-1 pl-2">
        <li
          v-for="row in outfits"
          :key="row.item_id"
          class="flex items-baseline justify-between gap-3"
        >
          <span class="min-w-0 truncate">
            <span class="text-theme-accent/70">{{ outfitDweller(row) }}</span
            ><span class="text-theme-accent/40" :aria-hidden="true"> ← </span
            ><span class="text-theme-primary">{{ row.item_name }}</span>
          </span>
          <span class="shrink-0 text-theme-accent">{{ ' ' + row.gain_label }}</span>
        </li>
      </ul>
      <p v-if="outfitsExpanded && outfitsTruncated" class="mt-1 pl-2 text-theme-accent/60">
        showing the first {{ outfits.length }} of {{ formatCount(capacity?.outfits_spare ?? 0) }}
      </p>
    </div>
  </section>
</template>
