<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Badge } from '@/core/components/ui/badge'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/core/components/ui/tooltip'
import type { Exploration } from '@/modules/exploration/stores/exploration'
import { getStatusConfig } from '@/modules/dwellers/models/dweller'
import type { DetailedDweller, Dweller, DwellerShort } from '@/modules/dwellers/models/dweller'
import {
  useExplorationProgress,
  explorerVitals,
} from '@/modules/exploration/composables/useExplorationProgress'

interface Props {
  exploration: Exploration
  dweller?: DetailedDweller | Dweller | DwellerShort | null
  /** Icon-only chips (list surfaces); false keeps the labeled form (detail page). */
  compact?: boolean
}

const props = defineProps<Props>()
const vitals = computed(() => explorerVitals(props.exploration, props.dweller))

const { progress, isReady, isReturning, timeRemaining } = useExplorationProgress(
  () => props.exploration
)
const isExploring = computed(() => props.exploration.status === 'active' && !isReady.value)

// Reuse the dweller status visuals for the persistent EXPLORING chip.
const exploringConfig = getStatusConfig('exploring')
// Every non-alert state shares one colour treatment so the chip reads consistently.
const statusBadgeClass = [
  exploringConfig.color,
  exploringConfig.bgColor,
  exploringConfig.borderColor,
]
// Compact chips drop the text label and tighten padding, like the small icon-only dweller badges.
const compactClass = computed(() => (props.compact ? 'gap-0 px-1.5 py-0.5' : ''))

interface StatusChip {
  key: string
  icon: string
  label: string
  tooltip: string
  classes: string[] | string
  ariaLabel?: string
}

// One data-driven source for the status chips, in display order.
const chips = computed<StatusChip[]>(() => {
  const list: StatusChip[] = []
  const toll = props.exploration.pending_toll
  if (toll) {
    list.push({
      key: 'tollbooth',
      icon: 'mdi:boom-gate',
      label: 'TOLLBOOTH',
      tooltip: `Stopped at a raider tollbooth: ${toll.toll} caps to pass. Open the explorer to answer.`,
      classes: 'border-warning/50 bg-warning/10 text-warning',
      ariaLabel: 'Stopped at a tollbooth',
    })
  } else if (props.exploration.paused_at) {
    list.push({
      key: 'paused',
      icon: 'mdi:radio-tower',
      label: 'PAUSED',
      tooltip: 'Travel paused at an expedition site',
      classes: 'border-warning/50 bg-warning/10 text-warning',
    })
  } else if (isExploring.value) {
    list.push({
      key: 'exploring',
      icon: exploringConfig.icon,
      label: 'EXPLORING',
      tooltip: `Exploring — ${Math.round(progress.value)}%`,
      classes: statusBadgeClass,
    })
  } else if (isReturning.value) {
    list.push({
      key: 'returning',
      icon: 'mdi:home-import-outline',
      label: 'RETURNING',
      tooltip: timeRemaining.value,
      classes: statusBadgeClass,
    })
  } else if (isReady.value) {
    list.push({
      key: 'ready',
      icon: 'mdi:checkbox-marked-circle-outline',
      label: 'READY',
      tooltip: 'Expedition finished — complete it to start the return trip',
      classes: statusBadgeClass,
    })
  }
  if (vitals.value?.atRisk) {
    const { health, maxHealth, radiation } = vitals.value
    list.push({
      key: 'at-risk',
      icon: 'mdi:heart-pulse',
      label: 'AT RISK',
      tooltip: `Health ${health}/${maxHealth}, radiation ${radiation}`,
      classes: 'border-warning/50 bg-warning/10 text-warning',
      ariaLabel: 'Dweller at risk',
    })
  }
  return list
})
</script>

<template>
  <div v-if="chips.length" class="flex flex-wrap items-center gap-1.5">
    <TooltipProvider v-for="chip in chips" :key="chip.key" :delay-duration="200">
      <Tooltip>
        <TooltipTrigger as-child>
          <!-- Icon-only chips need a naming role: aria-label on a plain span is ignored. -->
          <span role="img" :aria-label="chip.ariaLabel ?? chip.label">
            <Badge variant="outline" :class="[chip.classes, compactClass]">
              <Icon :icon="chip.icon" class="h-3 w-3" />
              <span v-if="!compact">{{ chip.label }}</span>
            </Badge>
          </span>
        </TooltipTrigger>
        <TooltipContent>{{ chip.tooltip }}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  </div>
</template>
