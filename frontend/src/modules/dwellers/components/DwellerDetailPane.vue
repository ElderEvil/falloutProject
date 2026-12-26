<script setup lang="ts">
import { computed, watch } from 'vue'
import { Icon } from '@iconify/vue/offline'
import PageNavigation from '@/core/components/common/PageNavigation.vue'
import { Button } from '@/core/components/ui/button'
import { useToast } from '@/core/composables/useToast'
import { getErrorMessage } from '@/core/utils/errorHandler'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { usePetitionBoardStore } from '@/modules/social/stores/petitionBoard'
import { selfGoverned } from '@/modules/social/models/petition'
import DwellerCard from './cards/DwellerCard.vue'
import DwellerPanel from './DwellerPanel.vue'
import DwellerStatusBadge from './stats/DwellerStatusBadge.vue'
import DwellerResponseTeamStatus from './DwellerResponseTeamStatus.vue'
import DwellerAlertLine from './DwellerAlertLine.vue'
import DwellerGenderBadge from './DwellerGenderBadge.vue'
import DwellerRarityBadge from './DwellerRarityBadge.vue'
import DwellerAgeBadge from './DwellerAgeBadge.vue'
import DwellerBadge from './DwellerBadge.vue'
import DwellerIdentitySignal from './DwellerIdentitySignal.vue'
import DwellerOverflowMenu from './DwellerOverflowMenu.vue'
import DwellerRoleMatch from './DwellerRoleMatch.vue'
import { RevivalSection } from './death'
import { canUseRadaway, getActivitySummary, getDwellerDisplayName } from '../models/dweller'
import { useDwellerDetailContext } from './DwellerDetailContext'

defineProps<{ embedded?: boolean }>()
const emit = defineEmits<{ chooseRoom: [] }>()
const ctx = useDwellerDetailContext()

const dweller = computed(() => ctx.dweller.value!)
const isDead = computed(() => dweller.value.is_dead === true)
const isPermanentlyDead = computed(() => !!dweller.value.is_permanently_dead)
const activity = computed(() => getActivitySummary(dweller.value))
const breadcrumbs = computed(() => [
  { label: 'Vault', to: `/vault/${ctx.vaultId.value}` },
  { label: 'Dwellers', to: `/vault/${ctx.vaultId.value}/dwellers` },
  { label: `${dweller.value.first_name} ${dweller.value.last_name ?? ''}`.trim() },
])

const authStore = useAuthStore()
const boardStore = usePetitionBoardStore()
const toast = useToast()

const board = computed(() => boardStore.boardFor(ctx.vaultId.value))
// A failed read leaves no board, so the seat stays hidden until the read is retried.
const boardFailed = computed(() => boardStore.boardFailedFor(ctx.vaultId.value))
const isOverseer = computed(() => board.value?.overseer?.dweller_id === dweller.value.id)
const canRecall = computed(() => isOverseer.value && !selfGoverned(board.value))

watch(
  [() => ctx.vaultId.value, () => authStore.sessionGeneration],
  () => {
    const id = ctx.vaultId.value
    if (id && !boardStore.boardFor(id)) void boardStore.fetchBoard(id)
  },
  { immediate: true }
)

async function recallOverseer() {
  const id = ctx.vaultId.value
  if (!id || boardStore.acting) return
  try {
    await boardStore.recall(id)
    toast.success('The chair is vacant. Petitions run at one case until someone is appointed.')
  } catch (error) {
    toast.error(getErrorMessage(error))
  }
}

/** A transient read failure hides the seat for the visit; this brings it back in place. */
function retryBoard(): void {
  const id = ctx.vaultId.value
  if (id) void boardStore.fetchBoard(id)
}
</script>

