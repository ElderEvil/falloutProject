<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useLocalStorage } from '@vueuse/core'
import { useQuestStore } from '@/modules/progression/stores/quest'
import { useSound } from '@/core/composables/useSound'
import { useRoomStore } from '@/modules/rooms/stores/room'
import { getStoredToken } from '@/core/utils/authSession'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import { useVaultRoster } from '@/modules/dwellers/composables/useVaultRoster'
import SidePanel from '@/core/components/common/SidePanel.vue'
import PageContentRail from '@/core/components/common/PageContentRail.vue'
import { useSidePanel } from '@/core/composables/useSidePanel'
import { useToast } from '@/core/composables/useToast'
import { getErrorMessage } from '@/core/utils/errorHandler'
import { usePolling } from '@/core/composables/usePolling'
import PageHeader from '@/core/components/common/PageHeader.vue'
import TerminalEmptyState from '@/core/components/common/TerminalEmptyState.vue'
import TerminalLoadingState from '@/core/components/common/TerminalLoadingState.vue'
import { Button } from '@/core/components/ui/button'
import PageHeaderMetric from '@/core/components/common/PageHeaderMetric.vue'
import { Icon } from '@iconify/vue/offline'
import { Tabs, TabsList, TabsTrigger } from '@/core/components/ui/tabs'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/core/components/ui/tooltip'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/core/components/ui/select'
import type { QuestSupplies } from '../models/quest'
import QuestDungeonModal from '../components/QuestDungeonModal.vue'
import { QuestCard, PartySelectionModal } from '../components'
import { Badge } from '@/core/components/ui/badge'
import QuestRewardsModal from '../components/QuestRewardsModal.vue'
import QuestRushDialog from '../components/QuestRushDialog.vue'
import { useNukaColaCount } from '@/modules/vault/composables/useNukaColaCount'
import {
  compareQuestsByAvailableSort,
  groupQuestsByType,
  isQuestReturning,
  officeSpeedPercent,
  questLegEndsAt,
  questSlotLimitForVault,
} from '../models/quest'
import type { QuestAvailableSortBy, QuestType, VaultQuest } from '../models/quest'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'

const route = useRoute()
const router = useRouter()
const questStore = useQuestStore()
const { playSound, stopSound } = useSound()
const roomStore = useRoomStore()
const authStore = useAuthStore()
const vaultStore = useVaultStore()
const { filter: dwellerStore } = useDwellerStore()
// The picker and the party tables read the whole roster: a persisted status filter must not
// make a cleared dweller vanish, nor strip a party member's name (GH-1683).
const roster = useVaultRoster()
const { isCollapsed } = useSidePanel()
const toast = useToast()
const activeTab = ref('active')
const showAllQuests = ref(false)
const questTabs = [
  { key: 'active', label: 'Active', icon: 'mdi:play-circle' },
  { key: 'available', label: 'Available', icon: 'mdi:book-open-page-variant' },
  { key: 'completed', label: 'Completed', icon: 'mdi:check-circle' },
]

// State quests can be reward-ready before they start, so they are not available.
const isUnstartedQuest = (quest: VaultQuest) =>
  !quest.started_at && !quest.is_completed && !quest.is_reward_ready
const availableQuests = computed(() =>
  questStore.vaultQuests.filter(
    (quest) => quest.is_visible && !quest.is_locked && isUnstartedQuest(quest)
  )
)

const SCHEDULER_OWNED_QUEST_TYPES = new Set<QuestType>(['daily', 'event', 'repeatable'])

const groupedAvailableQuests = computed(() =>
  groupQuestsByType(filteredAvailableQuests.value).map((group) => ({
    ...group,
    quests: [...group.quests].sort((a, b) =>
      compareQuestsByAvailableSort(a, b, availableSort.value)
    ),
  }))
)

