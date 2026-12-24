<script setup lang="ts">
import { notifyErrorOnce } from '@/core/utils/errorHandler'

import { ref, computed, onMounted, watch, onUnmounted } from 'vue'
import { useRoute } from 'vue-router'
import { storeToRefs } from 'pinia'
import { Icon } from '@iconify/vue/offline'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useToast } from '@/core/composables/useToast'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import { getDwellerDisplayName } from '@/modules/dwellers/models/dweller'
import { useQuestStore } from '@/modules/progression/stores/quest'
import { usePolling } from '@/core/composables/usePolling'
import { useSound } from '@/core/composables/useSound'
import VaultPageShell from '@/core/components/common/VaultPageShell.vue'
import PageHeader from '@/core/components/common/PageHeader.vue'
import TerminalEmptyState from '@/core/components/common/TerminalEmptyState.vue'
import TerminalLoadingState from '@/core/components/common/TerminalLoadingState.vue'
import ExplorerCard from '../components/ExplorerCard.vue'
import QuestPartyCard from '../components/QuestPartyCard.vue'
import ExplorationRewardsModal from '../components/ExplorationRewardsModal.vue'
import { Alert, AlertDescription, AlertTitle } from '@/core/components/ui/alert'
import { Button } from '@/core/components/ui/button'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/core/components/ui/tabs'
import { ACTIVE_EXPLORATIONS_REFRESH_MS, useExplorationStore } from '../stores/exploration'
import type { PendingOverflow } from '../stores/exploration'
import {
  usePendingReports,
  acknowledgeReport,
  isReportAcknowledged,
} from '../composables/usePendingReports'
import { useExplorationFinish } from '../composables/useExplorationFinish'

const route = useRoute()
const authStore = useAuthStore()
const toast = useToast()
const vaultStore = useVaultStore()
const { filter: dwellerStore } = useDwellerStore()
const explorationStore = useExplorationStore()
const questStore = useQuestStore()

const { playMusic } = useSound()

const vaultId = computed(() => route.params.id as string)
const activeTab = ref('explorers')
let tabChosen = false
const tabs = computed(() => [
  { key: 'explorers', label: `Explorers (${activeExplorerCount.value})` },
  { key: 'quests', label: `Quest parties (${activeQuestsWithParty.value.length})` },
])
function selectActivityTab(value: string) {
  if (value !== 'explorers' && value !== 'quests') return
  tabChosen = true
  activeTab.value = value
}

const { isLoading: explorationLoading, error: explorationError } = storeToRefs(explorationStore)

const isPendingOverflowModal = ref(false)
const pendingOverflow = ref<PendingOverflow[]>([])
const pendingOverflowLoaded = ref(false)
const deferredReportIds = ref<string[]>([])
const isReviewingReturns = ref(false)
// Only ids the player can still act on: an id the backend no longer reports as pending, and that has
// no queued report left, would render a banner whose button leads nowhere.
const actionableDeferredReportIds = computed(() => {
  const actionable = new Set(pendingOverflow.value.map((pending) => pending.exploration_id))
  for (const report of pendingReports.value) actionable.add(report.explorationId)
  return deferredReportIds.value.filter((id) => actionable.has(id))
})
const deferredReturnCount = computed(() => {
  const ids = new Set(pendingOverflow.value.map((pending) => pending.exploration_id))
  for (const id of actionableDeferredReportIds.value) ids.add(id)
  return ids.size
})
const deferredOverflowLabel = computed(
  () =>
    `${deferredReturnCount.value} ${
      deferredReturnCount.value === 1 ? 'return still needs' : 'returns still need'
    } a storage decision.`
)

const {
  showRewardsModal,
  completedExplorationRewards,
  completedDwellerName,
  completedExplorationId,
  rewardsDirty,
  openRewards,
  resetRewards,
  refreshIfDirty,
  finishExploration: runExplorationFinish,
} = useExplorationFinish(vaultId)

const { pendingReports } = usePendingReports(vaultId)

function showNextPendingReport(): boolean {
  const next =
    pendingReports.value.find((report) => deferredReportIds.value.includes(report.explorationId)) ??
    pendingReports.value[0]
  if (!next) return false
  // The queued report carries the overflow list it was written with. If the decision was settled
  // since — another tab, a direct take — advertising "Resolve Later" over it is a dead end: open
  // with the backend's current answer instead.
  const pending = pendingOverflow.value.find(
    (overflow) => overflow.exploration_id === next.explorationId
  )
  const overflowItems = pending
    ? pending.unclaimed_loot
    : pendingOverflowLoaded.value
      ? []
      : next.rewards.overflow_items
  isPendingOverflowModal.value = false
  openRewards(
    { ...next.rewards, overflow_items: overflowItems },
    next.dwellerName,
    next.explorationId
  )
  return true
}

