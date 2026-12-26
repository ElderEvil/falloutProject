<script setup lang="ts">
import { notifyErrorOnce } from '@/core/utils/errorHandler'

import { Icon } from '@iconify/vue/offline'
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '@/modules/auth/stores/auth'
import {
  craftingItemType,
  isOverseersOffice,
  resourceFromWarning,
  findProductionRoom,
} from '@/modules/rooms/models/roomParts'
import { useRoomStore } from '@/modules/rooms/stores/room'
import { useVaultStore } from '../stores/vault'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import { isAvailableUnassignedDweller } from '@/modules/dwellers/models/dweller'
import { useExplorationStore } from '@/modules/exploration/stores/exploration'
import { useIncidentStore } from '@/modules/combat/stores/incident'
import { useSound } from '@/core/composables/useSound'
import RoomGrid from '@/modules/rooms/components/RoomGrid.vue'
import { Button } from '@/core/components/ui/button'
import BuildModeButton from '@/core/components/common/BuildModeButton.vue'
import RoomMenu from '@/modules/rooms/components/RoomMenu.vue'
import GameControlPanel from '@/modules/vault/components/shell/GameControlPanel.vue'
import RaidTravelBanner from '@/modules/envoy/components/RaidTravelBanner.vue'
import { useFeatureFlagsStore } from '@/core/stores/featureFlags'
import WorldEventBanner from '@/modules/world-event/components/WorldEventBanner.vue'
import { getOverseerAttentionCount } from '@/modules/vault/models/overseerBriefing'
import { usePetitionBoardStore } from '@/modules/social/stores/petitionBoard'
import UnassignedDwellers from '@/modules/dwellers/components/UnassignedDwellers.vue'
import WastelandPanel from '@/modules/exploration/components/WastelandPanel.vue'
import IncidentAlert from '@/modules/combat/components/incidents/IncidentAlert.vue'
import TerminalLoadingState from '@/core/components/common/TerminalLoadingState.vue'
import SidePanel from '@/core/components/common/SidePanel.vue'
import { useSidePanel } from '@/core/composables/useSidePanel'
import { useToast } from '@/core/composables/useToast'
import { usePolling } from '@/core/composables/usePolling'
import { usePresenceHeartbeat } from '../composables/usePresenceHeartbeat'
import type { RoomTemplate } from '@/modules/rooms/models/room'

interface Position {
  x: number
  y: number
}

const route = useRoute()
const router = useRouter()
const featureFlags = useFeatureFlagsStore()
const authStore = useAuthStore()
const roomStore = useRoomStore()
const vaultStore = useVaultStore()
const toast = useToast()
const { filter: dwellerStore } = useDwellerStore()
const explorationStore = useExplorationStore()
const incidentStore = useIncidentStore()
const { playMusic } = useSound()
const { isCollapsed } = useSidePanel()
const showRoomMenu = ref(false)
const isLoading = ref(true)
const errorMessage = ref<string | null>(null)
const openRoomId = ref<string | null>(null)
const highlightedRoomId = ref<string | null>(null)

const buildModeActive = computed(() => showRoomMenu.value || roomStore.isPlacingRoom)

// Get vault ID from route params
const vaultId = computed(() => route.params.id as string)

// Use loadedVaults for real-time updates
const currentVault = computed(() => {
  return vaultId.value ? vaultStore.loadedVaults[vaultId.value] : null
})

const dwellersCount = computed(
  () => (currentVault.value?.dweller_count ?? 0) + (currentVault.value?.awaiting_revival_count ?? 0)
)
const populationMax = computed(() => currentVault.value?.population_max ?? 0)
const populationUtilization = computed(() => {
  const max = populationMax.value
  const current = dwellersCount.value

  // Avoid division by zero
  if (!max || max === 0) return 0

  return (current / max) * 100
})

const happiness = computed(() => currentVault.value?.happiness ?? 0)

