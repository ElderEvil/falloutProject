<script setup lang="ts">
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/core/components/ui/tooltip'
import { computed } from 'vue'

const props = withDefaults(
  defineProps<{
    buildModeActive: boolean
    /** Slim variant for the game control bar, where a 56px button would inflate the row. */
    compact?: boolean
  }>(),
  { compact: false }
)

const emit = defineEmits<{
  (e: 'toggleBuildMode'): void
}>()

const iconName = computed(() => (props.buildModeActive ? 'mdi:close' : 'mdi:hammer'))
</script>

<template>
  <TooltipProvider :delay-duration="200">
    <Tooltip>
      <TooltipTrigger as-child>
        <!-- @vue-ignore -->
        <Button
          :data-onboarding="buildModeActive ? undefined : 'build'"
          :variant="buildModeActive ? 'destructive' : 'secondary'"
          :size="compact ? 'sm' : 'lg'"
          class="font-bold uppercase tracking-wide"
          :class="
            compact
              ? buildModeActive
                ? 'gap-1.5 border border-danger bg-surface-warm'
                : 'gap-1.5 border border-theme-primary bg-surface-warm text-theme-primary'
              : buildModeActive
                ? 'h-14 gap-3 border-2 px-6 text-base border-danger bg-surface-warm'
                : 'h-14 gap-3 border-2 px-6 text-base border-theme-primary bg-surface-warm text-theme-primary shadow-glow-md hover:shadow-glow-lg'
          "
          @click="emit('toggleBuildMode')"
        >
          <Icon
            :icon="iconName"
            :class="[
              compact ? 'size-4' : 'size-6',
              { 'max-sm:hidden': compact && buildModeActive },
            ]"
          />
          <span class="inline-flex items-center" :class="compact ? 'gap-1.5' : 'gap-2'">
            <span v-if="buildModeActive"
              >Cancel<span :class="{ 'max-sm:sr-only': compact }"> Building</span></span
            >
            <template v-else>Build</template>
            <span
              v-if="!compact"
              class="text-xs px-1.5 py-0.5 bg-black/30 border border-current rounded-sm font-bold font-mono opacity-80"
            >
              {{ buildModeActive ? 'ESC' : 'B' }}
            </span>
          </span>
        </Button>
      </TooltipTrigger>
      <TooltipContent>{{ buildModeActive ? 'Cancel Building (Esc)' : 'Build (B)' }}</TooltipContent>
    </Tooltip>
  </TooltipProvider>
</template>
