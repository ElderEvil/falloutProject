<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Progress } from '@/core/components/ui/progress'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/core/components/ui/tooltip'
import { getItemIcon } from '@/core/models/items'
import type { Exploration } from '@/modules/exploration/stores/exploration'
import DwellerPortrait from '@/modules/dwellers/components/DwellerPortrait.vue'
import type { DetailedDweller, DwellerShort } from '@/modules/dwellers/models/dweller'
import { getDwellerDisplayName } from '@/modules/dwellers/models/dweller'
import {
  prioritizeExplorations,
  useExpeditionClock,
  canRecall,
  getProgressPercentage,
  isReadyToComplete,
} from '@/modules/exploration/composables/useExplorationProgress'
import ExplorationStatusBadges from './ExplorationStatusBadges.vue'
import ExplorerActions from './ExplorerActions.vue'

interface Props {
  explorations: Exploration[]
  dwellers: DwellerShort[]
  detailedDwellers: Record<string, DetailedDweller | null>
  vaultId: string
}

const props = defineProps<Props>()

const emit = defineEmits<{
  recall: [explorationId: string]
  complete: [explorationId: string]
}>()

const getDwellerById = (dwellerId: string) => {
  return props.dwellers.find((d) => d.id === dwellerId)
}

const getDetailedDweller = (dwellerId: string) => {
  return props.detailedDwellers[dwellerId] || null
}

const getDwellerWeapon = (dwellerId: string) => {
  const detailed = getDetailedDweller(dwellerId)
  if (detailed?.weapon) return detailed.weapon
  return null
}

const getDwellerOutfit = (dwellerId: string) => {
  const detailed = getDetailedDweller(dwellerId)
  if (detailed?.outfit) return detailed.outfit
  return null
}

const getDwellerPet = (dwellerId: string) => {
  const detailed = getDetailedDweller(dwellerId)
  if (detailed?.pet) return detailed.pet
  return null
}

// Status badges prefer the detailed record (live vitals) but fall back to the
// roster dweller so the AT RISK chip still works before details load.
const getDwellerForBadges = (dwellerId: string): DetailedDweller | DwellerShort | null =>
  getDetailedDweller(dwellerId) ?? getDwellerById(dwellerId) ?? null

// Explorers are away from the vault, so the short roster often omits them —
// the detailed record is the only place their name and portrait survive.
const getExplorerName = (dwellerId: string) =>
  getDwellerDisplayName(getDwellerForBadges(dwellerId)) || 'Dweller'
const getExplorerImage = (dwellerId: string) => getDetailedDweller(dwellerId)?.image_url ?? null
const getExplorerThumbnail = (dwellerId: string) =>
  getDwellerForBadges(dwellerId)?.thumbnail_url ?? null

const now = useExpeditionClock()
const sortedExplorations = computed(() =>
  prioritizeExplorations(props.explorations, getDwellerForBadges, now.value)
)

const isReady = (exploration: Exploration) => isReadyToComplete(exploration, now.value)
</script>

