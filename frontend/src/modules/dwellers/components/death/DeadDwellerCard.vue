<script setup lang="ts">
/**
 * DeadDwellerCard - Display component for deceased dwellers
 * @component
 */
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Badge } from '@/core/components/ui/badge'
import { Button } from '@/core/components/ui/button'
import { Card } from '@/core/components/ui/card'
import { formatDaysRemaining } from '@/core/utils/time'
import type { DwellerDead } from '@/modules/dwellers/models/dweller'
import { getDeathCauseIcon, getDwellerDisplayName } from '@/modules/dwellers/models/dweller'
import { capitalize } from '@/core/utils/format'

interface Props {
  dweller: DwellerDead
  loading?: boolean
}

interface Emits {
  (e: 'revive', id: string): void
  (e: 'view-details', id: string): void
}

const { loading = false, dweller } = defineProps<Props>()

const emit = defineEmits<Emits>()

// Formatting for death cause text
const deathCauseText = computed(() => {
  if (!dweller.death_cause) return 'Unknown'
  return capitalize(dweller.death_cause)
})

// Warning state for imminent permanent death (less than 3 days)
const isUrgent = computed(() => {
  return (dweller.days_until_permanent ?? 0) < 3 && !dweller.is_permanently_dead
})

// Normalize thumbnail URL to handle backend-provided relative paths
const normalizedThumbnail = computed(() => {
  const url = dweller.thumbnail_url
  if (!url) return null
  // If already absolute URL or data URI, return as-is
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:')) {
    return url
  }
  // Prefix with origin for relative paths
  return `${window.location.origin}${url.startsWith('/') ? '' : '/'}${url}`
})

const daysLeftText = computed(() => {
  if (dweller.is_permanently_dead) return 'PERMANENTLY DEAD'
  return formatDaysRemaining(dweller.days_until_permanent ?? 0)
})

const handleRevive = () => {
  emit('revive', dweller.id)
}

const handleViewDetails = () => {
  emit('view-details', dweller.id)
}
</script>

<template>
  <Card
    class="dead-dweller-card h-full flex flex-col gap-0 rounded-lg border-2 border-theme-primary/20 p-4 shadow-glow-md ring-0 crt-screen"
    :class="{ 'border-danger/50': isUrgent && !dweller.is_permanently_dead }"
  >
    <div class="flex gap-4">
      <!-- Thumbnail Section -->
      <div
        class="relative w-24 h-24 shrink-0 bg-black border border-theme-primary/30 rounded overflow-hidden group cursor-pointer"
        role="button"
        tabindex="0"
        @click="handleViewDetails"
        @keydown.enter.prevent="handleViewDetails"
        @keydown.space.prevent="handleViewDetails"
      >
        <div
          v-if="normalizedThumbnail"
          class="absolute inset-0 grayscale contrast-125 sepia-0 brightness-50"
        >
          <img
            :src="normalizedThumbnail"
            :alt="dweller.first_name"
            class="w-full h-full object-cover opacity-60"
          />
        </div>
        <div v-else class="absolute inset-0 flex items-center justify-center bg-surface-sunken">
          <Icon icon="mdi:account" class="w-12 h-12 text-muted-foreground" />
        </div>

        <div class="absolute inset-0 bg-black/25"></div>
        <!-- Red tint overlay -->
        <div class="absolute inset-0 bg-danger/30 mix-blend-overlay"></div>

        <!-- Level Badge -->
        <div
          class="absolute bottom-0 right-0 bg-black/80 text-theme-primary text-xs px-1.5 py-0.5 border-t border-l border-theme-primary/30 rounded-tl"
        >
          LVL {{ dweller.level }}
        </div>
      </div>

      <!-- Content Section -->
      <div class="flex-1 min-w-0 flex flex-col gap-2">
        <div class="flex justify-between items-start">
          <div>
            <h3
              class="font-bold text-lg leading-tight truncate text-theme-primary group-hover:text-theme-glow transition-colors cursor-pointer"
              role="button"
              tabindex="0"
              @click="handleViewDetails"
              @keydown.enter.prevent="handleViewDetails"
              @keydown.space.prevent="handleViewDetails"
            >
              {{ getDwellerDisplayName(dweller) }}
            </h3>

            <div class="flex items-center gap-2 mt-1">
              <Badge variant="destructive" class="flex items-center gap-1">
                <Icon :icon="getDeathCauseIcon(dweller.death_cause)" class="w-3.5 h-3.5" />
                <span>{{ deathCauseText }}</span>
              </Badge>

              <span
                v-if="dweller.is_permanently_dead"
                class="text-xs text-muted-foreground font-mono"
                >[DECEASED]</span
              >
            </div>
          </div>
        </div>

        <!-- Epitaph / Status -->
        <div class="text-sm text-theme-primary/70 italic line-clamp-2 min-h-[2.5rem]">
          "{{ dweller.epitaph || 'Rest in peace.' }}"
        </div>
      </div>
    </div>

    <!-- Warning / Timer -->
    <div
      class="mt-3 mb-3 text-xs font-mono flex items-center justify-between px-2 py-1 rounded bg-black/40 border"
      :class="
        isUrgent
          ? 'border-danger/50 text-danger animate-pulse'
          : 'border-theme-primary/20 text-theme-primary/60'
      "
    >
      <div class="flex items-center gap-1.5">
        <Icon icon="mdi:clock-outline" class="w-3.5 h-3.5" />
        <span>{{ daysLeftText }}</span>
      </div>
      <Icon v-if="isUrgent" icon="mdi:alert" class="w-3.5 h-3.5" />
    </div>

    <!-- Actions -->
    <div class="mt-auto flex gap-2">
      <Button
        v-if="!dweller.is_permanently_dead"
        variant="default"
        size="sm"
        class="flex-1"
        :disabled="loading"
        @click="handleRevive"
      >
        <Icon v-if="loading" icon="mdi:loading" class="mr-2 h-4 w-4 animate-spin" />
        <Icon v-else icon="mdi:medical-bag" class="mr-2 h-4 w-4" />
        REVIVE
      </Button>
      <Button
        v-else
        variant="secondary"
        size="sm"
        class="flex-1 opacity-50 cursor-not-allowed"
        disabled
      >
        BURIED
      </Button>
    </div>
  </Card>
</template>

<style scoped>
/* Scoped styles if needed, but Tailwind is preferred */
</style>