const resourceWarnings = computed(() => {
  const rooms = roomStore.roomsLoadedVaultId === vaultId.value ? roomStore.rooms : []
  return (currentVault.value?.resource_warnings ?? []).map((warning) => {
    const resource = resourceFromWarning(warning.type)
    const room = resource && findProductionRoom(rooms, resource)
    return room ? { ...warning, to: `/vault/${vaultId.value}?roomId=${room.id}` } : warning
  })
})
const activeExplorationCount = computed(
  () =>
    Object.values(explorationStore.activeExplorations).filter(
      (item) => item.vault_id === vaultId.value
    ).length
)
// The briefing counts the roster, never the filtered page: a persisted race, status
// or age filter would otherwise zero out tiles for dwellers that are still on duty.
const trainingCount = computed(
  () => dwellerStore.allDwellers.filter((dweller) => dweller.status === 'training').length
)
const questingCount = computed(
  () => dwellerStore.allDwellers.filter((dweller) => dweller.status === 'questing').length
)
// The roster, not the filtered page: the tray ignores roster filters, so the
// briefing must count the same dwellers the panel offers.
const waitingOpen = ref(false)
const waitingList = ref<HTMLElement | null>(null)
async function toggleWaiting() {
  waitingOpen.value = !waitingOpen.value
  await nextTick()
  waitingList.value?.scrollIntoView?.({ block: 'nearest' })
}

const unassignedCount = computed(
  () => dwellerStore.allDwellers.filter((dweller) => isAvailableUnassignedDweller(dweller)).length
)
const briefingPaths = computed(() => {
  const vaultPath = `/vault/${vaultId.value}`
  return {
    dwellersPath: `${vaultPath}/dwellers`,
    happinessPath: `${vaultPath}/happiness`,
    explorationPath: `${vaultPath}/exploration`,
    trainingPath: `${vaultPath}/training`,
    questsPath: `${vaultPath}/quests`,
  }
})
const overseerBriefing = computed(() => ({
  vaultNumber: currentVault.value?.number ?? 0,
  isPaused: vaultStore.gameState?.is_paused ?? false,
  activeIncidentCount: activeIncidents.value.length,
  activeExplorationCount: activeExplorationCount.value,
  trainingCount: trainingCount.value,
  questingCount: questingCount.value,
  unassignedCount: unassignedCount.value,
  populationUtilization: populationUtilization.value,
  happiness: happiness.value,
  resourceWarnings: resourceWarnings.value,
  ...briefingPaths.value,
}))
const overseerAttentionCount = computed(() => getOverseerAttentionCount(overseerBriefing.value))

// The Office tile announces the petitions waiting inside it; without this the desk is only
// discoverable by opening the room.
const petitionBoardStore = usePetitionBoardStore()
const petitionCaseCount = computed(
  () => petitionBoardStore.boardFor(vaultId.value)?.cases.length ?? 0
)

const activeIncidents = computed(() => incidentStore.activeIncidents)
const pendingIncidentReports = computed(() =>
  [...incidentStore.aftermaths.values()].filter((report) =>
    roomStore.rooms.some((room) => room.id === report.roomId)
  )
)

usePolling(
  () => (vaultId.value && authStore.token ? vaultStore.fetchGameState(vaultId.value) : undefined),
  { interval: 60_000, immediate: false }
)

// Incident spawns need a watching player: heartbeat only while this overview is visible.
usePresenceHeartbeat(
  () => vaultId.value,
  () => authStore.token
)

// A routing or session change supersedes whichever load is in flight; only the latest may write state.
let latestLoadToken = 0

