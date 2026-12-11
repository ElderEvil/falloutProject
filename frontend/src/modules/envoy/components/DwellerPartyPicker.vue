<script setup lang="ts">
import { computed } from 'vue'
import { Button } from '@/core/components/ui/button'
import { getDwellerDisplayName, type DwellerShort } from '@/modules/dwellers/models/dweller'

/**
 * Party selection for any duel surface. Both the exhibition board and the
 * envoy's stake duel draw from this one primitive, so a cap or a label can only
 * change in one place; the caller owns the roster and the selected ids.
 */
const props = withDefaults(
  defineProps<{
    /** Living dwellers only: the caller decides what a party may be drawn from. */
    roster: DwellerShort[]
    selectedIds: string[]
    max?: number
    loading?: boolean
    disabled?: boolean
  }>(),
  { max: 3, loading: false, disabled: false }
)

const emit = defineEmits<{ 'update:selectedIds': [ids: string[]] }>()

const selectedCount = computed(() => props.selectedIds.length)

function dwellerName(dweller: DwellerShort): string {
  return getDwellerDisplayName(dweller) || 'Unnamed dweller'
}

function isSelected(id: string): boolean {
  return props.selectedIds.includes(id)
}

/** A click past the cap is a no-op rather than a silent swap of someone else. */
function toggle(id: string): void {
  if (props.disabled) return
  if (isSelected(id)) {
    emit(
      'update:selectedIds',
      props.selectedIds.filter((selected) => selected !== id)
    )
    return
  }
  if (selectedCount.value >= props.max) return
  emit('update:selectedIds', [...props.selectedIds, id])
}
</script>

<template>
  <div class="flex flex-col gap-2">
    <!-- A full vault roster can be fifty heads: scroll the list, never the sheet,
         so the terms and the confirm footer stay on screen. -->
    <div class="-mr-1 max-h-64 overflow-y-auto overflow-x-hidden pr-1">
      <!-- Container-driven columns: the sheet is a narrow modal, so viewport
           breakpoints would overflow the right edge. -->
      <div class="grid gap-2 grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))]">
        <Button
          v-for="dweller in roster"
          :key="dweller.id"
          :variant="isSelected(dweller.id) ? 'default' : 'outline'"
          class="h-auto justify-start px-3 py-2 text-left"
          :aria-pressed="isSelected(dweller.id)"
          :disabled="disabled || (!isSelected(dweller.id) && selectedCount >= max)"
          @click="toggle(dweller.id)"
        >
          <span class="flex min-w-0 flex-col">
            <span class="truncate">{{ dwellerName(dweller) }}</span>
            <span class="text-xs font-normal opacity-70">
              Level {{ dweller.level }} · Power {{ dweller.combat_power ?? 0 }}
            </span>
          </span>
        </Button>
      </div>
    </div>
    <p v-if="!loading && !roster.length" class="text-sm text-muted-foreground">
      No living dwellers are available.
    </p>
    <span class="text-xs text-muted-foreground">{{ selectedCount }} / {{ max }} selected</span>
  </div>
</template>
