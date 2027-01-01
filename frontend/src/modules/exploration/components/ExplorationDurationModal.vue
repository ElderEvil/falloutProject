<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { DialogDescription } from '@/core/components/ui/dialog'
import { Button } from '@/core/components/ui/button'
import { Slider } from '@/core/components/ui/slider'
import TerminalModal from '@/core/components/common/TerminalModal.vue'
import TerminalModalActions from '@/core/components/common/TerminalModalActions.vue'
import { formatDuration } from '@/core/utils/time'
import { roamHours } from '@/modules/exploration/composables/useExplorationProgress'
import { COMPASS_LABELS, compassLabel, formatHeading } from '@/modules/map/utils/bearing'

// Clockwise from north, around the dial's central needle.
const DIAL_POSITIONS = [
  'top-0 left-1/2 -translate-x-1/2',
  'top-5 right-5',
  'top-1/2 right-0 -translate-y-1/2',
  'bottom-5 right-5',
  'bottom-0 left-1/2 -translate-x-1/2',
  'bottom-5 left-5',
  'top-1/2 left-0 -translate-y-1/2',
  'top-5 left-5',
]

interface Props {
  show: boolean
  dwellerName: string
  maxStimpaks: number
  maxRadaways: number
  allowRadaway?: boolean
  /** Formatted compass heading (e.g. "E / 90°") for a heading-bearing run. */
  heading?: string | null
  canReroll?: boolean
  isSuggestingHeading?: boolean
  /** Raw compass degrees for the dial highlight; null when unknown. */
  headingDegrees?: number | null
  /** Optional values to seed the reset-on-open (chat prefill); undefined keeps defaults. */
  initialDuration?: number
  initialStimpaks?: number
  initialRadaways?: number
}

const props = withDefaults(defineProps<Props>(), {
  allowRadaway: true,
  heading: null,
  canReroll: false,
  isSuggestingHeading: false,
  headingDegrees: null,
})

const emit = defineEmits<{
  confirm: [payload: { duration: number; stimpaks: number; radaways: number }]
  cancel: []
  reroll: [duration: number]
  selectHeading: [degrees: number]
}>()

const selectedDuration = ref(4)
const selectedStimpaks = ref(0)
const selectedRadaways = ref(0)
const selectedHeading = ref<number | null>(null)

const DURATION_DEFAULT = 4
const DEFAULT_STIMPAKS = 5
const DEFAULT_RADAWAYS = 5
const DWELLER_MAX_SUPPLIES = 15

// The walk home is twice as fast, so a map trip ends before its full duration.
const homeIn = computed(() =>
  formatDuration(roamHours(selectedDuration.value) * 3600, { omitZeroHours: true })
)

const bearing = computed(() => selectedHeading.value ?? props.headingDegrees)
const activeDialLabel = computed(() =>
  bearing.value === null ? null : compassLabel(bearing.value)
)
const headingText = computed(() => {
  if (props.isSuggestingHeading && selectedHeading.value === null) return 'Scanning…'
  return bearing.value === null ? props.heading || 'Pick a heading' : formatHeading(bearing.value)
})

watch(
  () => props.show,
  (isVisible, wasVisible) => {
    if (isVisible && !wasVisible) {
      selectedDuration.value = props.initialDuration ?? DURATION_DEFAULT
      selectedStimpaks.value = Math.min(
        props.initialStimpaks ?? DEFAULT_STIMPAKS,
        props.maxStimpaks,
        DWELLER_MAX_SUPPLIES
      )
      selectedRadaways.value = props.allowRadaway
        ? Math.min(
            props.initialRadaways ?? DEFAULT_RADAWAYS,
            props.maxRadaways,
            DWELLER_MAX_SUPPLIES
          )
        : 0
      selectedHeading.value = null
    }
  },
  { immediate: true }
)

const handleConfirm = () => {
  emit('confirm', {
    duration: selectedDuration.value,
    stimpaks: selectedStimpaks.value,
    radaways: props.allowRadaway ? selectedRadaways.value : 0,
  })
}

// Commit once per drag so terrain suggestions don't race every intermediate hour.
const commitDuration = (duration: number) => {
  selectedDuration.value = duration
  if (props.canReroll && selectedHeading.value === null) emit('reroll', duration)
}

const selectManualHeading = (degrees: number) => {
  selectedHeading.value = degrees
  emit('selectHeading', degrees)
}

const handleChange = () => {
  selectedHeading.value = null
  emit('reroll', selectedDuration.value)
}

const sliderClass =
  'h-11 [&_[data-slot=slider-thumb]]:size-5 [&_[data-slot=slider-thumb]]:rounded-sm [&_[data-slot=slider-track]]:rounded-none'
</script>