const filteredAvailableQuests = computed(() => {
  if (showAllQuests.value) {
    return questStore.vaultQuests.filter(
      (quest) =>
        isUnstartedQuest(quest) &&
        (quest.is_visible || !SCHEDULER_OWNED_QUEST_TYPES.has(quest.quest_type))
    )
  }
  // A dungeon keeps its card while locked, so the player can see what the party still needs.
  return questStore.vaultQuests.filter(
    (quest) =>
      quest.is_visible && isUnstartedQuest(quest) && (!quest.is_locked || quest.can_pack_supplies)
  )
})

// Grouping replaced the Type sort; a saved 'type' preference falls back to level.
const availableSort = useLocalStorage<QuestAvailableSortBy>('questAvailableSort', 'level')
if (availableSort.value === 'type') availableSort.value = 'level'
const availableSortOptions: { value: QuestAvailableSortBy; label: string }[] = [
  { value: 'level', label: 'Required Level' },
  { value: 'duration', label: 'Duration' },
]

const onAvailableSortChange = (value: unknown) => {
  availableSort.value = String(value) as QuestAvailableSortBy
}

// Modal state
const showPartyModal = ref(false)
const sending = ref(false)
const dungeonQuest = ref<VaultQuest | null>(null)
const stock = computed(() => vaultStore.loadedVaults?.[vaultId.value])
const selectedQuest = ref<VaultQuest | null>(null)
const questPartyMembersMap = ref<Record<string, DwellerShort[]>>({})
const showClaimModal = ref(false)
const claimQuest = ref<VaultQuest | null>(null)
const claimModalOpenedFromQuery = ref(false)

const vaultId = computed(() => route.params.id as string)

// One count for the whole page: the cards only gate the rush button on it.
const { nukaColaCount } = useNukaColaCount(vaultId)

const claimQuestId = computed(() => (route.query.claimQuest as string) || '')

// The backend owns quest locking; the full-screen gate shows while the Overseer's Office is
// missing and nothing is active, returning or claimable (the store's own categories, which
// exclude completed history), so losing the room never hides quests in flight.
const officeLocked = computed(() => {
  if (!questStore.vaultQuests.some((quest) => quest.lock_reason === "Requires Overseer's Office")) {
    return false
  }
  const { active, returning, readyToClaim } = questStore.questCategories
  return active.length === 0 && returning.length === 0 && readyToClaim.length === 0
})

// Computed properties for quest lists
const activeQuests = computed(() => questStore.questCategories.active)
const returningQuests = computed(() => questStore.questCategories.returning)
const readyToClaimQuests = computed(() => questStore.questCategories.readyToClaim)
const readyClaimTip = computed(() => {
  const count = readyToClaimQuests.value.length
  return `${count} reward${count === 1 ? '' : 's'} ready to claim`
})
const completedQuests = computed(() => questStore.questCategories.completed)
// Travelling parties stay visible on the active tab and keep the poll alive.
const travellingOrActiveQuests = computed(() => [...activeQuests.value, ...returningQuests.value])

/** Active-tab display order: rewards ready to claim first, then travelling and in-flight quests. */
const activeQuestsList = computed(() => [
  ...readyToClaimQuests.value.map((quest) => ({ quest, status: 'ready' as const })),
  ...travellingOrActiveQuests.value.map((quest) => ({
    quest,
    status: isQuestReturning(quest) ? ('returning' as const) : ('active' as const),
  })),
])

const isLoadingBoard = ref(false)
const loadFailed = ref(false)
let latestLoad = 0
onBeforeUnmount(() => {
  latestLoad++
  stopSound('questDialogue')
  stopSound('questLoot')
})

const selectAvailableIfEmpty = () => {
  // Switching vaults empties the list until the new board arrives; that says nothing about its tabs.
  if (isLoadingBoard.value) return
  if (activeTab.value === 'active' && activeQuestsList.value.length === 0) {
    activeTab.value = 'available'
  }
}

watch(activeQuestsList, selectAvailableIfEmpty)

const refreshActiveQuests = async () => {
  if (!vaultId.value || travellingOrActiveQuests.value.length === 0) return
  const load = latestLoad
  await questStore.fetchVaultQuests(vaultId.value, { silent: true })
  // The store drops a stale answer without failing, so it says nothing about a newer board.
  if (load !== latestLoad) return
  loadFailed.value = false
  await loadPartyMembers()
}

