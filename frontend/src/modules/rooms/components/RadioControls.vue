<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'
import type { RecruitOddsCopy } from '@/modules/rooms/models/radioRecruitOdds'
import { Alert } from '@/core/components/ui/alert'
import { Button } from '@/core/components/ui/button'

interface Props {
  localRadioMode: string
  isRecruiting: boolean
  manualRecruitCost: number | null
  assignedDwellers: DwellerShort[]
  raidRiskPerHour: number
  /** What this studio can attract, from the server's tier odds; null without a radio. */
  recruitOdds: RecruitOddsCopy | null
}

const props = defineProps<Props>()

/**
 * Recruitment broadcasts draw raiders. Keep the warning to a single compact
 * line, and never round a sub-hour risk down to "every 1 h".
 */
const beaconWarning = computed(() => {
  if (props.localRadioMode !== 'recruitment' || props.raidRiskPerHour <= 0) return ''
  if (props.raidRiskPerHour >= 1) {
    return 'This broadcast is a beacon — expect raiders within the hour.'
  }
  const hours = Math.max(1, Math.round(1 / props.raidRiskPerHour))
  return `This broadcast is a beacon — expect raiders roughly every ${hours} h.`
})

const emit = defineEmits<{
  switchMode: [mode: 'recruitment' | 'happiness']
  recruit: []
}>()
</script>

<template>
  <div class="radio-controls">
    <div class="radio-header">
      <h3 class="radio-title">Broadcast Controls</h3>
      <div class="radio-status">
        <span
          class="status-dot"
          :class="{
            recruiting: localRadioMode === 'recruitment',
          }"
        ></span>
        {{ localRadioMode === 'recruitment' ? 'Recruiting' : 'Broadcasting' }}
      </div>
    </div>

    <!-- Mode Switch -->
    <div class="radio-mode-switch">
      <button
        @click="emit('switchMode', 'recruitment')"
        class="mode-btn"
        :class="{
          active: localRadioMode === 'recruitment',
        }"
      >
        <Icon icon="mdi:radio-tower" class="h-4 w-4" />
        Recruitment
      </button>
      <button
        @click="emit('switchMode', 'happiness')"
        class="mode-btn"
        :class="{
          active: localRadioMode === 'happiness',
        }"
      >
        <Icon icon="mdi:emoticon-happy" class="h-4 w-4" />
        Happiness
      </button>
    </div>

    <!-- Raid Beacon Warning -->
    <Alert
      v-if="beaconWarning"
      variant="default"
      class="beacon-warning mb-1 border-warning bg-warning/10 px-3 py-1.5 text-xs text-warning sm:whitespace-nowrap"
    >
      <Icon icon="mdi:radio-tower" class="h-4 w-4 shrink-0" />
      {{ beaconWarning }}
    </Alert>

    <!-- Staffing Warning -->
    <Alert
      v-if="assignedDwellers.length === 0"
      variant="default"
      class="mb-3 border-warning bg-warning/10 text-warning"
    >
      <Icon icon="mdi:alert" class="h-4 w-4" />
      Assign at least one dweller to operate the radio room before recruiting or broadcasting.
    </Alert>

    <!-- What the broadcast can attract, so the tier upgrade is a decision and not a guess. -->
    <div v-if="recruitOdds && localRadioMode === 'recruitment'" class="recruit-odds">
      <p class="recruit-odds-headline">
        <Icon icon="mdi:account-star-outline" class="h-3.5 w-3.5 shrink-0" />
        {{ recruitOdds.headline }}
      </p>
      <p class="recruit-odds-note">{{ recruitOdds.note }}</p>
    </div>

    <!-- Recruit Dweller Button -->
    <Button
      @click="emit('recruit')"
      :disabled="
        isRecruiting ||
        manualRecruitCost === null ||
        assignedDwellers.length === 0 ||
        localRadioMode !== 'recruitment'
      "
      variant="secondary"
      size="sm"
      class="recruit-btn"
    >
      <Icon icon="mdi:account-plus" class="h-4 w-4" />
      <span>
        Recruit Dweller<template v-if="manualRecruitCost !== null">
          ({{ manualRecruitCost }} caps)</template
        >
      </span>
    </Button>
  </div>
</template>

<style scoped>
.radio-controls {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  width: 100%;
}

.recruit-odds {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  margin: 0;
  font-size: 0.75rem;
  color: var(--color-gray-500);
}

.recruit-odds-headline {
  display: flex;
  align-items: center;
  gap: 0.35rem;
  margin: 0;
}

.recruit-odds-note {
  margin: 0;
  font-size: 0.6875rem;
  opacity: 0.8;
}

.radio-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.radio-title {
  font-size: 0.9375rem;
  font-weight: 600;
  color: var(--color-theme-primary);
  margin: 0;
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.radio-status {
  font-size: 0.75rem;
  color: var(--color-gray-500);
  display: flex;
  align-items: center;
  gap: 0.35rem;
  text-transform: uppercase;
}

.status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background-color: var(--color-theme-primary);
  animation: pulse 2s infinite;
}

.status-dot.recruiting {
  background-color: var(--color-danger);
}

@keyframes pulse {
  0% {
    opacity: 0.5;
  }
  50% {
    opacity: 1;
  }
  100% {
    opacity: 0.5;
  }
}

@media (prefers-reduced-motion: reduce) {
  .status-dot {
    animation: none;
  }
}

.radio-mode-switch {
  display: flex;
  background: var(--color-surface);
  border-radius: 6px;
  padding: 3px;
  gap: 3px;
  border: 1px solid var(--color-surface-hover);
}

.mode-btn {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.5rem;
  padding: 0.4rem;
  border: 1px solid transparent;
  background: transparent;
  color: var(--color-gray-500);
  cursor: pointer;
  border-radius: 4px;
  font-size: 0.875rem;
  font-weight: 500;
  transition: all 0.2s;
}

.mode-btn:hover {
  background: var(--color-surface-hover);
  color: var(--color-gray-300);
}

.mode-btn.active {
  border-color: var(--color-theme-primary);
  color: var(--color-theme-primary);
  font-weight: bold;
}

.recruit-btn {
  width: 100%;
}
</style>
