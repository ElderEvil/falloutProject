<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { onClickOutside, useMediaQuery } from '@vueuse/core'
import { Icon } from '@iconify/vue/offline'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/core/components/ui/tooltip'
import { Badge } from '@/core/components/ui/badge'
import { Button } from '@/core/components/ui/button'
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
const incidentMenu = ref<HTMLElement | null>(null)
const incidentTrigger = ref<InstanceType<typeof Button> | null>(null)
const dockToggleRef = ref<InstanceType<typeof Button> | null>(null)
const controlScroller = ref<HTMLElement | null>(null)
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
  { type: IncidentType.SYNTH_RAID, label: 'Synth', icon: 'mdi:robot' },
  { type: IncidentType.FERAL_GHOUL_ATTACK, label: 'Feral Ghoul', icon: 'mdi:biohazard' },
  { type: IncidentType.DEATHCLAW_ATTACK, label: 'Deathclaw', icon: 'mdi:axe-battle' },
]

const totalGameTime = computed(() => {
  if (vaultStore.gameState?.total_game_time) {
    return formatDuration(vaultStore.gameState.total_game_time)
  }
  return '0h 0m'
})

// Landscape phones have no room for a permanent control row: collapse it behind
// a summary dock and let the player expand it on demand.
const isShortViewport = useMediaQuery('(max-height: 620px)')
const dockOpen = ref(false)

// The summary's aria-label is the button's accessible name, so it has to carry the
// mode/time/paused values that are visible as children on short viewports.
const dockSummaryLabel = computed(() => {
  const state = [
    vault.value ? (isSurvival.value ? 'SURVIVAL' : 'STANDARD') : null,
    totalGameTime.value,
    isPaused.value ? 'PAUSED' : null,
  ]
    .filter(Boolean)
    .join(', ')
  return `${dockOpen.value ? 'Collapse' : 'Expand'} game controls: ${state}`
})