const questPollInterval = 30_000
const {
  pause: pauseQuestPolling,
  resume: resumeQuestPolling,
  refreshNow,
} = usePolling(refreshActiveQuests, {
  interval: questPollInterval,
  immediate: false,
})

watch(
  travellingOrActiveQuests,
  (quests, _, cleanup) => {
    if (!quests.length) return pauseQuestPolling()
    resumeQuestPolling()
    // The server settles arrivals on a board read. Wake the existing poll once
    // at the next deadline, without guessing the outcome or retrying past dates.
    const now = Date.now()
    let next = Infinity
    for (const quest of quests) {
      const end = questLegEndsAt(quest)
      if (end && end > now) next = Math.min(next, end)
    }
    if (next - now < questPollInterval) {
      const timer = setTimeout(refreshNow, next - now)
      cleanup(() => clearTimeout(timer))
    }
  },
  { immediate: true }
)

// The party poll pauses with nothing in flight; refresh offers when the UTC day flips.
const lastSeenUtcDay = ref(new Date().toISOString().slice(0, 10))

const refreshOnUtcDayChange = async () => {
  const utcDay = new Date().toISOString().slice(0, 10)
  if (utcDay === lastSeenUtcDay.value || !vaultId.value) return
  await questStore.fetchVaultQuests(vaultId.value, { silent: true })
  // Marked after the fetch so a failed attempt retries on the next poll.
  lastSeenUtcDay.value = utcDay
  await loadPartyMembers()
}

usePolling(refreshOnUtcDayChange, { interval: 60_000, immediate: false })

const loadPartyMembers = async (requestedVault: string | null = vaultId.value) => {
  if (!requestedVault) return
  await questStore.fetchPartiesForActiveQuests(requestedVault)
  if (vaultId.value !== requestedVault) return
  const map: Record<string, DwellerShort[]> = {}
  for (const [questId, members] of Object.entries(questStore.questPartyMap)) {
    map[questId] = members
      .map((m) => roster.value.find((d) => d.id === m.dweller_id))
      .filter((d): d is DwellerShort => d !== undefined)
  }
  questPartyMembersMap.value = map
}

// Handle opening party selection modal
const slotsFullMessage = 'All timed quest slots are occupied. Wait for a party to return.'
const handleAssignParty = (questId: string) => {
  const quest = questStore.vaultQuests.find((q) => q.id === questId)
  if (!quest || !vaultId.value) return
  selectedQuest.value = quest
  showPartyModal.value = true
}

// Handle party assignment + quest start (combined in one click)
const handleAssignAndStart = async (dwellerIds: string[], supplies?: QuestSupplies) => {
  const id = vaultId.value
  const quest = selectedQuest.value
  if (!id || !quest || sending.value) return
  if (questStore.timedQuestLimitReached) {
    toast.error(slotsFullMessage)
    return
  }
  sending.value = true
  try {
    if (quest.can_pack_supplies && supplies && (supplies.stimpaks || supplies.radaways)) {
      await questStore.startQuest(id, quest.id, dwellerIds, supplies)
    } else {
      await questStore.startQuest(id, quest.id, dwellerIds)
    }
    if (quest !== selectedQuest.value) return
    playSound('questStart', 'ui')
    showPartyModal.value = false
    selectedQuest.value = null
    activeTab.value = 'active'
    void loadPartyMembers(id)
  } catch {
    if (quest !== selectedQuest.value) return
    void questStore.fetchVaultQuests(id, { silent: true }).catch((error: unknown) => {
      console.warn('Failed to refresh quests after rejected start', getErrorMessage(error))
    })
  } finally {
    if (!selectedQuest.value || quest === selectedQuest.value) sending.value = false
  }
}

function openDungeon(questId: string) {
  const quest = questStore.vaultQuests.find((entry) => entry.id === questId)
  if (!quest) return
  playSound('questDialogue', 'ui')
  dungeonQuest.value = quest
}

function closeDungeon() {
  stopSound('questDialogue')
  dungeonQuest.value = null
}