function showPendingOverflow(pending: PendingOverflow): void {
  const dweller = getDwellerById(pending.dweller_id)
  openRewards(
    {
      caps: 0,
      items: [],
      overflow_items: pending.unclaimed_loot,
      experience: 0,
      distance: 0,
      enemies_defeated: 0,
      events_encountered: 0,
      exploration_id: pending.exploration_id,
    },
    getDwellerDisplayName(dweller) || 'Dweller',
    pending.exploration_id
  )
  isPendingOverflowModal.value = true
}

function showNextPendingOverflow(): boolean {
  const next = pendingOverflow.value[0]
  if (!next) return false
  showPendingOverflow(next)
  return true
}

function reviewDeferredReturns(): void {
  void reviewDeferredReturnsAfterRefresh()
}

async function reviewDeferredReturnsAfterRefresh(): Promise<void> {
  if (isReviewingReturns.value) return
  isReviewingReturns.value = true
  try {
    // Re-read before deciding: the storage decisions may have been settled in another tab or by
    // the server since this banner was drawn. Keep queued reports actionable if the read fails.
    const refreshed = await refreshPendingOverflow()
    if (refreshed) deferredReportIds.value = actionableDeferredReportIds.value
    if (showNextPendingOverflow()) return
    if (showNextPendingReport()) return
    if (refreshed) notifyNothingToResolve()
  } finally {
    isReviewingReturns.value = false
  }
}

function notifyNothingToResolve(): void {
  deferredReportIds.value = []
  toast.info('Nothing left to resolve — those storage decisions were already settled.')
}

function removePendingOverflow(explorationId: string): void {
  pendingOverflow.value = pendingOverflow.value.filter(
    (pending) => pending.exploration_id !== explorationId
  )
}

async function refreshPendingOverflow(): Promise<boolean> {
  const id = vaultId.value
  const session = authStore.sessionGeneration
  if (!id || !authStore.token) return false
  try {
    const pending = await explorationStore.fetchPendingOverflow(id)
    if (id !== vaultId.value || session !== authStore.sessionGeneration) return false
    pendingOverflow.value = pending
    pendingOverflowLoaded.value = true
    // Drop ids that are no longer backed by either a pending overflow or a queued report.
    deferredReportIds.value = actionableDeferredReportIds.value
    return true
  } catch (error) {
    notifyErrorOnce(error, 'Could not load unresolved returns')
    return false
  }
}

const loadData = async () => {
  if (!vaultId.value || !authStore.token) return
  const id = vaultId.value
  const session = authStore.sessionGeneration
  const stale = () => id !== vaultId.value || session !== authStore.sessionGeneration

  try {
    await explorationStore.refreshActiveExplorations(id, {
      includeParties: true,
    })
    if (stale()) return
    // The roster read is vault-guarded, so adopt this vault before loading it.
    await vaultStore.ensureVaultLoaded(id)
    if (stale()) return
    await dwellerStore.fetchDwellersByVault(id)
    if (stale()) return
    await questStore.fetchVaultQuests(id)
    if (stale()) return
    await questStore.fetchPartiesForActiveQuests(id)
    if (stale()) return

    for (const exploration of activeExplorationsArray.value) {
      await dwellerStore.fetchDwellerDetails(exploration.dweller_id)
      if (stale()) return
    }
  } catch (error) {
    notifyErrorOnce(error, 'Failed to load exploration data')
  }
}

onMounted(async () => {
  playMusic('exploration')
  await loadData()
  if (
    !tabChosen &&
    activeExplorationsArray.value.length === 0 &&
    activeQuestsWithParty.value.length > 0
  ) {
    activeTab.value = 'quests'
  }
  if (vaultId.value && authStore.token) {
    explorationStore.startSseSubscription(vaultId.value, authStore.token)
    await refreshPendingOverflow()
    if (showNextPendingOverflow()) return
  }
  if (pendingReports.value.length > 0) {
    showNextPendingReport()
  }
})

onUnmounted(() => {
  playMusic('vaultAmbient')
  explorationStore.stopSseSubscription()
})

