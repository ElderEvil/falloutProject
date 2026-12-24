<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { Icon } from '@iconify/vue/offline'
import type { Exploration } from '@/modules/exploration/stores/exploration'
import {
  getDwellerDisplayName,
  getRosterPortraitProps,
  type Dweller,
  type DwellerShort,
} from '@/modules/dwellers/models/dweller'
import {
  explorerVitals,
  useExpeditionClock,
  tollMinutesLeft,
  useExplorationProgress,
} from '@/modules/exploration/composables/useExplorationProgress'
import DwellerFigure from '@/modules/dwellers/components/DwellerFigure.vue'
import TerminalMetric from '@/core/components/common/TerminalMetric.vue'
import { Button } from '@/core/components/ui/button'
import { Card } from '@/core/components/ui/card'
import { Progress } from '@/core/components/ui/progress'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/core/components/ui/tooltip'
import { getItemIcon } from '@/core/models/items'
import ExplorationStatusBadges from './ExplorationStatusBadges.vue'
import ExplorationPackStrip from './ExplorationPackStrip.vue'
import ExplorerActions from './ExplorerActions.vue'
import PartyRoster from './PartyRoster.vue'

interface Props {
  exploration: Exploration
  dweller: Dweller | undefined
  partyMembers?: DwellerShort[]
  selected?: boolean
}

const props = defineProps<Props>()
const vitals = computed(() => explorerVitals(props.exploration, props.dweller))
const now = useExpeditionClock()
const toll = computed(() => props.exploration.pending_toll)
const detourMinutes = computed(() =>
  toll.value ? tollMinutesLeft(toll.value.deadline, now.value) : 0
)
const pausedSite = computed(() => !!props.exploration.paused_at && !toll.value)
const router = useRouter()
const route = useRoute()

const emit = defineEmits<{
  select: []
  complete: [explorationId: string]
  recall: [explorationId: string]
}>()

const openDetailView = () =>
  router.push(`/vault/${route.params.id}/exploration/${props.exploration.id}`)

const dwellerName = computed(() => getDwellerDisplayName(props.dweller) || 'Unknown Dweller')

const {
  progress: progressPercentage,
  timeRemaining,
  isReturning,
  isReady,
  canRecall,
} = useExplorationProgress(() => props.exploration)

const frameClass = computed(() => {
  if (vitals.value?.atRisk) return 'border-danger/85'
  if (toll.value || pausedSite.value) return 'border-pit-amber/70'
  return 'border-happiness-high/45'
})

const isParty = computed(
  () => !!props.exploration.target_location_id || (props.partyMembers?.length ?? 0) > 1
)
const party = computed<(DwellerShort | Dweller)[]>(() => {
  const members = props.partyMembers ?? []
  const anchor =
    members.find((member) => member.id === props.exploration.dweller_id) ?? props.dweller
  return anchor
    ? [
        { ...anchor, id: props.exploration.dweller_id },
        ...members.filter((member) => member.id !== props.exploration.dweller_id),
      ]
    : members
})
</script>

