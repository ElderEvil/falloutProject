<script setup lang="ts">
import { computed } from 'vue'
import { Progress } from '@/core/components/ui/progress'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/core/components/ui/tooltip'
import { standingUpkeepPct } from '../models/standing'

const props = withDefaults(defineProps<{ standing: number; compact?: boolean }>(), {
  compact: false,
})

type LadderLabel = 'IDOLIZED' | 'LIKED' | 'ACCEPTED' | 'NEUTRAL' | 'SHUNNED' | 'HATED' | 'VILIFIED'

/** Fallout: New Vegas' ladder, with this repo's bounds. */
function ladderLabel(value: number): LadderLabel {
  if (value >= 80) return 'IDOLIZED'
  if (value >= 60) return 'LIKED'
  if (value >= 25) return 'ACCEPTED'
  if (value > -25) return 'NEUTRAL'
  if (value > -60) return 'SHUNNED'
  if (value >= -80) return 'HATED'
  return 'VILIFIED'
}

const TONE: Record<LadderLabel, 'default' | 'warning' | 'danger' | 'success'> = {
  IDOLIZED: 'success',
  LIKED: 'success',
  ACCEPTED: 'default',
  NEUTRAL: 'default',
  SHUNNED: 'warning',
  HATED: 'danger',
  VILIFIED: 'danger',
}

const label = computed(() => ladderLabel(props.standing))
/** Standing does one thing in the game: it moves the daily price of a treaty. Say exactly that. */
const meaning = computed(() => {
  const pct = standingUpkeepPct(props.standing)
  if (pct === 0) return 'Treaties with this vault cost their list upkeep.'
  return `Treaties with this vault cost ${Math.abs(pct)}% ${pct < 0 ? 'less' : 'more'} upkeep per day.`
})
const percent = computed(() => Math.max(0, Math.min(100, ((props.standing + 100) / 200) * 100)))
// A ±100 scale puts a hail's +5 at 2.5% of the bar — invisible. The number is the honest read.
const signed = computed(() => (props.standing > 0 ? `+${props.standing}` : `${props.standing}`))
</script>

<template>
  <div class="flex flex-col gap-1.5">
    <div class="flex items-center justify-between gap-2">
      <span class="text-xs font-bold tracking-[0.12em] text-theme-primary/60">STANDING</span>
      <span class="flex items-center gap-2">
        <span class="text-xs font-bold tabular-nums text-theme-primary">{{ signed }}</span>
        <TooltipProvider :delay-duration="200">
          <Tooltip>
            <TooltipTrigger as-child>
              <span
                class="cursor-help text-xs font-bold tracking-[0.12em] text-theme-primary/80"
                tabindex="0"
              >
                {{ label }}
              </span>
            </TooltipTrigger>
            <TooltipContent>{{ meaning }}</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </span>
    </div>
    <div class="relative">
      <Progress
        :model-value="percent"
        :size="compact ? 'xs' : 'sm'"
        :tone="TONE[label]"
        label="Standing"
        :value-text="`${standing}, ${label}`"
        segmented
        class="[&_[data-slot=progress-indicator]]:duration-500"
      />
      <!-- Zero, so the bar reads as a balance either side of neutral rather than a gauge. -->
      <span
        aria-hidden="true"
        class="pointer-events-none absolute -top-1 left-1/2 h-1 w-px -translate-x-1/2 bg-theme-primary/50"
      />
    </div>
  </div>
</template>