<template>
  <TerminalModal
    :open="show"
    :title="`Wasteland · ${dwellerName}`"
    icon="mdi:compass-outline"
    size="3xl"
    max-height="90"
    @close="emit('cancel')"
  >
    <DialogDescription class="sr-only">
      Choose a duration and heading. Supplies come from vault storage and are used automatically.
    </DialogDescription>
    <div
      class="grid min-h-0 overflow-y-auto overscroll-contain p-5 text-theme-primary compact-modal:p-3 sm:grid-cols-[1fr_14rem] sm:gap-5"
    >
      <div class="min-w-0 self-center px-2">
        <div class="flex items-center justify-between font-bold">
          <span class="flex items-center gap-2"
            ><Icon icon="mdi:clock-outline" /> Duration
            <span class="text-xs font-normal text-theme-primary/75">{{
              canReroll ? `home in ${homeIn}` : '1–24h'
            }}</span></span
          >
          <output class="rounded-sm bg-theme-primary px-2 text-primary-foreground tabular-nums"
            >{{ selectedDuration }}h</output
          >
        </div>
        <div class="flex items-center gap-2">
          <Button
            variant="outline"
            class="size-11 text-xl"
            aria-label="One hour less"
            :disabled="selectedDuration <= 1"
            @click="commitDuration(selectedDuration - 1)"
            >−</Button
          >
          <div class="relative flex-1">
            <svg
              class="pointer-events-none absolute bottom-0 left-2.5 h-2 w-[calc(100%-1.25rem)] overflow-visible"
              viewBox="0 0 230 8"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <path
                v-for="hour in 24"
                :key="hour"
                :d="`M ${(hour - 1) * 10} 0 v ${hour % 6 === 0 || hour === 1 ? 8 : 4}`"
                stroke="currentColor"
                opacity=".6"
              />
            </svg>
            <Slider
              :model-value="[selectedDuration]"
              :min="1"
              :max="24"
              :class="sliderClass"
              aria-label="Exploration duration in hours"
              @update:model-value="selectedDuration = $event?.[0] ?? selectedDuration"
              @value-commit="commitDuration($event[0])"
            />
          </div>
          <Button
            variant="outline"
            class="size-11 text-xl"
            aria-label="One hour more"
            :disabled="selectedDuration >= 24"
            @click="commitDuration(selectedDuration + 1)"
            >+</Button
          >
        </div>
        <div class="mt-2 border-t border-theme-primary/25 pt-2 text-sm">
          <div class="flex items-center justify-between">
            <span class="flex items-center gap-2"><Icon icon="mdi:medical-bag" /> Stimpaks</span>
            <span class="font-bold tabular-nums">{{ selectedStimpaks }} / {{ maxStimpaks }}</span>
          </div>
          <Slider
            :model-value="[selectedStimpaks]"
            :min="0"
            :max="Math.max(1, Math.min(maxStimpaks, DWELLER_MAX_SUPPLIES))"
            :disabled="!maxStimpaks"
            :class="sliderClass"
            aria-label="Stimpaks to carry"
            @update:model-value="selectedStimpaks = $event?.[0] ?? 0"
          />
          <template v-if="allowRadaway">
            <div class="flex items-center justify-between">
              <span class="flex items-center gap-2"><Icon icon="mdi:radioactive" /> RadAway</span>
              <span class="font-bold tabular-nums">{{ selectedRadaways }} / {{ maxRadaways }}</span>
            </div>
            <Slider
              :model-value="[selectedRadaways]"
              :min="0"
              :max="Math.max(1, Math.min(maxRadaways, DWELLER_MAX_SUPPLIES))"
              :disabled="!maxRadaways"
              :class="sliderClass"
              aria-label="RadAway to carry"
              @update:model-value="selectedRadaways = $event?.[0] ?? 0"
            />
          </template>
          <p v-else class="text-xs text-theme-primary/80">
            RadAway isn't needed: this dweller is radiation immune.
          </p>
          <p class="text-xs text-theme-primary/75">
            Auto-use · Carry up to {{ DWELLER_MAX_SUPPLIES }}
            {{ allowRadaway ? 'of each' : 'Stimpaks' }}
          </p>
        </div>
      </div>

      <div
        class="flex flex-col items-center justify-center rounded-lg border border-theme-primary/30 bg-surface-sunken"
      >
        <div class="relative size-46" role="group" aria-label="Travel heading">
          <svg class="absolute inset-0 size-full" viewBox="-92 -92 184 184" aria-hidden="true">
            <g stroke="currentColor" fill="none">
              <circle r="48" opacity=".6" />
              <circle r="36" opacity=".25" />
              <path d="M-36 0H36 M0 -36V36 M-25 -25L25 25 M-25 25L25 -25" opacity=".3" />
              <path
                v-for="i in 48"
                :key="i"
                :transform="`rotate(${i * 7.5})`"
                :d="i % 6 === 0 ? 'M0 -48v10' : 'M0 -48v4'"
                :opacity="i % 6 === 0 ? 1 : 0.55"
              />
            </g>
            <g v-if="bearing !== null" :transform="`rotate(${bearing})`" fill="currentColor">
              <path d="M0 -38L8 0L0 -4L-8 0Z" />
              <path d="M0 34L7 0H-7Z" opacity=".35" />
            </g>
            <circle r="6" fill="currentColor" />
            <circle r="3" class="fill-surface-sunken" />
          </svg>
          <Button
            v-for="(label, index) in COMPASS_LABELS"
            :key="label"
            type="button"
            class="dial-direction absolute size-11 rounded-full font-bold"
            :class="DIAL_POSITIONS[index]"
            :variant="activeDialLabel === label ? 'default' : 'ghost'"
            :aria-pressed="activeDialLabel === label"
            @click="selectManualHeading(index * 45)"
            >{{ label }}</Button
          >
        </div>
        <div
          class="flex w-full items-center justify-evenly border-t border-theme-primary/25 text-sm"
        >
          <output class="font-bold" aria-live="polite">{{ headingText }}</output>
          <Button
            v-if="canReroll"
            variant="ghost"
            class="h-11"
            aria-label="Suggest another heading"
            @click="handleChange"
            ><Icon icon="mdi:refresh" />Auto</Button
          >
        </div>
      </div>
    </div>
    <template #footer>
      <TerminalModalActions
        cancel-label="Cancel"
        :confirm-disabled="isSuggestingHeading && selectedHeading === null"
        confirm-label="Send to Wasteland"
        @cancel="emit('cancel')"
        @confirm="handleConfirm"
      />
    </template>
  </TerminalModal>
</template>