<template>
  <!-- @vue-ignore -->
  <Card
    class="explorer-card gap-0 rounded-lg border-2 bg-surface-raised p-4 ring-0"
    :class="[frameClass, { selected }]"
    @click="openDetailView"
  >
    <!-- Header: identity left, status top-right -->
    <div class="card-header flex-wrap">
      <div v-if="isParty" class="grid min-w-0 gap-2">
        <div
          class="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-theme-primary"
        >
          <Icon icon="mdi:account-group" class="size-4 text-theme-accent" />
          Expedition party
        </div>
        <RouterLink
          class="expedition-heading text-lg font-bold text-theme-primary"
          :to="`/vault/${route.params.id}/exploration/${exploration.id}`"
          @click.stop
        >
          {{ exploration.duration }}h expedition
          <Icon icon="mdi:chevron-right" :ariaHidden="true" />
        </RouterLink>
      </div>
      <div v-else class="dweller-info">
        <RouterLink
          class="dweller-portrait-link shrink-0 overflow-hidden"
          :to="`/vault/${route.params.id}/dwellers/${exploration.dweller_id}`"
          :aria-label="`Open ${dwellerName}'s dweller page`"
          @click.stop
        >
          <DwellerFigure
            :image-url="dweller?.image_url"
            v-bind="getRosterPortraitProps(dweller)"
            prefer-thumbnail
            clip="idle"
            class="size-16 shrink-0 rounded-md"
            :label="dwellerName"
            :alt="`${dwellerName} portrait`"
            image-class="dweller-portrait size-16 rounded-md object-cover"
            fallback-class="h-12 w-12 text-theme-primary drop-shadow-[0_0_6px_var(--color-theme-glow)]"
          />
        </RouterLink>
        <div class="dweller-meta">
          <TooltipProvider :delay-duration="200">
            <Tooltip>
              <TooltipTrigger as-child>
                <RouterLink
                  class="dweller-name-link"
                  :to="`/vault/${route.params.id}/dwellers/${exploration.dweller_id}`"
                  :aria-label="`Open ${dwellerName}'s dweller page`"
                  @click.stop
                >
                  <span class="dweller-name">{{ dwellerName }}</span>
                  <Icon
                    icon="mdi:account-arrow-right"
                    class="dweller-link-icon"
                    :ariaHidden="true"
                  />
                </RouterLink>
              </TooltipTrigger>
              <TooltipContent>Open dweller page</TooltipContent>
            </Tooltip>
          </TooltipProvider>
          <RouterLink
            class="expedition-link"
            :to="`/vault/${route.params.id}/exploration/${exploration.id}`"
            @click.stop
          >
            {{ exploration.duration }}h expedition
            <Icon icon="mdi:chevron-right" :ariaHidden="true" />
          </RouterLink>
          <span class="text-xs text-theme-primary/80"
            >Distance · {{ exploration.total_distance }} mi</span
          >
        </div>
      </div>
      <div class="card-status ml-auto">
        <ExplorationStatusBadges :exploration="exploration" :dweller="dweller ?? null" />
        <TooltipProvider v-if="selected" :delay-duration="200">
          <Tooltip>
            <TooltipTrigger as-child>
              <button class="expand-indicator" aria-label="Event timeline open">
                <Icon icon="mdi:timeline-text" />
              </button>
            </TooltipTrigger>
            <TooltipContent>Event timeline open</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>
    </div>

    <div
      v-if="!isParty"
      class="grid grid-cols-2 gap-2 rounded border border-theme-primary/20 bg-surface-sunken px-3 py-2 text-xs tabular-nums"
    >
      <div class="grid gap-1">
        <strong
          v-if="vitals"
          class="flex items-center gap-1.5"
          :class="{ 'text-warning': vitals.lowHealth }"
        >
          <Icon icon="mdi:heart-pulse" class="size-4" />{{ vitals.health }}/{{ vitals.maxHealth }}
          HP
        </strong>
        <span
          >{{ exploration.stimpaks ?? 0 }}
          {{ exploration.stimpaks === 1 ? 'Stimpak' : 'Stimpaks' }}</span
        >
      </div>
      <div class="grid gap-1 border-l border-theme-primary/20 pl-3">
        <strong
          v-if="vitals"
          class="flex items-center gap-1.5"
          :class="{ 'text-warning': vitals.highRadiation }"
        >
          <Icon icon="mdi:radioactive" class="size-4" />{{ vitals.radiation }} RAD
        </strong>
        <span>{{ exploration.radaways ?? 0 }} RadAway</span>
      </div>
    </div>

    <!-- Progress Bar -->
    <div class="progress-section">
      <div class="progress-info">
        <span v-if="toll" class="text-warning"
          >{{ toll.toll }} caps ·
          {{ detourMinutes ? `Detour in ${detourMinutes} min` : 'Detour due' }}</span
        >
        <span v-else-if="pausedSite" class="text-warning">Travel paused at site</span>
        <span v-else class="progress-time">{{
          isReady ? 'Ready to head home' : timeRemaining
        }}</span>
        <span class="progress-percentage">{{ Math.round(progressPercentage) }}%</span>
      </div>
      <Progress
        :model-value="progressPercentage"
        segmented
        :label="isReturning ? 'Return progress' : 'Journey progress'"
        class="h-2"
      />
    </div>

    <!-- Pack capacity: a quiet status row between mission progress and the stat grid. Every run
         carries a pack, dispatch and party runs included — the capacity comes from the run's
         snapshot Strength, so it is never a solo-only figure. -->
    <ExplorationPackStrip :exploration="exploration" />

    <!-- Stats Grid -->
    <div :class="isParty ? 'grid grid-cols-2 gap-1' : 'grid grid-cols-3 gap-1'">
      <TerminalMetric
        compact
        icon="mdi:treasure-chest"
        label="Items"
        :value="exploration.loot_collected?.length || 0"
      />
      <TerminalMetric compact icon="mdi:coins" label="Caps" :value="exploration.total_caps_found" />
      <TerminalMetric
        compact
        v-if="!isParty"
        icon="mdi:skull"
        label="Enemies"
        :value="exploration.enemies_encountered"
      />
    </div>

    <PartyRoster v-if="isParty" :members="party" />

    <div class="mt-auto flex items-start justify-between gap-3 text-sm">
      <details v-if="!isParty && dweller" class="min-w-0 flex-1" @click.stop>
        <summary class="cursor-pointer text-theme-primary hover:underline">Equipment</summary>
        <!-- Equipment Slots -->
        <div class="equipment-section">
          <div class="equipment-slot min-w-0">
            <Icon :icon="getItemIcon('weapon', dweller?.weapon ?? {})" class="equip-icon" />
            <span class="equip-name min-w-0">{{ dweller?.weapon?.name || 'Unarmed' }}</span>
          </div>
          <div class="equipment-slot min-w-0">
            <Icon :icon="getItemIcon('outfit', dweller?.outfit ?? {})" class="equip-icon" />
            <span class="equip-name min-w-0">{{ dweller?.outfit?.name || 'Vault Suit' }}</span>
          </div>
          <div class="equipment-slot min-w-0">
            <Icon :icon="getItemIcon('pet', dweller?.pet ?? {})" class="equip-icon" />
            <span class="equip-name min-w-0">{{ dweller?.pet?.name || 'No Pet' }}</span>
          </div>
        </div>
      </details>
      <a
        class="view-on-map inline-flex w-fit items-center gap-1 text-sm text-theme-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-theme-primary"
        :href="`/vault/${route.params.id}/map${exploration.target_location_id ? `?place=${encodeURIComponent(exploration.target_location_id)}` : ''}`"
        @click.stop
      >
        <Icon icon="mdi:map-marker-radius" :ariaHidden="true" />
        View on Map
      </a>
    </div>
    <!-- Actions -->
    <ExplorerActions
      compact
      :can-complete="isReady"
      :can-recall="canRecall"
      :is-returning="isReturning"
      @complete="emit('complete', exploration.id)"
      @recall="emit('recall', exploration.id)"
    >
      <Button
        class="flex-1 whitespace-nowrap"
        size="sm"
        :variant="toll || pausedSite ? 'default' : 'secondary'"
        @click="openDetailView"
      >
        <Icon
          :icon="
            toll ? 'mdi:boom-gate' : pausedSite ? 'mdi:radio-tower' : 'mdi:clipboard-text-outline'
          "
          class="size-4"
        />
        {{ toll ? 'Respond' : pausedSite ? 'Open expedition' : 'Details' }}
      </Button>
    </ExplorerActions>
  </Card>