watch(
  () => explorationStore.pendingSseRewards,
  (pending) => {
    if (!pending) return
    if (pending.explorationId && isReportAcknowledged(pending.explorationId)) {
      explorationStore.clearPendingSseRewards()
      return
    }
    if (explorationStore.consumeAcknowledgedSseReward(pending.dwellerId)) {
      explorationStore.clearPendingSseRewards()
      return
    }
    const dweller = getDwellerById(pending.dwellerId)
    isPendingOverflowModal.value = false
    openRewards(
      pending.rewards,
      getDwellerDisplayName(dweller) || 'Dweller',
      pending.explorationId ?? ''
    )
    explorationStore.clearPendingSseRewards()
  }
)

const pollExplorations = async () => {
  if (!vaultId.value || !authStore.token) return

  await explorationStore.refreshActiveExplorations(vaultId.value, {
    includeParties: true,
    silent: true,
  })
  await questStore.fetchVaultQuests(vaultId.value, { silent: true })
  await questStore.fetchPartiesForActiveQuests(vaultId.value)
}

usePolling(pollExplorations, { interval: ACTIVE_EXPLORATIONS_REFRESH_MS, immediate: false })

const activeExplorationsArray = computed(() => Object.values(explorationStore.activeExplorations))

const getDwellerById = (dwellerId: string) => {
  return dwellerStore.dwellers.find((d) => d.id === dwellerId)
}

const getDetailedDweller = (dwellerId: string) => {
  return dwellerStore.detailedDwellers[dwellerId] || null
}

const getPartyMembersForQuest = (questId: string) => {
  const party = questStore.questPartyMap[questId]
  if (!party) return []
  return party
    .map((p) => dwellerStore.dwellers.find((d) => d.id === p.dweller_id))
    .filter((d): d is NonNullable<typeof d> => d !== undefined)
}

const getPartyMembersForExploration = (explorationId: string) => {
  const party = explorationStore.explorationPartyMap[explorationId]
  if (!party) return []
  return party
    .map((p) => dwellerStore.dwellers.find((d) => d.id === p.dweller_id))
    .filter((d): d is NonNullable<typeof d> => d !== undefined)
}

// Active explorers counts dwellers across runs: a dispatch contributes its whole
// party, a free-roam run (no team) contributes its single anchor.
const activeExplorerCount = computed(() =>
  activeExplorationsArray.value.reduce((total, exploration) => {
    const party = explorationStore.explorationPartyMap[exploration.id]
    return total + Math.max(party?.length ?? 0, 1)
  }, 0)
)

// Travelling parties stay visible on Exploration until they arrive home.
const activeQuestsWithParty = computed(() => {
  return [...questStore.questCategories.active, ...questStore.questCategories.returning].filter(
    (q) => {
      const party = questStore.questPartyMap[q.id]
      return party && party.length > 0
    }
  )
})

const handleCompleteExploration = (explorationId: string) => {
  isPendingOverflowModal.value = false
  return runExplorationFinish(
    explorationId,
    explorationStore.completeExploration,
    'Failed to complete exploration'
  )
}

const handleRecallExploration = (explorationId: string) =>
  runExplorationFinish(explorationId, explorationStore.recallDweller, 'Failed to recall dweller')

const closeRewardsModal = async (hasUnresolvedOverflow = false) => {
  if (!(await refreshIfDirty())) return
  const finishedExplorationId = completedExplorationId.value
  const wasPendingOverflow = isPendingOverflowModal.value
  if (!hasUnresolvedOverflow) {
    deferredReportIds.value = deferredReportIds.value.filter((id) => id !== finishedExplorationId)
    if (wasPendingOverflow) {
      removePendingOverflow(finishedExplorationId)
      if (showNextPendingOverflow()) return
    } else {
      acknowledgeReport(finishedExplorationId)
    }
    if (pendingReports.value.length > 0) {
      showNextPendingReport()
      return
    }
  } else {
    if (!wasPendingOverflow && finishedExplorationId) {
      deferredReportIds.value = [...new Set([...deferredReportIds.value, finishedExplorationId])]
    }
    await refreshPendingOverflow()
  }
  resetRewards()
  isPendingOverflowModal.value = false
}
</script>