<template>
  <div v-if="explorations.length > 0" class="exploring-dwellers">
    <div class="explorers-header">
      <h4 class="text-sm font-bold text-wasteland">
        <Icon icon="mdi:account-search" class="inline h-5 w-5" />
        Active Explorers ({{ explorations.length }})
      </h4>
      <TooltipProvider :delay-duration="200">
        <Tooltip>
          <TooltipTrigger as-child>
            <router-link :to="`/vault/${vaultId}/exploration`" class="view-all-btn">
              <Icon icon="mdi:arrow-right" class="h-4 w-4" /> View All
            </router-link>
          </TooltipTrigger>
          <TooltipContent>View full exploration dashboard</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </div>
    <div class="explorer-list">
      <div v-for="exploration in sortedExplorations" :key="exploration.id" class="explorer-card">
        <div class="explorer-info">
          <div class="flex items-center justify-between gap-2">
            <div class="flex min-w-0 items-center gap-1.5">
              <span
                class="explorer-portrait-frame flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-sm"
              >
                <DwellerPortrait
                  :image-url="getExplorerImage(exploration.dweller_id)"
                  :thumbnail-url="getExplorerThumbnail(exploration.dweller_id)"
                  :alt="getExplorerName(exploration.dweller_id)"
                  :zoom="false"
                  object-position="center top"
                  image-class="size-full object-cover"
                  fallback-class="size-4 text-wasteland"
                />
              </span>
              <span class="truncate text-xs font-bold text-wasteland">{{
                getExplorerName(exploration.dweller_id)
              }}</span>
            </div>
            <ExplorationStatusBadges
              :exploration="exploration"
              :dweller="getDwellerForBadges(exploration.dweller_id)"
              compact
              class="shrink-0"
            />
          </div>
          <div class="flex items-center gap-2">
            <!-- @vue-ignore -->
            <Progress
              :model-value="getProgressPercentage(exploration, now)"
              class="h-1.5 flex-1"
              :fill="'linear-gradient(90deg, rgb(205 133 63 / 0.6), rgb(205 133 63))'"
              :aria-label="`Exploration progress for ${getExplorerName(exploration.dweller_id)}`"
            />
            <span
              class="shrink-0 whitespace-nowrap rounded-full border border-[rgba(205,133,63,0.35)] bg-[rgba(205,133,63,0.1)] px-1.5 py-0.5 font-mono text-[0.65rem] font-bold text-wasteland"
              >{{ Math.round(getProgressPercentage(exploration, now)) }}%</span
            >
          </div>
          <div class="explorer-stats">
            <div class="stat-item">
              <Icon icon="mdi:map-marker-distance" class="h-3.5 w-3.5" />
              <span>{{ exploration.total_distance || 0 }}mi</span>
            </div>
            <span class="text-[rgba(205,133,63,0.4)] text-[0.65rem]" aria-hidden="true">•</span>
            <div class="stat-item">
              <Icon icon="mdi:treasure-chest" class="h-3.5 w-3.5" />
              <span>{{ exploration.loot_collected?.length || 0 }}</span>
            </div>
            <span class="text-[rgba(205,133,63,0.4)] text-[0.65rem]" aria-hidden="true">•</span>
            <div class="stat-item">
              <Icon icon="mdi:coins" class="h-3.5 w-3.5" />
              <span>{{ exploration.total_caps_found || 0 }}</span>
            </div>
            <span class="text-[rgba(205,133,63,0.4)] text-[0.65rem]" aria-hidden="true">•</span>
            <TooltipProvider :delay-duration="200">
              <Tooltip>
                <TooltipTrigger as-child>
                  <div class="stat-item">
                    <Icon icon="mdi:skull" class="h-3.5 w-3.5" /><span>{{
                      exploration.enemies_encountered || 0
                    }}</span>
                  </div>
                </TooltipTrigger>
                <TooltipContent>{{
                  `${exploration.enemies_encountered || 0} enemies encountered`
                }}</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>
          <div
            v-if="
              getDwellerWeapon(exploration.dweller_id) ||
              getDwellerOutfit(exploration.dweller_id) ||
              getDwellerPet(exploration.dweller_id)
            "
            class="flex min-w-0 flex-col gap-0.5 text-[0.7rem] leading-tight"
          >
            <TooltipProvider v-if="getDwellerWeapon(exploration.dweller_id)" :delay-duration="200">
              <Tooltip>
                <TooltipTrigger as-child>
                  <span class="stat-item min-w-0 text-caps">
                    <Icon
                      :icon="getItemIcon('weapon', getDwellerWeapon(exploration.dweller_id) ?? {})"
                      class="h-3 w-3 shrink-0"
                    />
                    <span class="min-w-0 flex-1 truncate">{{
                      getDwellerWeapon(exploration.dweller_id)?.name
                    }}</span>
                  </span>
                </TooltipTrigger>
                <TooltipContent>{{
                  getDwellerWeapon(exploration.dweller_id)?.name
                }}</TooltipContent>
              </Tooltip>
            </TooltipProvider>
            <TooltipProvider v-if="getDwellerOutfit(exploration.dweller_id)" :delay-duration="200">
              <Tooltip>
                <TooltipTrigger as-child>
                  <span class="stat-item min-w-0 text-water">
                    <Icon
                      :icon="getItemIcon('outfit', getDwellerOutfit(exploration.dweller_id) ?? {})"
                      class="h-3 w-3 shrink-0"
                    />
                    <span class="min-w-0 flex-1 truncate">{{
                      getDwellerOutfit(exploration.dweller_id)?.name
                    }}</span>
                  </span>
                </TooltipTrigger>
                <TooltipContent>{{
                  getDwellerOutfit(exploration.dweller_id)?.name
                }}</TooltipContent>
              </Tooltip>
            </TooltipProvider>
            <TooltipProvider v-if="getDwellerPet(exploration.dweller_id)" :delay-duration="200">
              <Tooltip>
                <TooltipTrigger as-child>
                  <span class="stat-item min-w-0 text-success">
                    <Icon
                      :icon="getItemIcon('pet', getDwellerPet(exploration.dweller_id) ?? {})"
                      class="h-3 w-3 shrink-0"
                    />
                    <span class="min-w-0 flex-1 truncate">{{
                      getDwellerPet(exploration.dweller_id)?.name
                    }}</span>
                  </span>
                </TooltipTrigger>
                <TooltipContent>{{ getDwellerPet(exploration.dweller_id)?.name }}</TooltipContent>
              </Tooltip>
            </TooltipProvider>
          </div>
        </div>
        <router-link
          v-if="exploration.paused_at || exploration.pending_toll"
          :to="`/vault/${vaultId}/exploration/${exploration.id}`"
          class="mt-auto text-xs font-bold text-warning underline underline-offset-2"
        >
          {{ exploration.pending_toll ? 'Respond to toll' : 'Open expedition' }}
        </router-link>
        <ExplorerActions
          v-else
          compact
          class="explorer-actions"
          :can-complete="isReady(exploration)"
          :can-recall="canRecall(exploration, now)"
          :is-returning="exploration.status === 'returning'"
          @complete="emit('complete', exploration.id)"
          @recall="emit('recall', exploration.id)"
        />
      </div>
    </div>
  </div>
  <div v-else class="exploring-dwellers">
    <p class="text-xs text-muted-foreground">
      <Icon icon="mdi:information" class="inline h-4 w-4" />
      No active explorers. Drag dwellers here to send them to the wasteland!
    </p>
  </div>