const handleClaimRewards = (questId: string, openedFromQuery = false) => {
  claimQuest.value = readyToClaimQuests.value.find((quest) => quest.id === questId) ?? null
  showClaimModal.value = claimQuest.value !== null
  claimModalOpenedFromQuery.value = showClaimModal.value && openedFromQuery
}

const closeClaimModal = () => {
  claimModalOpenedFromQuery.value = false
  showClaimModal.value = false
  claimQuest.value = null
  if (claimQuestId.value) {
    void router.replace({ query: { ...route.query, claimQuest: undefined } })
  }
}

watch(
  claimQuestId,
  (questId) => {
    if (questId) handleClaimRewards(questId, true)
    else if (claimModalOpenedFromQuery.value) closeClaimModal()
  },
  { immediate: true }
)

watch(readyToClaimQuests, (quests, previousQuests) => {
  const questId = claimQuestId.value
  if (
    questId &&
    !showClaimModal.value &&
    quests.some((quest) => quest.id === questId) &&
    !previousQuests.some((quest) => quest.id === questId)
  ) {
    handleClaimRewards(questId, true)
  }
})

/** Rush confirm flow: the card asks, the dialog states the price, the store settles it. */
const rushTarget = ref<VaultQuest | null>(null)
const isRushing = ref(false)

const handleRush = (questId: string) => {
  rushTarget.value = questStore.vaultQuests.find((quest) => quest.id === questId) ?? null
}

const closeRushDialog = () => {
  if (isRushing.value) return
  rushTarget.value = null
}

const confirmRush = async () => {
  const target = rushTarget.value
  if (!vaultId.value || !target || isRushing.value) return
  isRushing.value = true
  try {
    // The store announces claimable/repelled and a 409 refresh; only a real
    // failure (network, 400, 403) keeps the dialog open for another attempt.
    await questStore.rushQuest(vaultId.value, target.id)
    rushTarget.value = null
  } catch {
    // Already reported by the store's error toast.
  } finally {
    isRushing.value = false
  }
}

const isClaiming = ref(false)
const confirmClaimRewards = async () => {
  const claim = claimQuest.value
  if (!vaultId.value || !claim || isClaiming.value) return
  // The store claims and announces the granted rewards via toast; Confirm & Claim
  // is the final screen — the modal closes once delivery is confirmed.
  isClaiming.value = true
  try {
    const result = await questStore.claimQuestRewards(vaultId.value, claim.id)
    if (result) playSound('questLoot', 'ui')
    // Cancelling can open another claim dialog while this one is pending.
    if (claimQuest.value === claim) closeClaimModal()
  } catch {
    // The store reports the rejection. Keep this dialog available for a retry.
  } finally {
    isClaiming.value = false
  }
}

async function collectAllQuestRewards(): Promise<void> {
  const id = vaultId.value
  if (!id || isClaiming.value || readyToClaimQuests.value.length === 0) return
  isClaiming.value = true
  try {
    const claimed = await questStore.collectAllQuestRewards(id)
    if (claimed) playSound('questLoot', 'ui')
  } finally {
    isClaiming.value = false
  }
}

const questSlotLimit = computed(() =>
  questSlotLimitForVault(roomStore.rooms, roomStore.roomsLoadedVaultId, vaultId.value)
)
watch(
  questSlotLimit,
  (limit) => {
    questStore.questSlotLimit = limit
  },
  { immediate: true }
)

const missionSpeedPercent = computed(() => officeSpeedPercent(questSlotLimit.value))
const partyMetricLabel = computed(() =>
  missionSpeedPercent.value > 0
    ? `Parties · Missions ${missionSpeedPercent.value}% faster`
    : 'Parties'
)

function openOverseersOffice(): void {
  const office = roomStore.rooms.find((room) => room.category === 'quests')
  router.push({ path: `/vault/${vaultId.value}`, query: office ? { roomId: office.id } : {} })
}