</template>

<style scoped>
.explorer-card {
  cursor: pointer;
  transition: all 0.3s ease;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.explorer-card:hover {
  transform: translateY(-2px);
}

.explorer-card:hover,
.explorer-card.selected {
  box-shadow: 0 0 16px var(--color-theme-glow);
}

.card-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 0.75rem;
}

.card-status {
  display: flex;
  align-items: flex-start;
  gap: 0.5rem;
  flex-shrink: 0;
  max-width: 7rem;
}

.dweller-info {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  min-width: 0;
}

.dweller-meta {
  display: grid;
  gap: 0.25rem;
  min-width: 0;
}

.dweller-portrait-link,
.dweller-name-link,
.expedition-link,
.expedition-heading {
  background: none;
  border: none;
  padding: 0;
  cursor: pointer;
}

.dweller-portrait-link {
  display: block;
  border-radius: 4px;
}

.dweller-name-link {
  display: block;
  width: fit-content;
  text-align: left;
  text-decoration: none;
}

.dweller-portrait-link:focus-visible,
.dweller-name-link:focus-visible,
.expedition-link:focus-visible,
.expedition-heading:focus-visible {
  outline: 2px solid var(--color-theme-primary);
  outline-offset: 2px;
}

.dweller-name-link:hover .dweller-name,
.dweller-name-link:focus-visible .dweller-name {
  text-decoration: underline;
  text-underline-offset: 4px;
}

