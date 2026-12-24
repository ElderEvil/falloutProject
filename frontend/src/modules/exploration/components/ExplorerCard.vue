<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import { Icon } from '@iconify/vue/offline'
import type { Exploration } from '@/modules/exploration/stores/exploration'
import {
  getDwellerDisplayName,
  type Dweller,
  type DwellerShort,
} from '@/modules/dwellers/models/dweller'
import { useExplorationProgress } from '@/modules/exploration/composables/useExplorationProgress'
import DwellerPortrait from '@/modules/dwellers/components/DwellerPortrait.vue'
import DwellerIdentitySignal from '@/modules/dwellers/components/DwellerIdentitySignal.vue'
import DwellerAgeBadge from '@/modules/dwellers/components/DwellerAgeBadge.vue'
import DwellerGenderBadge from '@/modules/dwellers/components/DwellerGenderBadge.vue'
import DwellerRarityBadge from '@/modules/dwellers/components/DwellerRarityBadge.vue'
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
}

const props = defineProps<Props>()
const router = useRouter()
const route = useRoute()

const emit = defineEmits<{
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

/** A party reports only what it shares; distance, supplies and kills are per-dweller numbers. */
const stats = computed(() => {
  const run = props.exploration
  const items = { label: 'Items', value: run.loot_collected?.length || 0 }
  const caps = { label: 'Caps', value: run.total_caps_found }
  if (isParty.value) return [items, caps]
  return [
    { label: 'Distance', value: `${run.total_distance} mi` },
    items,
    caps,
    { label: 'Stimpaks', value: run.stimpaks || 0 },
    { label: 'RadAway', value: run.radaways || 0 },
    { label: 'Enemies', value: run.enemies_encountered },
  ]
})

/** Weapon and outfit always read (a bare dweller is still dressed); a missing pet is not news. */
const equipment = computed(() => {
  const dweller = props.dweller
  const slots = [
    { slot: 'weapon', name: dweller?.weapon?.name || 'Unarmed', item: dweller?.weapon },
    { slot: 'outfit', name: dweller?.outfit?.name || 'Vault Suit', item: dweller?.outfit },
    ...(dweller?.pet ? [{ slot: 'pet', name: dweller.pet.name, item: dweller.pet }] : []),
  ] as const
  return slots.map(({ slot, name, item }) => ({
    slot,
    name,
    icon: getItemIcon(slot, item ?? {}),
  }))
})
</script>

<template>
  <!-- @vue-ignore -->
  <Card
    class="explorer-card gap-0 rounded-lg border-2 border-theme-primary/20 bg-surface-raised p-6 ring-0"
    @click="openDetailView"
  >
    <!-- Header: identity left, status top-right -->
    <div class="card-header">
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
          class="dweller-portrait-link"
          :to="`/vault/${route.params.id}/dwellers/${exploration.dweller_id}`"
          :aria-label="`Open ${dwellerName}'s dweller page`"
          @click.stop
        >
          <DwellerPortrait
            :image-url="dweller?.image_url"
            :thumbnail-url="dweller?.thumbnail_url"
            prefer-thumbnail
            :alt="`${dwellerName} portrait`"
            image-class="dweller-portrait h-12 w-12 rounded-md object-cover"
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
          <div class="flex flex-wrap items-center gap-1.5">
            <DwellerIdentitySignal :visual-attributes="dweller?.visual_attributes" compact />
            <DwellerAgeBadge :age-group="dweller?.age_group" size="sm" />
            <DwellerGenderBadge :gender="dweller?.gender" size="sm" />
            <DwellerRarityBadge :rarity="dweller?.rarity" size="sm" />
          </div>
        </div>
      </div>
      <div class="card-status">
        <ExplorationStatusBadges :exploration="exploration" :dweller="dweller ?? null" />
      </div>
    </div>

    <!-- Progress Bar -->
    <div class="progress-section">
      <div class="progress-info">
        <span>{{ isReturning ? 'Return progress' : 'Mission progress' }}</span>
        <span class="progress-percentage">{{ Math.round(progressPercentage) }}%</span>
      </div>
      <Progress :model-value="progressPercentage" class="h-2" />
      <span class="progress-time">{{ timeRemaining }}</span>
    </div>

    <!-- Pack capacity: a quiet status row between mission progress and the stat grid. Every run
         carries a pack, dispatch and party runs included — the capacity comes from the run's
         snapshot Strength, so it is never a solo-only figure. -->
    <ExplorationPackStrip :exploration="exploration" />

    <!-- One compact row of numbers: the detail page carries the full story. -->
    <dl class="stats-grid grid grid-cols-3 gap-x-3 gap-y-2 text-xs">
      <div v-for="stat in stats" :key="stat.label" class="stat min-w-0">
        <dt class="truncate uppercase tracking-wide text-theme-primary/60">{{ stat.label }}</dt>
        <dd class="font-bold tabular-nums text-theme-primary">{{ stat.value }}</dd>
      </div>
    </dl>

    <ul
      v-if="!isParty"
      class="equipment-section flex flex-wrap gap-x-4 gap-y-1 text-xs"
      aria-label="Equipment"
    >
      <li v-for="item in equipment" :key="item.slot" class="flex min-w-0 items-center gap-1.5">
        <Icon :icon="item.icon" class="size-4 shrink-0 text-theme-secondary" :ariaHidden="true" />
        <span class="truncate text-theme-primary/90">{{ item.name }}</span>
      </li>
    </ul>

    <PartyRoster v-if="isParty" :members="party" />

    <a
      class="view-on-map inline-flex w-fit items-center gap-1 text-sm text-theme-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-theme-primary"
      :href="`/vault/${route.params.id}/map${exploration.target_location_id ? `?place=${encodeURIComponent(exploration.target_location_id)}` : ''}`"
      @click.stop
    >
      <Icon icon="mdi:map-marker-radius" :ariaHidden="true" />
      View on Map
    </a>

    <!-- Actions -->
    <ExplorerActions
      compact
      :can-complete="isReady"
      :can-recall="canRecall"
      :is-returning="isReturning"
      @complete="emit('complete', exploration.id)"
      @recall="emit('recall', exploration.id)"
    />
  </Card>
</template>

<style scoped>
.explorer-card {
  cursor: pointer;
  transition: all 0.3s ease;
  display: grid;
  gap: 10px;
}

.explorer-card:hover {
  border-color: var(--color-theme-primary);
  box-shadow: 0 0 16px var(--color-theme-glow);
  transform: translateY(-2px);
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
  opacity: 0.8;
  text-transform: uppercase;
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
</style>