const loadVaultData = async (id: string) => {
  const loadToken = ++latestLoadToken
  const session = authStore.sessionGeneration
  const stale = () =>
    loadToken !== latestLoadToken || id !== vaultId.value || session !== authStore.sessionGeneration

  if (!id) {
    errorMessage.value = 'No vault ID provided in URL'
    isLoading.value = false
    return
  }

  if (!authStore.token) {
    errorMessage.value = 'Not authenticated. Please log in again.'
    isLoading.value = false
    return
  }

  try {
    isLoading.value = true
    errorMessage.value = null

    // Revalidate on overview entry; the shell's header load shares this request.
    await Promise.all([vaultStore.fetchVaults(), vaultStore.revalidateVault(id)])
    if (stale()) return

    // Verify vault was loaded
    if (!vaultStore.loadedVaults[id]) {
      throw new Error('Vault not found')
    }

    // Fetch rooms for this vault
    await roomStore.fetchRooms(id)
    if (stale()) return

    // The unfiltered roster feeds room tiles.
    await Promise.all([dwellerStore.fetchDwellersByVault(id), dwellerStore.fetchAllDwellers(id)])
    if (stale()) return

    // Fetch explorations for this vault
    try {
      await explorationStore.fetchExplorationsByVault(id)
    } catch (error) {
      if (stale()) return
      toast.warning('Vault loaded, but explorations could not be loaded')
      // Don't fail the whole page load if explorations fail
    }
    if (stale()) return

    // Fetch game state (the shared vault action owns the tick stream)
    try {
      await vaultStore.fetchGameState(id)
    } catch (error) {
      // Game state not available, continuing without it
    }
    if (stale()) return

    // The Office tile carries the open-case count; the read cannot fail the page.
    void petitionBoardStore.fetchBoard(id)
    if (stale()) return

    // Start incident polling
    incidentStore.startPolling(id, authStore.token)

    isLoading.value = false
  } catch (error) {
    if (stale()) return
    notifyErrorOnce(error, 'Failed to load vault')
    errorMessage.value = error instanceof Error ? error.message : 'Failed to load vault data'
    isLoading.value = false
  }
}

// Notifications can name a facility before its vault layout has loaded.
const linkedRoomId = computed(() => {
  if (route.query.roomId) return route.query.roomId
  if (roomStore.roomsLoadedVaultId !== vaultId.value) return null
  const target = route.query.room
  if (target === 'office') return roomStore.rooms.find(isOverseersOffice)?.id
  if (target === 'weapon' || target === 'outfit') {
    return roomStore.rooms.find((room) => craftingItemType(room) === target)?.id
  }
  return null
})

function onRoomOpened() {
  openRoomId.value = null
  // The link did its job: left in the address, it would reopen the room on every reload.
  if (route.query.room || route.query.roomId)
    void router.replace({ query: { ...route.query, room: undefined, roomId: undefined } })
}

watch(
  linkedRoomId,
  (newRoomId) => {
    if (newRoomId && typeof newRoomId === 'string') {
      highlightedRoomId.value = newRoomId
      openRoomId.value = newRoomId
      // Clear highlight after 3 seconds
      setTimeout(() => {
        highlightedRoomId.value = null
      }, 3000)
    }
  },
  { immediate: true }
)

// Watch for vault ID changes in the URL
watch(
  () => vaultId.value,
  (newId) => {
    if (newId) {
      incidentStore.stopPolling()
      loadVaultData(newId)
    }
  },
  { immediate: true }
)

// Keyboard shortcuts
const handleKeyPress = (e: KeyboardEvent) => {
  // Ignore if event already handled
  if (e.defaultPrevented) return

  // Ignore if modifier keys are pressed (Ctrl/Cmd+B is for SidePanel)
  if (e.ctrlKey || e.metaKey || e.altKey) return

  // Only handle if not typing in an input, textarea, or contenteditable
  const target = e.target as HTMLElement
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target.isContentEditable
  ) {
    return
  }

  // Toggle build mode with 'B' key (layout-independent via code)
  if (e.code === 'KeyB') {
    e.preventDefault()
    toggleBuildMode()
  }

  // ESC to exit build mode
  if (e.key === 'Escape' && buildModeActive.value) {
    e.preventDefault()
    showRoomMenu.value = false
    roomStore.deselectRoom()
  }
}

onMounted(async () => {
  // Initial load is handled by the watcher
  window.addEventListener('keydown', handleKeyPress)
  playMusic('vaultAmbient')
})

onUnmounted(() => {
  // Stop incident polling; the resource tick stream is owned by the shell
  // (useVaultHeaderContext) so it survives navigation between vault routes.
  // Music is intentionally NOT stopped: audioManager is a global singleton,
  // so the ambient loop keeps playing across navigation (issue #620).
  incidentStore.stopPolling()
  window.removeEventListener('keydown', handleKeyPress)
})

const toggleBuildMode = async () => {
  if (buildModeActive.value) {
    // Cancel building
    showRoomMenu.value = false
    roomStore.deselectRoom()
  } else {
    // Enter build mode
    await roomStore.fetchBuildableRooms(vaultId.value)
    showRoomMenu.value = true
  }
}

const handleRoomSelected = (room: RoomTemplate) => {
  // roomStore.selectRoom(room) is already called by RoomMenu
  showRoomMenu.value = false
}