.dweller-link-icon {
  display: inline-block;
  margin-left: 0.25rem;
  vertical-align: -0.125em;
  opacity: 0.5;
}

.dweller-name-link:hover .dweller-link-icon,
.dweller-name-link:focus-visible .dweller-link-icon {
  opacity: 1;
}

.dweller-name {
  font-size: 1.125rem;
  font-weight: 700;
  color: var(--color-theme-primary);
  text-shadow: 0 0 6px var(--color-theme-glow);
}

.expedition-link,
.expedition-heading {
  display: inline-flex;
  align-items: center;
  gap: 0.125rem;
  width: fit-content;
  text-align: left;
}

.expedition-heading {
  text-decoration: none;
}

.expedition-link {
  font-size: 0.75rem;
  color: rgba(var(--color-theme-primary-rgb, 0, 255, 0), 0.7);
  text-decoration: underline;
  text-underline-offset: 3px;
}

.expedition-link:hover,
.expedition-heading:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}

.expand-indicator {
  background: rgba(var(--color-theme-primary-rgb, 0, 255, 0), 0.2);
  border: 2px solid var(--color-theme-primary);
  color: var(--color-theme-primary);
  padding: 0.5rem;
  border-radius: 4px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 1.25rem;
  animation: pulse 2s ease-in-out infinite;
}

@keyframes pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.6;
  }
}

.progress-section {
  display: grid;
  gap: 6px;
}

.progress-info {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 0.75rem;
  color: var(--color-theme-primary);
  letter-spacing: 0.06em;
}

.progress-percentage {
  font-weight: 700;
  color: var(--color-theme-primary);
  text-shadow: 0 0 4px var(--color-theme-glow);
}

.progress-time {
  color: rgba(var(--color-theme-primary-rgb, 0, 255, 0), 0.7);
  font-size: 0.75rem;
}

.equipment-section {
  display: grid;
  grid-template-columns: 1fr;
  gap: 0.375rem;
  margin-top: 0.125rem;
}

.equipment-slot {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.375rem;
  background: rgb(from var(--color-surface-sunken) r g b / 0.8);
  border: 1px solid rgba(var(--color-theme-primary-rgb, 0, 255, 0), 0.15);
  border-radius: 4px;
}

.equip-icon {
  width: 1.25rem;
  height: 1.25rem;
  color: var(--color-theme-secondary);
}

.equip-name {
  font-size: 0.75rem;
  color: rgba(var(--color-theme-primary-rgb, 0, 255, 0), 0.9);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