// Recheck the board after travel. A party can arrive between the map click and this read.
function openMapQuest() {
  const target = route.query.quest
  if (typeof target === 'string') {
    void router.replace({ query: { ...route.query, quest: undefined } })
    const quest = questStore.vaultQuests.find(
      (q) => q.id === target && q.is_visible && !q.is_completed
    )
    if (!quest) return
    if (quest.is_reward_ready) handleClaimRewards(target)
    else if (quest.dungeon_status === 'waiting' || quest.dungeon_status === 'playing') {
      openDungeon(quest.id)
    } else if (!quest.started_at && !quest.is_locked && quest.can_pack_supplies) {
      activeTab.value = 'available'
      if (!questStore.timedQuestLimitReached) handleAssignParty(target)
      else toast.error(slotsFullMessage)
    } else if (quest.started_at) activeTab.value = 'active'
  }
}

/** Load the board; only the newest load may report its outcome. */
async function loadVault(id: string): Promise<void> {
  const load = ++latestLoad
  isLoadingBoard.value = true
  questStore.adoptVault(id)
  loadFailed.value = false
  try {
    const session = authStore.sessionGeneration
    await fetchBoard(id)
    if (load !== latestLoad || id !== vaultId.value || session !== authStore.sessionGeneration)
      return
    isLoadingBoard.value = false
    selectAvailableIfEmpty()
    openMapQuest()
  } catch {
    // The stores already announced the cause.
    if (load === latestLoad) loadFailed.value = true
  } finally {
    if (load === latestLoad) isLoadingBoard.value = false
  }
}

async function fetchBoard(id: string): Promise<void> {
  const token = getStoredToken()
  if (!token) return
  const session = authStore.sessionGeneration
  // Guarded reads reject for the previous active vault, so adopt this vault first.
  await vaultStore.ensureVaultLoaded(id).catch(() => undefined)
  if (id !== vaultId.value || session !== authStore.sessionGeneration) return
  await Promise.all([
    roomStore.fetchRooms(id),
    questStore.fetchAllQuests(),
    questStore.fetchVaultQuests(id),
  ])
  if (id !== vaultId.value || session !== authStore.sessionGeneration) return

  // Only active parties need portraits. The picker loads its own full roster on demand.
  if (travellingOrActiveQuests.value.length && dwellerStore.allDwellersLoadedVaultId !== id) {
    await dwellerStore.fetchAllDwellers(id)
    if (id !== vaultId.value || session !== authStore.sessionGeneration) return
  }
  await loadPartyMembers(id)
}

onMounted(async () => {
  const token = getStoredToken()
  if (vaultId.value && token) await loadVault(vaultId.value)
  else selectAvailableIfEmpty()
})

watch(
  [vaultId, () => authStore.sessionGeneration],
  () => {
    dungeonQuest.value = null
    showClaimModal.value = false
    claimQuest.value = null
    claimModalOpenedFromQuery.value = false
    showPartyModal.value = false
    selectedQuest.value = null
    sending.value = false
  },
  { flush: 'sync' }
)

watch(vaultId, async (id) => {
  // A pending rush is priced for the vault that quoted it; switching vaults must
  // not let its confirm spend the new vault's bottles.
  rushTarget.value = null
  if (!id) return
  await loadVault(id)
})
</script>

