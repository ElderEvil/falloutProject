<script setup lang="ts">
import { Button } from '@/core/components/ui/button'
import { formatDuration, parseUtcMs } from '@/core/utils/time'
import { computed } from 'vue'
import { getRosterPortraitProps, type DwellerShort } from '@/modules/dwellers/models/dweller'
import DwellerPortrait from '@/modules/dwellers/components/DwellerPortrait.vue'
import DwellerAgeBadge from '@/modules/dwellers/components/DwellerAgeBadge.vue'
import DwellerGenderBadge from '@/modules/dwellers/components/DwellerGenderBadge.vue'
import DwellerRarityBadge from '@/modules/dwellers/components/DwellerRarityBadge.vue'

interface Props {
  dweller: DwellerShort
  parentNames?: string[]
  now?: number
  growthHours?: number | null
}

const props = defineProps<Props>()

const emit = defineEmits<{ (e: 'select', dwellerId: string): void }>()

/** Full display name of the child dweller. */
const fullName = computed(() =>
  `${props.dweller.first_name} ${props.dweller.last_name ?? ''}`.trim()
)

const maturity = computed(() => {
  if (!props.dweller.birth_date || !props.growthHours || props.now == null) return null
  const remaining = parseUtcMs(props.dweller.birth_date) + props.growthHours * 3600000 - props.now
  if (!Number.isFinite(remaining)) return null
  return remaining > 0
    ? `Adult in ~${formatDuration(Math.ceil(remaining / 60000) * 60, { rounding: 'round' })}`
    : 'Adulthood pending'
})

/** SPECIAL stat values rendered as a compact row. */
const specialStats = computed(() => [
  { letter: 'S', value: props.dweller.strength },
  { letter: 'P', value: props.dweller.perception },
  { letter: 'E', value: props.dweller.endurance },
  { letter: 'C', value: props.dweller.charisma },
  { letter: 'I', value: props.dweller.intelligence },
  { letter: 'A', value: props.dweller.agility },
  { letter: 'L', value: props.dweller.luck },
])
</script>

<template>
  <article
    class="flex min-w-0 flex-col gap-2 rounded border border-theme-primary/25 bg-surface-sunken p-3"
  >
    <Button
      variant="ghost"
      :aria-label="`View ${fullName}`"
      class="h-auto w-full justify-start gap-3 p-0 text-left"
      @click="emit('select', dweller.id)"
    >
      <DwellerPortrait
        v-bind="getRosterPortraitProps(dweller)"
        :alt="fullName"
        image-class="h-10 w-10 rounded object-cover"
        fallback-class="h-10 w-10 text-theme-primary/60"
      />
      <div class="min-w-0 flex-1">
        <p class="truncate text-sm font-bold text-theme-primary">{{ fullName }}</p>
        <div class="mt-1 flex flex-wrap items-center gap-1">
          <DwellerAgeBadge :age-group="dweller.age_group" size="sm" />
          <DwellerGenderBadge :gender="dweller.gender" size="sm" />
          <DwellerRarityBadge :rarity="dweller.rarity" size="sm" />
        </div>
      </div>
    </Button>
    <p v-if="parentNames?.length" class="text-xs text-theme-primary/80">
      Family · {{ parentNames.join(' & ') }}
    </p>
    <p v-if="maturity" class="text-sm font-bold text-theme-primary">{{ maturity }}</p>
    <p class="text-xs text-theme-primary/70">
      HP {{ dweller.health }}/{{ dweller.max_health }} · Happy {{ dweller.happiness }}%
    </p>

    <details class="mt-auto border-t border-theme-primary/20 pt-2">
      <summary class="cursor-pointer text-xs text-theme-primary/80">
        SPECIAL · C {{ dweller.charisma }}
      </summary>
      <div class="flex justify-between gap-1 pt-2">
        <div
          v-for="stat in specialStats"
          :key="stat.letter"
          class="stat-mini flex flex-col items-center gap-0.5"
        >
          <span class="stat-letter text-[0.625rem] font-bold text-theme-primary/60">
            {{ stat.letter }}
          </span>
          <span class="stat-value text-xs font-bold text-theme-primary">{{ stat.value }}</span>
        </div>
      </div>
    </details>
  </article>
</template>