// Incident surfaces open the affected room's overlay, not a separate modal.
const handleIncidentClicked = (incidentId: string) => {
  const incident = incidentStore.getIncidentById(incidentId)
  if (incident) openRoomId.value = incident.room_id
}

const reviewActiveIncidents = () => {
  const incident = activeIncidents.value[0]
  if (incident) handleIncidentClicked(incident.id)
}

// loadVaultData is idempotent; clearing the message first swaps the error card for the loading state.
const retryLoad = () => {
  errorMessage.value = null
  void loadVaultData(vaultId.value)
}
</script>

<template>
  <div class="relative min-h-screen bg-terminal-background font-mono text-terminal-green">
    <!-- Loading State -->
    <TerminalLoadingState v-if="isLoading" full-height message="Loading vault data..." />

    <!-- Error State -->
    <div v-else-if="errorMessage" class="flex min-h-screen items-center justify-center">
      <div class="max-w-md rounded border-2 border-danger/60 bg-surface-raised p-8 text-center">
        <div class="mb-4 text-6xl">⚠️</div>
        <h2 class="mb-4 text-2xl font-bold text-danger">Error Loading Vault</h2>
        <p class="mb-6 text-terminal-green">{{ errorMessage }}</p>
        <div class="flex flex-wrap items-center justify-center gap-3">
          <Button variant="secondary" @click="retryLoad">Retry</Button>
          <router-link
            to="/"
            class="rounded bg-terminal-green px-6 py-2 font-bold text-black hover:bg-success"
          >
            Go to Vault List
          </router-link>
        </div>
      </div>
    </div>

    <!-- Main Vault View -->
    <div v-else class="vault-layout">
      <!-- Side Panel -->
      <SidePanel />

      <!-- Main Content Area -->
      <div class="main-content flicker" :class="{ collapsed: isCollapsed }">
        <div
          class="container mx-auto flex flex-col items-center justify-center px-4 pt-8 pb-36 lg:px-8"
        >
          <GameControlPanel v-if="vaultId" :vaultId="vaultId">
            <!-- Build owns one button in the fixed control bar, set apart from the clock
                 and pause controls by the rail divider. It stays mounted in both states,
                 so the way out of build mode never scrolls off with the grid. -->
            <template #actions-end>
              <div class="build-control">
                <BuildModeButton
                  compact
                  :buildModeActive="buildModeActive"
                  @toggleBuildMode="toggleBuildMode"
                />
              </div>
            </template>
          </GameControlPanel>

          <RaidTravelBanner v-if="vaultId && featureFlags.vaultDiplomacy" :vault-id="vaultId" />
          <WorldEventBanner v-if="vaultId" :vault-id="vaultId" class="w-full mb-4" />

          <!-- Incident surfaces fold into the build dock while building, so the
               destructive control owns the row instead of competing with them. -->
          <div v-if="!buildModeActive && activeIncidents.length > 0" class="w-full mb-4">
            <IncidentAlert :incidents="activeIncidents" @click="handleIncidentClicked" />
          </div>

          <Button
            v-if="!buildModeActive && pendingIncidentReports.length"
            variant="outline"
            class="w-full mb-4"
            @click="openRoomId = pendingIncidentReports[0]?.roomId ?? null"
          >
            Review incident report<span v-if="pendingIncidentReports.length > 1"
              >s ({{ pendingIncidentReports.length }})</span
            >
          </Button>

          <!-- Wasteland Panel -->
          <div class="w-full mb-8">
            <WastelandPanel />
          </div>

          <!-- Everyone waiting at the entrance, opened from there -->
          <div v-if="waitingOpen" ref="waitingList" class="w-full scroll-mt-(--chrome-height)">
            <UnassignedDwellers @close="waitingOpen = false" />
          </div>

          <!-- Room Grid -->
          <div class="relative w-full" :class="{ 'build-mode-grid': buildModeActive }">
            <RoomGrid
              :incidents="activeIncidents"
              :highlightedRoomId="highlightedRoomId"
              :open-room-id="openRoomId"
              :overseer-briefing="overseerBriefing"
              :overseer-attention-count="overseerAttentionCount"
              :petition-case-count="petitionCaseCount"
              @room-opened="onRoomOpened"
              @show-waiting="toggleWaiting"
              @review-incidents="reviewActiveIncidents"
            />
          </div>

          <!-- Build dock: docked below the grid so the folded incident surfaces never
               cover a placement cell. Cancel Building stays in the fixed control bar,
               where it cannot scroll out of view. -->
          <div
            v-if="
              buildModeActive && (activeIncidents.length > 0 || pendingIncidentReports.length > 0)
            "
            class="build-toolbar border-t border-dashed border-theme-primary/20"
          >
            <div class="build-dock-incidents">
              <Button
                v-if="activeIncidents.length > 0"
                variant="outline"
                size="xs"
                type="button"
                class="dock-fold"
                title="Review active incidents"
                @click="reviewActiveIncidents"
              >
                <Icon icon="mdi:alert-circle-outline" class="size-4" />
                <span>
                  {{ activeIncidents.length }} incident{{ activeIncidents.length === 1 ? '' : 's' }}
                </span>
              </Button>
              <Button
                v-if="pendingIncidentReports.length > 0"
                variant="outline"
                size="xs"
                type="button"
                class="dock-fold"
                title="Review incident report"
                @click="openRoomId = pendingIncidentReports[0]?.roomId ?? null"
              >
                <Icon icon="mdi:clipboard-text-outline" class="size-4" />
                <span>
                  {{ pendingIncidentReports.length }} report{{
                    pendingIncidentReports.length === 1 ? '' : 's'
                  }}
                </span>
              </Button>
            </div>
          </div>

          <!-- Build Menu -->
          <RoomMenu
            v-if="showRoomMenu"
            @roomSelected="handleRoomSelected"
            @close="toggleBuildMode"
          />
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.vault-layout {
  display: flex;
  min-height: 100vh;
  min-height: 100dvh;
}