<template>
  <div class="relative min-h-screen bg-terminal-background font-mono text-terminal-green">
    <div class="vault-layout">
      <!-- Side Panel -->
      <SidePanel />

      <!-- Main Content Area -->
      <div class="main-content flicker" :class="{ collapsed: isCollapsed }">
        <PageContentRail>
          <!-- Locked State -->
          <div v-if="officeLocked && !loadFailed" class="locked-container">
            <div class="locked-icon">
              <Icon icon="mdi:lock" class="text-9xl opacity-50" />
            </div>
            <h1 class="locked-title">OVERSEER'S OFFICE REQUIRED</h1>
            <p class="locked-description">
              Build an <strong>Overseer's Office</strong> to unlock the quest system and access
              missions for your vault.
            </p>
            <div class="locked-hint">
              <Icon icon="mdi:information" class="inline mr-2" />
              Quests provide special challenges and valuable rewards
            </div>
          </div>

          <!-- Quests View -->
          <div v-else class="quests-container">
            <PageHeader
              title="Quests"
              icon="mdi:book-open-page-variant"
              subtitle="Deploy teams, track missions & collect rewards."
              compact-landscape
            >
              <template #help>
                <section>
                  <h2 class="mb-1 flex items-center gap-2 font-semibold text-theme-primary">
                    <Icon icon="mdi:book-open-page-variant" class="size-4 shrink-0" />
                    Run a quest
                  </h2>
                  <p>
                    Pick a quest on the Available tab and assign a party. Travelling parties stay on
                    the Active tab until they return.
                  </p>
                </section>
                <section>
                  <h2 class="mb-1 flex items-center gap-2 font-semibold text-theme-primary">
                    <Icon icon="mdi:treasure-chest" class="size-4 shrink-0" />
                    Claim rewards
                  </h2>
                  <p>
                    Finished quests wait on the Active tab with their rewards ready. Claim them to
                    collect the payout.
                  </p>
                </section>
              </template>
              <template #actions>
                <PageHeaderMetric
                  icon="mdi:book-open-page-variant"
                  :value="availableQuests.length"
                  label="Available quests"
                  tooltip="Quests ready for a party to be assigned"
                />
                <PageHeaderMetric
                  icon="mdi:treasure-chest"
                  :value="readyToClaimQuests.length"
                  label="Rewards ready"
                  hover-text="Collect rewards"
                  tooltip="Finished quests with rewards ready to claim"
                  :disabled="isClaiming || readyToClaimQuests.length === 0"
                  @click="collectAllQuestRewards"
                />
                <PageHeaderMetric
                  icon="mdi:account-multiple"
                  :value="`${questStore.activeTimedQuestCount}/${questStore.questSlotLimit}`"
                  :label="partyMetricLabel"
                  :tooltip="`${questStore.activeTimedQuestCount} of ${questStore.questSlotLimit} timed quest slots used`"
                  hover-text="Open Office"
                  @click="openOverseersOffice"
                />
              </template>
            </PageHeader>

            <div v-if="loadFailed" role="alert">
              <TerminalEmptyState
                icon="mdi:alert-circle"
                title="Quests could not be loaded"
                description="Check your connection and try again."
              >
                <template #actions>
                  <Button variant="outline" @click="vaultId && loadVault(vaultId)">
                    <Icon icon="mdi:refresh" class="mr-2" />
                    Retry
                  </Button>
                </template>
              </TerminalEmptyState>
            </div>

            <!-- A revisit keeps the quests already on screen while they refresh. -->
            <TerminalLoadingState
              v-else-if="isLoadingBoard && questStore.vaultQuests.length === 0"
              message="Loading quests…"
            />

            <Tabs v-else :model-value="activeTab" @update:model-value="activeTab = String($event)">
              <div class="tabs-row">
                <TabsList>
                  <template v-for="tab in questTabs" :key="tab.key">
                    <TooltipProvider :delay-duration="200">
                      <Tooltip>
                        <TooltipTrigger as-child>
                          <TabsTrigger :value="tab.key" class="max-sm:px-2 max-sm:text-sm">
                            <Icon
                              v-if="tab.icon"
                              :icon="tab.icon"
                              class="mr-2 hidden sm:inline short-landscape:hidden"
                              :ariaHidden="true"
                            />
                            {{ tab.label }}
                            <span
                              v-if="tab.key === 'active' && readyToClaimQuests.length > 0"
                              :aria-label="readyClaimTip"
                            >
                              <Badge
                                variant="outline"
                                class="ml-2 border-0 bg-terminal-background text-theme-primary"
                              >
                                {{ readyToClaimQuests.length }}
                              </Badge>
                            </span>
                          </TabsTrigger>
                        </TooltipTrigger>
                        <TooltipContent
                          v-if="tab.key === 'active' && readyToClaimQuests.length > 0"
                          side="bottom"
                        >
                          {{ readyClaimTip }}
                        </TooltipContent>
                      </Tooltip>
                    </TooltipProvider>
                  </template>
                </TabsList>

                <div v-if="activeTab === 'available'" class="filter-row">
                  <!-- Raw checkbox: no Checkbox/Switch primitive is vendored (docs/frontend/RAW_NATIVE_CONTROLS.md). -->
                  <label class="toggle-label">
                    <input v-model="showAllQuests" type="checkbox" class="toggle-input" />
                    <span class="toggle-text">Show All</span>
                  </label>
                  <span v-if="showAllQuests" class="filter-hint">(Showing All)</span>
                  <Select :model-value="availableSort" @update:model-value="onAvailableSortChange">
                    <SelectTrigger
                      size="sm"
                      class="min-w-[9rem]"
                      aria-label="Sort available quests"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem
                        v-for="option in availableSortOptions"
                        :key="option.value"
                        :value="option.value"
                      >
                        {{ option.label }}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <!-- Active Quests -->
              <div v-if="activeTab === 'active'" class="tab-content">
                <div v-if="activeQuestsList.length > 0" class="quest-section">
                  <div class="quest-grid">
                    <QuestCard
                      v-for="entry in activeQuestsList"
                      :key="entry.quest.id"
                      :quest="entry.quest"
                      :vault-id="vaultId"
                      :status="entry.status"
                      :party-members="
                        entry.status === 'ready'
                          ? undefined
                          : questPartyMembersMap[entry.quest.id] || []
                      "
                      :nuka-cola-count="nukaColaCount"
                      @claim="handleClaimRewards"
                      @rush="handleRush"
                      @dungeon="openDungeon"
                      @assign-party="handleAssignParty"
                    />
                  </div>
                </div>

                <!-- Empty State -->
                <div v-if="activeQuestsList.length === 0" class="empty-state">
                  <Icon icon="mdi:inbox" class="text-8xl mb-6 opacity-30" />
                  <p>No active quests. Start one from the Available tab.</p>
                </div>
              </div>

              <!-- Available Quests -->
              <div v-if="activeTab === 'available'" class="tab-content">
                <!-- Available Quests Section -->
                <div v-if="filteredAvailableQuests.length > 0" class="quest-section">
                  <div
                    v-for="group in groupedAvailableQuests"
                    :key="group.type"
                    class="quest-section"
                  >
                    <h3
                      class="mb-3 font-mono text-sm font-semibold uppercase tracking-wide text-theme-primary"
                    >
                      {{ group.label }} ({{ group.quests.length }})
                    </h3>
                    <div class="quest-grid">
                      <QuestCard
                        v-for="quest in group.quests"
                        :key="quest.id"
                        :quest="quest"
                        :vault-id="vaultId"
                        :status="quest.is_locked ? 'locked' : 'available'"
                        :is-locked="quest.is_locked"
                        :party-members="questPartyMembersMap[quest.id] || []"
                        @start="vaultId && questStore.startQuest(vaultId, $event)"
                        @assign-party="handleAssignParty"
                      />
                    </div>
                  </div>
                </div>

                <!-- Empty State -->
                <div v-else class="empty-state">
                  <Icon icon="mdi:inbox" class="text-8xl mb-6 opacity-30" />
                  <p v-if="showAllQuests">No quests available at the moment</p>
                  <p v-else>
                    No unlocked quests available. Complete previous quests to unlock more.
                  </p>
                </div>
              </div>

              <!-- Completed Quests -->
              <div v-if="activeTab === 'completed'" class="tab-content">
                <div v-if="completedQuests.length === 0" class="empty-state">
                  <Icon
                    icon="mdi:checkbox-marked-circle-outline"
                    class="text-8xl mb-6 opacity-30"
                  />
                  <p>No completed quests yet</p>
                </div>

                <div v-else class="quest-section">
                  <div class="quest-grid">
                    <QuestCard
                      v-for="quest in completedQuests"
                      :key="quest.id"
                      :quest="quest"
                      :vault-id="vaultId"
                      status="completed"
                    />
                  </div>
                </div>
              </div>
            </Tabs>
          </div>

          <!-- Party Selection Modal -->
          <QuestDungeonModal
            v-if="dungeonQuest"
            :quest="dungeonQuest"
            :vault-id="vaultId"
            @close="closeDungeon"
            @changed="refreshActiveQuests"
          />
          <PartySelectionModal
            :sending="sending"
            :show-supplies="selectedQuest?.can_pack_supplies"
            :max-stimpaks="stock?.stimpack ?? 0"
            :max-radaways="stock?.radaway ?? 0"
            v-model="showPartyModal"
            :quest="selectedQuest"
            :vault-id="vaultId"
            :dwellers="roster"
            :current-party="[]"
            @assign="handleAssignAndStart"
          />

          <QuestRewardsModal
            :quest="claimQuest"
            :show="showClaimModal"
            :is-submitting="isClaiming"
            @close="closeClaimModal"
            @confirm="confirmClaimRewards"
          />

          <QuestRushDialog
            :show="rushTarget !== null"
            :quest="rushTarget"
            :nuka-cola-count="nukaColaCount"
            :is-submitting="isRushing"
            @close="closeRushDialog"
            @confirm="confirmRush"
          />
        </PageContentRail>
      </div>
    </div>
  </div>
