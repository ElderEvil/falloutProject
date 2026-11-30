<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { onClickOutside } from '@vueuse/core'
import { Icon } from '@iconify/vue'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/core/components/ui/tooltip'
import { Badge } from '@/core/components/ui/badge'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { useRoomStore } from '@/modules/rooms/stores/room'
import { hasRadioRoom } from '@/modules/rooms/models/room'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useIncidentStore } from '@/modules/combat/stores/incident'
import { IncidentType } from '@/modules/combat/models/incident'
import { handleStoreError } from '@/core/utils/errorHandler'
import { formatDuration } from '@/core/utils/time'
import RadioNewsWidget from '@/modules/radio-news/components/RadioNewsWidget.vue'

const vaultStore = useVaultStore()
const authStore = useAuthStore()
const incidentStore = useIncidentStore()
const roomStore = useRoomStore()

const isSuperuser = computed(() => authStore.user?.is_superuser ?? false)

const props = defineProps<{
  vaultId: string
}>()

const isPaused = computed(() => vaultStore.gameState?.is_paused ?? false)
const isLoading = computed(() => vaultStore.isLoading)
const isSpawningIncident = ref(false)
const showIncidentMenu = ref(false)
const incidentMenuRoot = ref<HTMLElement | null>(null)
const vaultHasRadioRoom = computed(() => hasRadioRoom(roomStore.rooms))

const vault = computed(() => vaultStore.loadedVaults[props.vaultId] ?? null)
const isSurvival = computed(() => vault.value?.vault_mode === 'survival')
const modeBadgeClass = computed(() =>
  isSurvival.value
    ? 'border-danger/60 bg-danger/10 text-danger'
    : 'border-theme-primary/40 bg-theme-primary/10 text-theme-primary'
)

const testIncidents = [
  { type: IncidentType.FIRE, label: 'Fire', icon: 'mdi:fire' },
  { type: IncidentType.RADROACH_INFESTATION, label: 'Radroach', icon: 'mdi:bug' },
  { type: IncidentType.MOLE_RAT_ATTACK, label: 'Mole Rat', icon: 'mdi:paw' },
  { type: IncidentType.RADSCORPION_ATTACK, label: 'Radscorpion', icon: 'mdi:spider' },
  { type: IncidentType.RAIDER_ATTACK, label: 'Raider', icon: 'mdi:robber' },
  { type: IncidentType.FERAL_GHOUL_ATTACK, label: 'Feral Ghoul', icon: 'mdi:biohazard' },
  { type: IncidentType.DEATHCLAW_ATTACK, label: 'Deathclaw', icon: 'mdi:axe-battle' },
]

const totalGameTime = computed(() => {
  if (vaultStore.gameState?.total_game_time) {
    return formatDuration(vaultStore.gameState.total_game_time)
  }
  return '0h 0m'
})

const togglePause = async () => {
  if (!authStore.token) return

  try {
    if (isPaused.value) {
      await vaultStore.resumeVault(props.vaultId)
    } else {
      await vaultStore.pauseVault(props.vaultId)
    }
  } catch (error) {
    handleStoreError(error, 'Failed to update vault pause state')
  }
}

const spawnIncident = async (type: IncidentType) => {
  if (!authStore.token || isSpawningIncident.value) return

  isSpawningIncident.value = true
  try {
    await incidentStore.spawnDebugIncident(props.vaultId, authStore.token, type)
    showIncidentMenu.value = false
  } catch (error) {
    handleStoreError(error, 'Failed to spawn incident')
  } finally {
    isSpawningIncident.value = false
  }
}

const initializeGameState = async () => {
  if (authStore.token) {
    try {
      await vaultStore.fetchGameState(props.vaultId)
    } catch (error) {
      handleStoreError(error, 'Failed to load game state')
    }
  }
}

const closeIncidentMenu = () => {
  showIncidentMenu.value = false
}

const handleIncidentMenuKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Escape' && showIncidentMenu.value) closeIncidentMenu()
}

onClickOutside(incidentMenuRoot, closeIncidentMenu)

onMounted(() => {
  window.addEventListener('keydown', handleIncidentMenuKeydown)
  void initializeGameState()
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleIncidentMenuKeydown)
})
</script>

