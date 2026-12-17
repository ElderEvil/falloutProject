<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import DwellerPortrait from '@/modules/dwellers/components/DwellerPortrait.vue'
import DwellerStatusBadge from '@/modules/dwellers/components/stats/DwellerStatusBadge.vue'
import { Button } from '@/core/components/ui/button'
import { Progress } from '@/core/components/ui/progress'
import type { ExplorerTrack } from '../models/map'

interface Props {
  track: ExplorerTrack
  x: number
  y: number
  /** The explorer is still heading out alone and can be steered from the map. */
  steerable?: boolean
}

const props = defineProps<Props>()

const emit = defineEmits<{
  close: []
  'view-details': []
  steer: []
}>()

// Fixed-size card; the anchor is the marker's screen point, offset so the card
// clears the glyph and clamped to keep it on-screen.
const POPOVER_WIDTH = 256
const ESTIMATED_HEIGHT = 250
const EDGE_MARGIN = 8
const ANCHOR_OFFSET = 14

const name = computed(() => props.track.dwellerName || 'Unknown Dweller')
const isReturning = computed(() => props.track.status === 'returning')
const taskLabel = computed(() => (isReturning.value ? 'Heading home' : 'Exploring the wasteland'))
// STATUS_CONFIG_MAP has no `returning` entry: keep the badge on the valid
// `exploring` status and carry "Heading home" on the task line instead.
const badgeStatus = computed<'exploring'>(() => 'exploring')
const health = computed(() => props.track.health ?? null)
const radiation = computed(() => props.track.radiation ?? null)
const maxHealth = computed(() => props.track.maxHealth ?? null)
const healthText = computed(() => formatVital(health.value))
const radiationText = computed(() => formatVital(radiation.value))
const healthPercent = computed(() => vitalPercent(health.value))
const radiationPercent = computed(() => vitalPercent(radiation.value))

function formatVital(value: number | null): string | null {
  if (value === null) return null
  return maxHealth.value ? `${value} / ${maxHealth.value}` : `${value}`
}

function vitalPercent(value: number | null): number {
  if (value === null) return 0
  const ratio = maxHealth.value && maxHealth.value > 0 ? (value / maxHealth.value) * 100 : value
  return Math.max(0, Math.min(100, Math.round(ratio)))
}

const position = computed(() => ({
  left: `${Math.max(
    EDGE_MARGIN,
    Math.min(props.x + ANCHOR_OFFSET, window.innerWidth - POPOVER_WIDTH - EDGE_MARGIN)
  )}px`,
  top: `${Math.max(
    EDGE_MARGIN,
    Math.min(props.y + ANCHOR_OFFSET, window.innerHeight - ESTIMATED_HEIGHT - EDGE_MARGIN)
  )}px`,
}))

const cardRef = ref<HTMLElement | null>(null)

function onPointerDown(event: PointerEvent) {
  const card = cardRef.value
  if (card && event.target instanceof Node && card.contains(event.target)) return
  emit('close')
}

onMounted(() => {
  cardRef.value?.focus()
  document.addEventListener('pointerdown', onPointerDown)
})

onUnmounted(() => {
  document.removeEventListener('pointerdown', onPointerDown)
})
</script>

<template>
  <Teleport to="body">
    <div
      ref="cardRef"
      role="dialog"
      aria-label="Explorer details"
      tabindex="-1"
      class="fixed z-50 max-h-[calc(100vh-1rem)] w-64 overflow-y-auto border border-theme-primary bg-surface p-3 font-mono text-theme-primary shadow-glow-md focus:outline-none focus:ring-2 focus:ring-theme-primary"
      :style="position"
      @keydown.esc="emit('close')"
    >
      <div class="flex items-start gap-3">
        <DwellerPortrait
          :thumbnail-url="track.dwellerThumbnailUrl ?? null"
          prefer-thumbnail
          :alt="`${name} portrait`"
          fallback-icon="mdi:account"
          image-class="h-12 w-12 shrink-0 rounded-full border border-theme-primary object-cover object-top"
          fallback-class="block h-12 w-12 shrink-0"
        />
        <div class="min-w-0">
          <p class="truncate text-sm font-bold">{{ name }}</p>
          <DwellerStatusBadge :status="badgeStatus" :show-label="true" size="small" class="mt-1" />
        </div>
      </div>

      <div class="mt-3 space-y-3">
        <div>
          <div
            class="flex items-baseline justify-between text-[10px] tracking-wider uppercase text-theme-primary/60"
          >
            <span>HP</span>
            <span v-if="healthText">{{ healthText }}</span>
            <span v-else class="text-theme-primary/40">—</span>
          </div>
          <!-- @vue-ignore -->
          <Progress
            v-if="health !== null"
            :model-value="healthPercent"
            size="xs"
            tone="success"
            label="Hit points"
            :value-text="healthText ?? undefined"
            class="mt-1"
          />
        </div>
        <div>
          <div
            class="flex items-baseline justify-between text-[10px] tracking-wider uppercase text-theme-primary/60"
          >
            <span>Radiation</span>
            <span v-if="radiationText">{{ radiationText }}</span>
            <span v-else class="text-theme-primary/40">—</span>
          </div>
          <!-- @vue-ignore -->
          <Progress
            v-if="radiation !== null"
            :model-value="radiationPercent"
            size="xs"
            tone="warning"
            label="Radiation"
            :value-text="radiationText ?? undefined"
            class="mt-1"
          />
        </div>
      </div>

      <p class="mt-3 text-xs text-theme-primary/70">
        Current task:
        <span class="text-theme-primary">{{ taskLabel }}</span>
      </p>

      <div class="mt-3 flex gap-2">
        <Button v-if="steerable" size="sm" variant="outline" class="flex-1" @click="emit('steer')">
          Steer
        </Button>
        <Button size="sm" class="flex-1" @click="emit('view-details')">View details</Button>
      </div>
    </div>
  </Teleport>
</template>
