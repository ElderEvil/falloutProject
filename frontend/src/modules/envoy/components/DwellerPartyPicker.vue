<script setup lang="ts">
import { computed, ref } from 'vue'
import { Button } from '@/core/components/ui/button'
import { Input } from '@/core/components/ui/input'
import { sumCombatPower } from '@/modules/map/utils/clearanceOutlook'
import {
  getDwellerDisplayName,
  getEffectiveMaxHealth,
  type DwellerShort,
} from '@/modules/dwellers/models/dweller'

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

const search = ref('')
const selectedCount = computed(() => props.selectedIds.length)
const selected = computed(() => props.roster.filter((dweller) => isSelected(dweller.id)))
const totalPower = computed(() => {
  const powers = selected.value.map((dweller) => dweller.combat_power)
  return powers.every((power) => power != null) ? sumCombatPower(powers).toLocaleString() : '—'
})

const matches = computed(() => {
  const query = search.value.trim().toLowerCase()
  return query
    ? props.roster.filter((dweller) => dwellerName(dweller).toLowerCase().includes(query))
    : props.roster
})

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
    <div class="flex flex-wrap items-center justify-between gap-2">
      <span aria-live="polite" class="text-sm font-bold tabular-nums">
        {{ selectedCount }} / {{ max }} selected · Power {{ totalPower }}
      </span>
      <Button
        size="sm"
        variant="outline"
        :disabled="disabled || loading || !selectedCount"
        @click="emit('update:selectedIds', [])"
      >
        Clear party
      </Button>
    </div>
    <p v-if="selectedCount > max" role="alert" class="text-sm text-warning">
      Party limit changed. Remove {{ selectedCount - max }} to send this raid.
    </p>
    <label v-if="roster.length > max || search">
      <span class="sr-only">Search raid roster</span>
      <Input
        v-model="search"
        type="search"
        placeholder="Search by name"
        :disabled="disabled || loading"
      />
    </label>
    <div v-if="!loading && search.trim() && selectedCount" class="flex flex-wrap gap-1">
      <Button
        v-for="dweller in selected"
        :key="dweller.id"
        size="sm"
        variant="secondary"
        class="max-w-full"
        :aria-label="`Remove ${dwellerName(dweller)} from party`"
        :disabled="disabled || loading"
        @click="toggle(dweller.id)"
      >
        <span class="truncate">{{ dwellerName(dweller) }}</span> ×
      </Button>
    </div>
    <div v-if="!loading && matches.length" class="-mr-1 max-h-64 overflow-y-auto pr-1">
      <!-- Container-driven columns: the sheet is a narrow modal, so viewport
           breakpoints would overflow the right edge. -->
      <div class="grid gap-2 grid-cols-[repeat(auto-fill,minmax(min(100%,9rem),1fr))]">
        <Button
          v-for="dweller in matches"
          :key="dweller.id"
          :variant="isSelected(dweller.id) ? 'default' : 'outline'"
          class="h-auto justify-start px-3 py-2 text-left"
          :aria-pressed="isSelected(dweller.id)"
          :disabled="disabled || (!isSelected(dweller.id) && selectedCount >= max)"
          @click="toggle(dweller.id)"
        >
          <span class="flex min-w-0 flex-col">
            <span class="truncate">{{ dwellerName(dweller) }}</span>
            <span class="text-xs whitespace-normal font-normal opacity-80">
              Level {{ dweller.level }} · Power {{ dweller.combat_power?.toLocaleString() ?? '—' }}
            </span>
            <span v-if="dweller.max_health" class="text-xs tabular-nums">
              HP {{ dweller.health }} /
              {{
                dweller.effective_max_health ??
                getEffectiveMaxHealth(dweller.radiation, dweller.max_health)
              }}
            </span>
          </span>
        </Button>
      </div>
    </div>
    <p v-else class="text-sm text-muted-foreground" role="status">
      {{
        loading
          ? 'Loading roster…'
          : roster.length
            ? 'No dwellers match your search.'
            : 'No living dwellers are available.'
      }}
    </p>
  </div>
</template>
