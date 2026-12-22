<script setup lang="ts">
import { Icon } from '@iconify/vue/offline'
import { getDwellerDisplayName, type DwellerShort } from '@/modules/dwellers/models/dweller'

interface Props {
  /** Selected dwellers in slot order; missing slots render empty. */
  selectedDwellers: DwellerShort[]
  /** Raw selected count for the header — may exceed resolvable dwellers. */
  selectedCount: number
  maxPartySize: number
}

defineProps<Props>()

const emit = defineEmits<{
  (e: 'remove', dwellerId: string): void
}>()

const getDwellerName = (dweller: DwellerShort) => getDwellerDisplayName(dweller)
const getDwellerLevel = (dweller: DwellerShort) => dweller.level || 1
</script>

<template>
  <div class="party-slots rounded-lg border border-theme-primary/25 bg-surface p-3">
    <div
      class="slots-label mb-3 flex items-center gap-2 text-sm font-bold uppercase tracking-[0.08em] text-theme-primary/70"
    >
      <Icon icon="mdi:account-group" class="size-4" />
      Party Slots ({{ selectedCount }} / {{ maxPartySize }})
    </div>
    <div class="slots-grid flex flex-wrap gap-2">
      <div
        v-for="slot in maxPartySize"
        :key="slot"
        class="party-slot flex h-11 min-w-0 max-w-full flex-auto items-center justify-center rounded-md border-2 border-dashed border-theme-primary/30 px-2.5 transition-colors"
        :class="{
          'filled border-solid border-theme-primary/60 bg-theme-primary/5':
            selectedDwellers[slot - 1],
        }"
      >
        <div v-if="selectedDwellers[slot - 1]" class="slot-dweller flex w-full items-center gap-2">
          <span class="slot-name min-w-0 truncate text-sm font-bold text-theme-primary">{{
            getDwellerName(selectedDwellers[slot - 1])
          }}</span>
          <!-- The level belongs to the end of the row, not glued to the name. -->
          <span class="slot-level ml-auto shrink-0 text-xs tabular-nums text-theme-primary/55"
            >Lv. {{ getDwellerLevel(selectedDwellers[slot - 1]) }}</span
          >
          <button
            type="button"
            class="slot-remove -mr-1.5 grid size-7 shrink-0 place-items-center rounded text-danger transition-colors hover:bg-danger/20 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-theme-primary"
            :aria-label="`Remove ${getDwellerName(selectedDwellers[slot - 1])} from party`"
            @click="emit('remove', selectedDwellers[slot - 1].id)"
          >
            <Icon icon="mdi:close" class="size-4" />
          </button>
        </div>
        <div
          v-else
          class="slot-empty flex h-full w-full items-center justify-center gap-1.5 text-theme-primary/55"
        >
          <Icon icon="mdi:account-plus" class="size-4 shrink-0" />
          <span class="text-xs">Empty Slot</span>
        </div>
      </div>
    </div>
  </div>
</template>