.main-content {
  flex: 1;
  margin-left: 240px; /* Width of expanded side panel */
  transition: margin-left 0.3s ease;
  font-weight: 700; /* Bold font for better readability */
  letter-spacing: 0.025em; /* Slight letter spacing for clarity */
  line-height: 1.6; /* Better line height for readability */
}

.main-content.collapsed {
  margin-left: 64px;
}

/* Short landscape keeps the compact icon rail, so reserve just its width. */
@media (min-width: 768px) and (max-height: 620px) {
  .main-content,
  .main-content.collapsed {
    margin-left: 64px;
  }
}

/* Enhanced text styles */
.main-content h1,
.main-content h2,
.main-content h3 {
  font-weight: 700;
  text-shadow: 0 0 8px var(--color-theme-glow);
}

.main-content p,
.main-content span,
.main-content div {
  text-shadow: 0 0 2px var(--color-theme-glow);
}

/* Build Control */
/* Below the grid while building: folded incident chips only. Cancel Building sits in
   the fixed control bar, so the dock never has to be scrolled into view. */
.build-toolbar {
  display: flex;
  width: 100%;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  margin-top: 0.5rem;
  padding-top: 0.5rem;
}

.build-dock-incidents {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5rem;
  min-width: 0;
}

/* Folded incident surface: keeps the review path while building. */
.dock-fold {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  height: 2rem;
  padding: 0 0.7rem;
  border: 1px dashed color-mix(in srgb, var(--color-warning) 55%, transparent);
  border-radius: 999px;
  background: color-mix(in srgb, var(--color-warning) 8%, transparent);
  color: var(--color-warning);
  font-size: 0.7rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  transition:
    background 150ms ease,
    border-color 150ms ease;
}

.dock-fold:hover {
  border-color: var(--color-warning);
  background: color-mix(in srgb, var(--color-warning) 16%, transparent);
}

.dock-fold:focus-visible {
  outline: 2px solid var(--color-warning);
  outline-offset: 2px;
}

.build-mode-grid {
  transition: padding-right 0.2s ease-out;
}

@media (min-width: 1024px) {
  :global(body:has(.onboarding-card) .build-mode-grid) {
    padding-right: 26rem;
  }
}

.build-control {
  animation: subtlePulse 3s ease-in-out infinite;
}

@keyframes subtlePulse {
  0%,
  100% {
    opacity: 0.95;
  }
  50% {
    opacity: 1;
  }
}
</style>