</template>

<style scoped>
.vault-layout {
  display: flex;
  min-height: 100vh;
}

.main-content {
  flex: 1;
  margin-left: 240px;
  transition: margin-left 0.3s ease;
  font-weight: 700;
  letter-spacing: 0.025em;
  line-height: 1.6;
}

.main-content.collapsed {
  margin-left: 64px;
}

.main-content h1,
.main-content h2,
.main-content h3 {
  font-weight: 700;
}

/* Locked State */
.locked-container {
  max-width: 800px;
  margin: 80px auto;
  padding: 60px 40px;
  background-color: var(--color-surface-light);
  border: 3px solid var(--color-theme-primary);
  border-radius: 12px;
  text-align: center;
  box-shadow: var(--glow-1);
}

.locked-icon {
  margin-bottom: 32px;
  color: var(--color-theme-primary);
  opacity: 0.5;
}

.locked-title {
  font-size: 3rem;
  font-weight: bold;
  margin-bottom: 24px;
  color: var(--color-theme-primary);
  letter-spacing: 0.1em;
}

.locked-description {
  font-size: 1.3rem;
  color: var(--color-theme-primary);
  opacity: 0.8;
  line-height: 1.8;
  margin-bottom: 32px;
}

.locked-hint {
  padding: 16px 24px;
  background-color: rgba(0, 0, 0, 0.4);
  border-left: 4px solid var(--color-theme-accent);
  font-size: 1.1rem;
  color: var(--color-theme-accent);
}