</template>

<style scoped>
.text-wasteland {
  color: #e0a258;
}

.exploring-dwellers {
  margin-top: 1rem;
  padding-top: 1rem;
  border-top: 1px solid rgba(205, 133, 63, 0.3);
}

.explorers-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 0.5rem;
}

.view-all-btn {
  display: flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0.375rem 0.75rem;
  background: rgba(var(--color-theme-primary-rgb, 0, 255, 0), 0.1);
  border: 1px solid var(--color-theme-primary);
  border-radius: 4px;
  color: var(--color-theme-primary);
  font-size: 0.75rem;
  font-weight: 700;
  text-decoration: none;
  transition: all 0.2s ease;
  font-family: 'Courier New', monospace;
  text-shadow: 0 0 4px var(--color-theme-glow);
}

.view-all-btn:hover {
  background: rgba(var(--color-theme-primary-rgb, 0, 255, 0), 0.2);
  box-shadow: 0 0 10px var(--color-theme-glow);
  transform: translateX(2px);
}

.explorer-list {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: 0.75rem;
}

.explorer-card {
  background: rgba(0, 0, 0, 0.3);
  border: 1px solid rgba(205, 133, 63, 0.3);
  border-radius: 6px;
  padding: 0.5rem 0.625rem;
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
  transition: all 0.2s ease;
}

.explorer-card:hover {
  border-color: rgba(205, 133, 63, 0.6);
  background: rgba(0, 0, 0, 0.4);
}

.explorer-info {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
}

.explorer-stats {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.35rem;
  font-size: 0.72rem;
  color: rgba(205, 133, 63, 0.9);
}

.stat-item {
  display: inline-flex;
  align-items: center;
  gap: 0.15rem;
}

.explorer-actions {
  display: flex;
  flex-direction: row;
  gap: 0.375rem;
  margin-top: auto;
  padding-top: 0.125rem;
}

.explorer-actions :deep(button) {
  flex: 1;
  font-size: 0.7rem;
  padding: 0.25rem 0.5rem;
}

@media (max-width: 639px) {
  .explorer-list {
    grid-template-columns: 1fr;
  }
}
</style>