const togglePause = async () => {
  if (!authStore.token) return

  try {
    if (isPaused.value) {
      const token = authStore.token
      await vaultStore.resumeVault(props.vaultId, async () => {
        if (incidentStore.hasActiveIncidents)
          await incidentStore.fetchIncidents(props.vaultId, token)
      })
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
    closeIncidentMenu({ restoreFocus: true })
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

const triggerElement = (): HTMLElement | null =>
  (incidentTrigger.value?.$el as HTMLElement | undefined) ?? null

const incidentItems = (): HTMLElement[] => [
  ...(incidentMenu.value?.querySelectorAll<HTMLElement>('.admin-incident-button') ?? []),
]

const closeIncidentMenu = (options: { restoreFocus?: boolean } = {}) => {
  if (!showIncidentMenu.value) return
  showIncidentMenu.value = false
  if (options.restoreFocus) triggerElement()?.focus()
}

// Collapsing the dock hides the control row with `v-show` — it has to stay
// mounted so the radio keeps playing — so whatever control had focus goes with
// it. An open incident popup must not outlive its trigger either. Either way,
// focus lands on the summary that replaced the row.
watch([isShortViewport, dockOpen], () => {
  if (!isShortViewport.value || dockOpen.value) return
  const active = document.activeElement
  const hidesFocus =
    (incidentMenu.value?.contains(active) ?? false) ||
    (controlScroller.value?.contains(active) ?? false)
  closeIncidentMenu()
  if (!hidesFocus) return
  void nextTick(() => {
    const toggle = dockToggleRef.value?.$el as HTMLElement | undefined
    // The summary only exists while the viewport is short; if it grew instead,
    // the row is visible again and the control that had focus can take it back.
    const fallback = active instanceof HTMLElement ? active : null
    const target = toggle ?? fallback
    target?.focus()
  })
})

// Opening moves focus into the list, per the menu-button interaction contract;
// closing with Escape or after a spawn returns it to the trigger.
const toggleIncidentMenu = async () => {
  showIncidentMenu.value = !showIncidentMenu.value
  if (!showIncidentMenu.value) return
  await nextTick()
  incidentItems()[0]?.focus()
}

const handleIncidentMenuKeydown = (event: KeyboardEvent) => {
  const items = incidentItems()
  if (items.length === 0) return

  const focusAt = (index: number) => {
    event.preventDefault()
    items[(index + items.length) % items.length]?.focus()
  }

  const current = items.indexOf(document.activeElement as HTMLElement)
  switch (event.key) {
    case 'ArrowDown':
      focusAt(current + 1)
      break
    case 'ArrowUp':
      focusAt(current - 1)
      break
    case 'Home':
      focusAt(0)
      break
    case 'End':
      focusAt(items.length - 1)
      break
    case 'Escape':
      event.preventDefault()
      closeIncidentMenu({ restoreFocus: true })
      break
    case 'Tab':
      closeIncidentMenu()
      break
  }
}

// Any other control in the bar dismisses the list, so it never hangs over the bar.
const handleRootClick = (event: MouseEvent) => {
  if (!showIncidentMenu.value) return
  const target = event.target as Node | null
  if (!target) return
  if (incidentMenu.value?.contains(target) || triggerElement()?.contains(target)) return
  closeIncidentMenu()
}

// Escape has to work from the trigger too, so it lives on the window rather than
// only on the list.
const handleGlobalKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Escape' && showIncidentMenu.value) closeIncidentMenu({ restoreFocus: true })
}

onClickOutside(incidentMenuRoot, () => closeIncidentMenu())

onMounted(() => {
  window.addEventListener('keydown', handleGlobalKeydown)
  void initializeGameState()
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleGlobalKeydown)
})
</script>

<template>
  <div
    ref="incidentMenuRoot"
    class="fixed bottom-4 left-1/2 z-50 w-max max-w-[calc(100vw-2rem)] -translate-x-1/2 rounded border border-theme-primary/30 bg-surface-warm/90 shadow-lg"
    @click="handleRootClick"
  >
    <!-- Short viewports get a summary dock; the full control row expands below it. -->
    <Button
      v-if="isShortViewport"
      ref="dockToggleRef"
      variant="ghost"
      size="sm"
      type="button"
      class="flex w-full items-center justify-between gap-3 rounded px-3 py-1.5 text-theme-primary"
      :aria-expanded="dockOpen"
      :aria-label="dockSummaryLabel"
      @click="dockOpen = !dockOpen"
    >
      <span class="flex min-w-0 items-center gap-2">
        <Badge
          v-if="vault"
          variant="outline"
          class="badge-info shrink-0 gap-1.5 px-2"
          :class="modeBadgeClass"
        >
          <Icon
            :icon="isSurvival ? 'mdi:skull-outline' : 'mdi:shield-check-outline'"
            class="h-3.5 w-3.5"
          />
          <span class="text-[0.65rem] font-bold tracking-[0.1em]">
            {{ isSurvival ? 'SURVIVAL' : 'STANDARD' }}
          </span>
        </Badge>
        <Icon icon="mdi:clock-outline" class="h-4 w-4 shrink-0" />
        <span class="font-mono text-xs">{{ totalGameTime }}</span>
        <span v-if="isPaused" class="text-xs font-semibold text-warning">PAUSED</span>
      </span>
      <Icon :icon="dockOpen ? 'mdi:chevron-down' : 'mdi:chevron-up'" class="h-5 w-5 shrink-0" />
    </Button>

    <!-- The bar scrolls horizontally; the incident popup deliberately does not
         live in here, or the scroller's computed vertical overflow clips it. -->
    <div
      ref="controlScroller"
      v-show="!isShortViewport || dockOpen"
      class="game-control-scroller flex flex-nowrap items-center gap-2 overflow-x-auto px-2 py-2 sm:px-4"
    >
      <!-- Vault Mode -->
      <div v-if="vault && !isShortViewport" class="flex shrink-0 items-center gap-2">
        <Badge variant="outline" class="badge-info gap-1.5 px-2.5" :class="modeBadgeClass">
          <Icon
            :icon="isSurvival ? 'mdi:skull-outline' : 'mdi:shield-check-outline'"
            class="h-3.5 w-3.5"
          />
          <span class="sr-only text-[0.65rem] font-bold tracking-[0.1em] sm:not-sr-only">
            {{ isSurvival ? 'SURVIVAL' : 'STANDARD' }}
          </span>
        </Badge>
        <span v-if="isSurvival" class="sr-only text-xs font-semibold text-danger sm:not-sr-only">
          Deaths are permanent
        </span>
      </div>

      <!-- Game Time -->
      <div
        v-if="!isShortViewport"
        class="hidden shrink-0 items-center gap-2 text-theme-primary sm:flex"
      >
        <Icon icon="mdi:clock-outline" class="h-5 w-5" />
        <span class="font-mono text-sm">{{ totalGameTime }}</span>
      </div>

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

        <!-- Paused Indicator; the short-viewport summary row already says it. -->
        <div
          v-if="isPaused && !isShortViewport"
          class="hidden shrink-0 items-center gap-2 rounded border border-warning/50 bg-warning/20 px-3 py-1 sm:flex"
        >
          <div class="h-2 w-2 rounded-full bg-warning animate-pulse"></div>
          <span class="text-xs font-semibold text-warning">PAUSED</span>
        </div>

        <!-- Dev tooling stays folded: seven spawn buttons in the bar crowded out the
           clock, the tuner and the build control. -->
        <div v-if="isSuperuser" class="admin-incident-controls flex shrink-0 items-center">
          <Button
            ref="incidentTrigger"
            variant="outline"
            size="xs"
            type="button"
            class="admin-incident-trigger shrink-0 gap-1.5 border-danger/50 text-xs font-semibold text-white hover:bg-danger/20"
            aria-label="Test incidents"
            aria-haspopup="menu"
            :aria-expanded="showIncidentMenu"
            @click="toggleIncidentMenu"
          >
            <Icon icon="mdi:flask-outline" class="h-3.5 w-3.5" />
            <span class="hidden lg:inline">Test incidents</span>
            <Icon
              :icon="showIncidentMenu ? 'mdi:chevron-down' : 'mdi:chevron-up'"
              class="h-3.5 w-3.5"
            />
          </Button>
        </div>

        <!-- Right rail: the vault's own controls dock here, set apart from the
           game controls by a divider. -->
        <div v-if="$slots['actions-end']" class="flex shrink-0 items-center gap-2">
          <div class="h-4 w-px shrink-0 bg-theme-primary/10" />
          <slot name="actions-end" />
        </div>

        <RadioNewsWidget
          v-if="vaultHasRadioRoom"
          :vault-id="vaultId"
          panel-host="#radio-news-host"
        />
      </div>
    </div>

    <!-- The radio card opens above its button, outside the scroller that would clip it. -->
    <div
      v-if="vaultHasRadioRoom"
      id="radio-news-host"
      class="absolute bottom-full right-0 mb-2 w-full sm:w-80"
    />

    <div
      v-if="showIncidentMenu"
      ref="incidentMenu"
      role="menu"
      aria-label="Spawn a test incident"
      class="absolute bottom-full right-4 z-50 mb-2 w-44 rounded border border-danger/40 bg-surface-warm/95 p-1 shadow-lg backdrop-blur"
      @keydown="handleIncidentMenuKeydown"
    >
      <Button
        v-for="incident in testIncidents"
        :key="incident.type"
        variant="ghost"
        size="xs"
        type="button"
        role="menuitem"
        class="admin-incident-button w-full justify-start gap-2 text-xs font-semibold text-white hover:bg-danger/20"
        :disabled="isLoading || isSpawningIncident"
        @click="spawnIncident(incident.type)"
      >
        <Icon :icon="incident.icon" class="h-3.5 w-3.5" />
        <span>{{ incident.label }}</span>
      </Button>
    </div>
  </div>
</template>