/* Quests Container */
.quests-container {
  width: 100%;
}

/* Section Title */
.quest-section {
  margin-bottom: 32px;
}

.filter-row {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 12px;
  margin-bottom: 16px;
}

.filter-hint {
  font-size: 0.75rem;
  color: var(--color-theme-accent);
}

.toggle-label {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  font-size: 0.9rem;
  color: var(--color-theme-primary);
}

.toggle-input {
  appearance: none;
  width: 40px;
  height: 20px;
  background: var(--color-surface-raised);
  border-radius: 10px;
  position: relative;
  cursor: pointer;
  border: 2px solid var(--color-theme-primary);
}

.toggle-input:checked {
  background: var(--color-theme-primary);
}

.toggle-input::after {
  content: '';
  position: absolute;
  width: 14px;
  height: 14px;
  background: var(--color-gray-50);
  border-radius: 50%;
  top: 1px;
  left: 2px;
  transition: transform 0.2s;
}

.toggle-input:checked::after {
  transform: translateX(20px);
}

.toggle-text {
  user-select: none;
}

/* Quest Grid */
.quest-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(350px, 100%), 1fr));
  gap: 16px;
}

/* Empty State */
.empty-state {
  text-align: center;
  padding: 80px 24px;
  color: var(--color-theme-primary);
  opacity: 0.5;
}

.empty-state p {
  font-size: 1.5rem;
}

.tabs-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
</style>