<template>
  <VaultPageShell rail terminal>
    <div class="flex flex-col gap-6">
      <PageHeader
        title="Wasteland Exploration"
        icon="mdi:compass"
        subtitle="Monitor active explorations and quest parties"
      >
        <template #help>
          <section>
            <h2 class="mb-1 flex items-center gap-2 font-semibold text-theme-primary">
              <Icon icon="mdi:bag-personal-outline" class="size-4 shrink-0" />
              Prepare your expedition
            </h2>
            <p>
              Choose your dwellers, equipment, destination, and medical supplies before departure.
              Available crew and supplies determine what you can send; use the map to inspect places
              and plan targeted trips.
            </p>
          </section>
          <section>
            <h2 class="mb-1 flex items-center gap-2 font-semibold text-theme-primary">
              <Icon icon="mdi:map-marker-path" class="size-4 shrink-0" />
              Travel and recall
            </h2>
            <p>
              Explorers face encounters while away. Recall starts the journey home rather than
              bringing them back immediately. Follow travel progress and encounter decisions here;
              returning dwellers remain unavailable until they arrive.
            </p>
          </section>
          <section>
            <h2 class="mb-1 flex items-center gap-2 font-semibold text-theme-primary">
              <Icon icon="mdi:clipboard-check-outline" class="size-4 shrink-0" />
              Review the return
            </h2>
            <p>
              Exploration caps, XP, and loot that fits in storage are settled on arrival. The report
              explains the outcome; acknowledging it does not grant those rewards again. If storage
              is full, choose what to take or sell, or resolve the remaining loot later. Quest
              parties have a separate reward claim after returning.
            </p>
          </section>
        </template>
      </PageHeader>

      <TerminalLoadingState v-if="explorationLoading" message="Scanning wasteland frequencies..." />

      <Alert v-else-if="explorationError" variant="destructive">
        <Icon icon="mdi:alert-circle-outline" />
        <AlertTitle>SIGNAL LOST</AlertTitle>
        <AlertDescription>
          {{ explorationError }}
          <Button variant="secondary" size="sm" class="mt-2" @click="loadData">
            <Icon icon="mdi:refresh" :ariaHidden="true" />
            Retry
          </Button>
        </AlertDescription>
      </Alert>

      <template v-else>
        <div
          v-if="deferredReturnCount > 0"
          class="deferred-overflow-banner flex flex-wrap items-center justify-between gap-3 rounded border border-warning/40 bg-warning/10 px-4 py-3"
        >
          <span class="flex items-center gap-2 text-sm text-warning">
            <Icon icon="mdi:package-variant-closed-remove" class="size-5 shrink-0" />
            {{ deferredOverflowLabel }}
          </span>
          <Button
            size="sm"
            variant="secondary"
            :disabled="isReviewingReturns"
            @click="reviewDeferredReturns"
          >
            {{ isReviewingReturns ? 'Checking…' : 'Review returns' }}
          </Button>
        </div>
        <Tabs :model-value="activeTab" @update:model-value="selectActivityTab(String($event))">
          <TabsList class="w-full">
            <TabsTrigger
              v-for="tab in tabs"
              :key="tab.key"
              :value="tab.key"
              class="min-h-11 flex-1 px-3 text-xs sm:text-sm"
            >
              {{ tab.label }}
            </TabsTrigger>
          </TabsList>

          <TabsContent value="explorers" class="py-2 text-base">
            <TerminalEmptyState
              v-if="activeExplorationsArray.length === 0"
              icon="mdi:compass-off"
              title="NO ACTIVE EXPLORERS"
              description="Send dwellers to the wasteland to see their expeditions here."
            />
            <div v-else class="grid gap-6 lg:grid-cols-2 2xl:grid-cols-3">
              <ExplorerCard
                v-for="exploration in activeExplorationsArray"
                :key="exploration.id"
                :exploration="exploration"
                :dweller="getDetailedDweller(exploration.dweller_id) ?? undefined"
                :party-members="getPartyMembersForExploration(exploration.id)"
                @complete="handleCompleteExploration"
                @recall="handleRecallExploration"
              />
            </div>
          </TabsContent>

          <TabsContent value="quests" class="py-2 text-base">
            <TerminalEmptyState
              v-if="activeQuestsWithParty.length === 0"
              icon="mdi:sword-cross"
              title="NO QUEST PARTIES"
              description="Assign parties to quests to follow their progress here."
            />
            <div v-else class="grid gap-6 lg:grid-cols-2 2xl:grid-cols-3">
              <QuestPartyCard
                v-for="quest in activeQuestsWithParty"
                :key="quest.id"
                :quest="quest"
                :party-members="getPartyMembersForQuest(quest.id)"
              />
            </div>
          </TabsContent>
        </Tabs>
      </template>
    </div>

    <ExplorationRewardsModal
      :show="showRewardsModal"
      :rewards="completedExplorationRewards"
      :dweller-name="completedDwellerName"
      :exploration-id="completedExplorationId"
      :pending-only="isPendingOverflowModal"
      @close="closeRewardsModal"
      @resolved="rewardsDirty = true"
    />
  </VaultPageShell>
</template>