<template>
  <div
    class="fixed bottom-4 left-1/2 z-50 flex w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 flex-nowrap items-center gap-2 overflow-x-auto rounded border border-theme-primary/30 bg-surface-warm/90 px-4 py-2 shadow-lg"
  >
    <!-- Vault Mode -->
    <div v-if="vault" class="flex shrink-0 items-center gap-2">
      <Badge variant="outline" class="badge-info gap-1.5 px-2.5" :class="modeBadgeClass">
        <Icon
          :icon="isSurvival ? 'mdi:skull-outline' : 'mdi:shield-check-outline'"
          class="h-3.5 w-3.5"
        />
        <span class="text-[0.65rem] font-bold tracking-[0.1em]">
          {{ isSurvival ? 'SURVIVAL' : 'STANDARD' }}
        </span>
      </Badge>
      <span v-if="isSurvival" class="text-xs font-semibold text-danger">
        Deaths are permanent
      </span>
    </div>

    <!-- Game Time -->
    <div class="hidden shrink-0 items-center gap-2 text-theme-primary sm:flex">
      <Icon icon="mdi:clock-outline" class="h-5 w-5" />
      <span class="font-mono text-sm">{{ totalGameTime }}</span>
    </div>

    <!-- Vault Radio Hour: inline tuner, and only while the vault owns a radio room. -->
    <RadioNewsWidget v-if="vaultHasRadioRoom" :vault-id="vaultId" inline />

    <div class="game-control-actions flex min-w-max flex-nowrap items-center gap-2">
      <div class="h-4 w-px shrink-0 bg-theme-primary/10" />
      <!-- Pause/Resume Button -->
      <TooltipProvider :delay-duration="200">
        <Tooltip>
          <TooltipTrigger as-child>
            <button
              @click="togglePause"
              :disabled="isLoading"
              class="flex shrink-0 items-center gap-2 rounded px-3 py-1 transition-all duration-200"
              :class="{
                'bg-warning/20 hover:bg-warning/30': !isPaused && !isLoading,
                'bg-success/20 hover:bg-success/30': isPaused && !isLoading,
                'bg-surface-raised cursor-not-allowed': isLoading,
              }"
            >
              <Icon v-if="!isPaused" icon="mdi:pause" class="h-4 w-4 text-white" />
              <Icon v-else icon="mdi:play" class="h-4 w-4 text-white" />
              <span class="text-sm font-semibold text-white">
                {{ isPaused ? 'Resume' : 'Pause' }}
              </span>
            </button>
          </TooltipTrigger>
          <TooltipContent>{{ isPaused ? 'Resume game' : 'Pause game' }}</TooltipContent>
        </Tooltip>
      </TooltipProvider>

      <!-- Paused Indicator -->
      <div
        v-if="isPaused"
        class="flex shrink-0 items-center gap-2 rounded border border-warning/50 bg-warning/20 px-3 py-1"
      >
        <div class="h-2 w-2 rounded-full bg-warning animate-pulse"></div>
        <span class="text-xs font-semibold text-warning">PAUSED</span>
      </div>

      <!-- Dev tooling stays folded: seven spawn buttons in the bar crowded out the
           clock, the tuner and the build control. -->
      <div
        v-if="isSuperuser"
        ref="incidentMenuRoot"
        class="admin-incident-controls relative flex shrink-0 items-center"
      >
        <button
          type="button"
          class="admin-incident-trigger flex shrink-0 items-center gap-1.5 rounded border border-danger/50 px-2 py-1 text-xs font-semibold text-white transition-colors hover:bg-danger/20"
          aria-haspopup="menu"
          :aria-expanded="showIncidentMenu"
          @click="showIncidentMenu = !showIncidentMenu"
        >
          <Icon icon="mdi:flask-outline" class="h-3.5 w-3.5" />
          <span class="hidden lg:inline">Test incidents</span>
          <Icon
            :icon="showIncidentMenu ? 'mdi:chevron-down' : 'mdi:chevron-up'"
            class="h-3.5 w-3.5"
          />
        </button>

        <div
          v-if="showIncidentMenu"
          role="menu"
          aria-label="Spawn a test incident"
          class="absolute bottom-full right-0 z-50 mb-2 w-44 rounded border border-danger/40 bg-surface-warm/95 p-1 shadow-lg backdrop-blur"
        >
          <button
            v-for="incident in testIncidents"
            :key="incident.type"
            type="button"
            role="menuitem"
            class="admin-incident-button flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs font-semibold text-white transition-colors hover:bg-danger/20 disabled:cursor-not-allowed disabled:opacity-50"
            :disabled="isLoading || isSpawningIncident"
            @click="spawnIncident(incident.type)"
          >
            <Icon :icon="incident.icon" class="h-3.5 w-3.5" />
            <span>{{ incident.label }}</span>
          </button>
        </div>
      </div>

      <!-- Right rail: the vault's own controls dock here, set apart from the
           game controls by a divider. -->
      <div v-if="$slots['actions-end']" class="flex shrink-0 items-center gap-2">
        <div class="h-4 w-px shrink-0 bg-theme-primary/10" />
        <slot name="actions-end" />
      </div>
    </div>
  </div>
</template>