<template>
  <div class="dweller-detail">
    <!-- Header -->
    <div class="detail-header">
      <PageNavigation
        v-if="!embedded"
        back-label="Back"
        :back-to="`/vault/${ctx.vaultId.value}/dwellers`"
        history-first
        :breadcrumbs="breadcrumbs"
      />

      <div class="header-block">
        <div class="header-info">
          <div class="name-line">
            <h1
              class="dweller-name cursor-pointer select-none"
              @click="ctx.actions.onHeaderNameClick()"
            >
              {{ getDwellerDisplayName(dweller) }}
            </h1>
          </div>
          <div class="status-line">
            <DwellerAlertLine />
            <DwellerResponseTeamStatus :dweller-id="dweller.id" :vault-id="ctx.vaultId.value" />
            <DwellerStatusBadge :status="dweller.status" :show-label="true" size="large" />
            <Button
              v-if="canRecall"
              variant="outline"
              size="sm"
              class="overseer-recall"
              :disabled="boardStore.acting"
              aria-label="Recall Overseer"
              @click="recallOverseer"
            >
              Recall
            </Button>
            <Button
              v-else-if="boardFailed"
              variant="outline"
              size="sm"
              class="overseer-retry"
              :disabled="boardStore.acting"
              aria-label="Retry loading the overseer seat"
              @click="retryBoard"
            >
              Retry
            </Button>
            <DwellerOverflowMenu
              v-if="!isDead"
              @rename="ctx.actions.openRenameDialog()"
              @soft-delete="ctx.actions.openSoftDeleteDialog()"
            />
          </div>
        </div>

        <div class="meta-line">
          <div class="meta-left">
            <span class="badge-cluster">
              <DwellerAgeBadge :age-group="dweller.age_group" :show-label="true" />
              <DwellerGenderBadge :gender="dweller.gender" :show-label="true" />
              <DwellerRarityBadge :rarity="dweller.rarity" :show-label="true" />
            </span>
            <DwellerIdentitySignal :visual-attributes="dweller.visual_attributes" />
            <DwellerBadge
              v-if="!canUseRadaway(dweller)"
              icon="mdi:radiation"
              color="var(--color-theme-primary)"
              label="Ageless · Radiation Immune"
              category="Race traits"
            />
          </div>
          <div class="meta-right">
            <span v-if="activity" class="activity-caption">{{ activity }}</span>
            <DwellerRoleMatch />
          </div>
        </div>
      </div>
    </div>

    <!-- Two-Column Layout -->
    <div class="detail-layout">
      <!-- Left Column: Dweller Card -->
      <div class="space-y-6">
        <DwellerCard
          :dweller="dweller"
          :image-url="dweller.image_url"
          :loading="ctx.cardLoading.value"
          :available-stimpaks="ctx.availableStimpaks.value"
          :available-radaways="ctx.availableRadaways.value"
          :healing-supply="ctx.healingSupply.value"
          @chat="ctx.actions.navigateToChat()"
          @assign="emit('chooseRoom')"
          @unassign="ctx.actions.unassign()"
          @recall="ctx.actions.recall()"
          @heal-stimpack="ctx.actions.healSupply('stimpack')"
          @heal-radaway="ctx.actions.healSupply('radaway')"
          @train="ctx.trainingModalOpen.value = true"
          @send-wasteland="ctx.actions.openSendToWasteland()"
        />

        <!-- Revival Section for Dead Dwellers -->
        <RevivalSection
          v-if="isDead && !isPermanentlyDead"
          :dweller-id="dweller.id"
          :revival-cost="ctx.revivalCost.value"
          :loading="ctx.revivalLoading.value"
          @revive="ctx.actions.revive()"
        />

        <!-- Permanently Dead Notice -->
        <div v-else-if="isPermanentlyDead" class="permanent-death-notice">
          <Icon icon="mdi:grave-stone" class="permanent-death-icon" />
          <h3 class="permanent-death-title">Permanently Deceased</h3>
          <p class="permanent-death-text">This dweller has passed beyond the revival window.</p>
          <p v-if="dweller.epitaph" class="permanent-death-epitaph">"{{ dweller.epitaph }}"</p>
        </div>
      </div>

      <!-- Right Column: Dweller Panel -->
      <DwellerPanel />
    </div>
  </div>
</template>

<style scoped>
.dweller-detail {
  display: flex;
  flex-direction: column;
  gap: 2rem;
}

.detail-header {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.header-info {
  display: flex;
  align-items: center;
  gap: 1rem;
  flex-wrap: wrap;
}

.header-block {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
}

.header-info {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  flex-wrap: wrap;
}

.name-line {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  flex-wrap: wrap;
  min-width: 0;
}

.status-line {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  flex-wrap: wrap;
}

/* Attributes on the left, the dweller's room pushed to the far right so it
   sits under the status badge. */
.meta-line {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  flex-wrap: wrap;
}

.meta-left {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  flex-wrap: wrap;
  min-width: 0;
}

.meta-right {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  flex-wrap: wrap;
}

.badge-cluster {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
}

.activity-caption {
  font-size: 0.85rem;
  color: var(--color-theme-primary);
  opacity: 0.65;
  letter-spacing: 0.02em;
}

.dweller-name {
  font-size: 2.5rem;
  font-weight: 700;
  color: var(--color-theme-primary);
  text-shadow: 0 0 10px var(--color-theme-glow);
  letter-spacing: -0.5px;
}

/* Card column grows with the reclaimed panel width; the page keeps the same
   full-width bounding box the other views use. */
.detail-layout {
  display: grid;
  grid-template-columns: minmax(400px, 31rem) minmax(0, 1fr);
  gap: 1.5rem;
  align-items: stretch;
}

.permanent-death-notice {
  padding: 1rem;
  text-align: center;
  border: 1px solid color-mix(in srgb, var(--color-danger) 30%, transparent);
  border-radius: 8px;
  background: var(--color-surface-sunken);
}

.permanent-death-icon {
  width: 3rem;
  height: 3rem;
  margin: 0 auto 0.75rem;
  color: var(--color-gray-500);
}

.permanent-death-title {
  font-size: 1.125rem;
  font-weight: 700;
  color: var(--color-danger);
  margin-bottom: 0.25rem;
}

.permanent-death-text {
  font-size: 0.875rem;
  color: var(--color-gray-400);
}

.permanent-death-epitaph {
  margin-top: 0.75rem;
  font-size: 0.875rem;
  font-style: italic;
  color: color-mix(in srgb, var(--color-theme-primary) 60%, transparent);
}

@media (max-width: 1280px) {
  .detail-layout {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>

<!-- DwellerDetailModal beside an open room. The dialog is drawn outside any component, so these
     rules cannot be scoped; they live here to share this file's stylesheet. -->
<style>
.dweller-side-panel[data-slot='dialog-content'] {
  inset: 0 0 0 auto;
  width: 100%;
  max-width: 34rem;
  max-height: none;
  translate: none;
  border-radius: 0;
}

.dweller-side-panel .dweller-detail .detail-layout {
  grid-template-columns: minmax(0, 1fr);
}

.dweller-side-panel .dweller-detail .dweller-name {
  font-size: 1.75rem;
}

/* The room makes way, so nobody in it ends up behind the panel. */
@media (min-width: 1100px) {
  body:has(.dweller-side-panel) .room-window[data-slot='dialog-content'] {
    left: calc((100vw - 34rem) / 2);
    max-width: min(64rem, calc(100vw - 36rem));
  }

  /* Messages would cover the person's name. */
  body:has(.dweller-side-panel) .toast-container {
    right: 35rem;
  }
}

[data-slot='dialog-overlay']:has(+ .dweller-side-panel) {
  backdrop-filter: none;
}
</style>
