<script setup lang="ts">
import { notifyErrorOnce } from '@/core/utils/errorHandler'

import { ref, computed, onMounted, onUnmounted, watch } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { chatApi } from '@/modules/chat/api/chat'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useEmailVerificationResend } from '@/modules/auth/composables/useEmailVerificationResend'
import { useProfileStore } from '@/modules/profile/stores/profile'
import { useChatWebSocket } from '@/core/composables/useWebSocket'
import { getErrorMessage } from '@/core/types/utils'
import DwellerPortrait from '@/modules/dwellers/components/DwellerPortrait.vue'
import type { ActionSuggestion, ChatMessageDisplay } from '../models/chat'
import { useAudioRecorder } from '../composables/useAudioRecorder'
import { useChatMessages } from '../composables/useChatMessages'
import { useChatAudio } from '../composables/useChatAudio'
import { useTypingIndicator } from '../composables/useTypingIndicator'
import { useChatActions } from '../composables/useChatActions'
import { useSound } from '@/core/composables/useSound'
import { useMapStore } from '@/modules/map/stores/map'
import { useDwellerDeathStore } from '@/modules/dwellers/stores/dwellerDeath'
import type { MapPlaceLink } from '@/modules/dwellers/models/dweller'
import { canUseRadaway } from '@/modules/dwellers/models/dweller'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import { getVaultRoster } from '@/modules/dwellers/composables/useVaultRoster'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { useSendToWasteland } from '@/modules/exploration/composables/useSendToWasteland'
import { formatHeading } from '@/modules/map/utils/bearing'
import { formatShortDate } from '@/core/utils/format'
import ExplorationDurationModal from '@/modules/exploration/components/ExplorationDurationModal.vue'
import ChatMessageList from './ChatMessageList.vue'
import { Button } from '@/core/components/ui/button'
import { Input } from '@/core/components/ui/input'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/core/components/ui/tooltip'

const props = withDefaults(
  defineProps<{
    dwellerId: string
    dwellerName: string
    modalTitle?: string
    username: string
    dwellerAvatar?: string
    vaultId?: string | null
    dwellerStatus?: string
    roomName?: string | null
    dwellerCanExplore?: boolean
    isDead?: boolean
    isPermanentlyDead?: boolean
  }>(),
  { dwellerCanExplore: true, isDead: false, isPermanentlyDead: false }
)

const authStore = useAuthStore()
const profileStore = useProfileStore()
const mapStore = useMapStore()
const dwellerDeathStore = useDwellerDeathStore()

// The backend rejects sends from a dead dweller (HTTP 400); the composer must
// stay readable but unsendable until the Overseer revives them. `locallyRevived`
// flips the chat live after a successful revive without waiting for a refetch.
const locallyRevived = ref(false)
const isReviving = ref(false)
const isDead = computed(() => props.isDead && !locallyRevived.value)
const canRevive = computed(() => isDead.value && !props.isPermanentlyDead)

watch(
  () => props.isDead,
  () => {
    locallyRevived.value = false
  }
)
const vaultStore = useVaultStore()
const { filter: dwellerStore, management: dwellerManagementStore } = useDwellerStore()

// Chat's own send-wasteland session: the shared flow owns the modal state, the
// server heading suggestion, and the departure dispatch.
const sendWasteland = useSendToWasteland(() => props.vaultId ?? null)

const chatVault = computed(() => (props.vaultId ? vaultStore.loadedVaults[props.vaultId] : null))
const chatMaxStimpaks = computed(() => chatVault.value?.stimpack ?? 0)
const chatMaxRadaways = computed(() => chatVault.value?.radaway ?? 0)
const chatDweller = computed(() => dwellerStore.detailedDwellers[props.dwellerId] ?? null)
const chatAllowRadaway = computed(() => canUseRadaway(chatDweller.value))

const isSendingAudio = ref(false)
const audioMode = ref(false)
const {
  status: resendStatus,
  label: resendLabel,
  resend: resendVerification,
} = useEmailVerificationResend()

const showVoiceVerificationReminder = computed(
  () => audioMode.value && !isDead.value && authStore.user?.email_verified === false
)

const userAvatarUrl = computed(() => profileStore.profile?.avatar_url ?? undefined)
const dwellerActivity = computed(() => {
  if (props.dwellerStatus === 'exploring') return 'EXPLORING'
  if (props.dwellerStatus === 'questing') return 'ON QUEST'
  if (props.roomName) {
    const activity =
      props.dwellerStatus === 'working' ? 'ON DUTY' : props.dwellerStatus?.toUpperCase()
    return `${activity ?? 'ON DUTY'} · ${props.roomName.toUpperCase()}`
  }
  return props.dwellerStatus && props.dwellerStatus !== 'idle'
    ? props.dwellerStatus.toUpperCase()
    : 'AVAILABLE'
})

// Quota exceeded state
const isQuotaExceeded = computed(() => profileStore.quotaExceeded)
const resetDate = computed(() => {
  const resetDateStr = profileStore.aiUsageStats?.reset_date || ''
  if (!resetDateStr) return 'soon'
  return formatShortDate(resetDateStr)
})

const chatBudgetSummary = computed(() => {
  const stats = profileStore.aiUsageStats
  if (!stats || stats.quota_exceeded || typeof stats.quota_remaining !== 'number') return null
  return `${stats.quota_remaining.toLocaleString()} tokens remaining`
})

const placeLinks = computed(() =>
  mapStore.locations
    .filter((location) =>
      location.dwellers?.some((dweller) => dweller.dweller_id === props.dwellerId)
    )
    .map((location): MapPlaceLink => ({ name: location.name, locationId: location.id }))
)

const {
  recordingDuration,
  isRecording,
  startRecording,
  stopRecording,
  cancelRecording,
  formatDuration,
} = useAudioRecorder()

const userId = computed(() => authStore.user?.id || '')
const chatWs = useChatWebSocket(userId.value, props.dwellerId, () => authStore.token)

// Admin-only diagnostics: toggle requests the opt-in payload and shows the panel.
const isSuperuser = computed(() => authStore.user?.is_superuser ?? false)
const showDebug = ref(false)
const captureDebug = computed(() => isSuperuser.value && showDebug.value)

const {
  messages,
  userMessage,
  chatMessages,
  chatInputRef,
  isTyping,
  userAvatar,
  dwellerAvatarUrl,
  canSend,
  latestActionSuggestionIndex,
  pending,
  loadingHistory,
  isNearBottom,
  jumpToLatest,
  search,
  cursor,
  matches,
  activeMatch,
  stepMatch,
  handleMessagesScroll,
  appendDwellerResponse,
  loadChatHistory,
  sendMessage,
  retryMessage,
  dismissAction,
  getHappinessColor,
  getHappinessIcon,
} = useChatMessages({
  dwellerId: props.dwellerId,
  dwellerAvatar: props.dwellerAvatar,
  token: authStore.token,
  userImageUrl: userAvatarUrl,
  chatWs,
  debugEnabled: captureDebug,
})

const searchInput = ref<InstanceType<typeof Input> | null>(null)
watch(
  () => search.value !== null,
  (open) => {
    if (open) searchInput.value?.$el.focus()
  },
  { flush: 'post' }
)
function onSearchEnter(event: KeyboardEvent) {
  if (!(event.target instanceof HTMLInputElement) || event.isComposing) return
  event.preventDefault()
  stepMatch(event.shiftKey ? -1 : 1)
}
function toggleSearch() {
  search.value = search.value === null ? '' : null
  if (search.value === null) chatInputRef.value?.focus()
}

const player = useChatAudio()
const { playSound } = useSound()

const { handleTyping } = useTypingIndicator(chatWs)

const conversationStarters = computed(() => {
  if (messages.value.length || isDead.value || isQuotaExceeded.value) return []
  const prompts = placeLinks.value.map(({ name }) => `What can you tell me about ${name}?`)
  prompts.push(
    props.roomName ? `How are things in the ${props.roomName}?` : 'How are you doing today?',
    'What have you heard around the vault?',
    'What would you like to do next?'
  )
  return prompts.slice(0, 3)
})
const prefillConversationStarter = (message: string) => {
  userMessage.value = message
  chatInputRef.value?.focus()
}

// shadcn Input is a component; unwrap its root <input> for the composable's
// element ref (focus + key-stroke target).
const setChatInputRef = (el: unknown) => {
  chatInputRef.value =
    (el as { $el?: HTMLInputElement } | null)?.$el ?? (el as HTMLInputElement | null)
}

const { isPerformingAction, handleActionConfirm, refreshAfterChat } = useChatActions({
  dwellerId: props.dwellerId,
  dwellerName: props.dwellerName,
  messages,
  vaultId: props.vaultId,
  sendWasteland,
})

// The chat's departure keeps the instant path's guard: the dweller is released
// from their room before dispatch. It runs at modal-confirm time so cancelling
// the modal never strands a worker without a room, and a failed or duplicate
// dispatch restores the dweller to the room they were released from.
const restoreDwellerRoom = async (roomId: string | null) => {
  if (!roomId || !authStore.token) return
  try {
    await dwellerManagementStore.assignDwellerToRoom(props.dwellerId, roomId)
  } catch {
    // Best-effort rollback; the send failure is already surfaced to the user.
  }
}

const handleChatSendConfirm = async (payload: {
  duration: number
  stimpaks: number
  radaways: number
}): Promise<boolean> => {
  // Duplicate-dispatch guard: a second confirm while the first send is still in
  // flight must not release the room again.
  if (sendWasteland.isSending.value) return false

  // The roster list carries room_id; the full detail shape exposes room only.
  const dweller = getVaultRoster().find((d) => d.id === props.dwellerId)
  const originalRoomId = dweller?.room_id ?? null
  let releasedRoom = false

  try {
    if (originalRoomId && props.vaultId && authStore.token) {
      await dwellerManagementStore.unassignDwellerFromRoom(props.dwellerId)
      releasedRoom = true
    }
    // The store refreshes both dweller projections after a successful send.
    const sent = await sendWasteland.confirm(payload)
    // A superseded request may already have dispatched the dweller.
    if (sent === null) return false
    if (!sent) {
      if (releasedRoom) await restoreDwellerRoom(originalRoomId)
      return false
    }
    dismissAction(latestActionSuggestionIndex.value)
    return true
  } catch (error) {
    if (releasedRoom) await restoreDwellerRoom(originalRoomId)
    notifyErrorOnce(error, 'Failed to send dweller to wasteland')
    return false
  }
}

const handleSendMessage = async () => {
  if (isDead.value) return
  await sendMessage()
  refreshAfterChat()
}

const handleRetryMessage = (index: number) => {
  if (isDead.value) return
  retryMessage(index)
}

// Reuses the dwellers' revive flow (which owns the success/failure toasts);
// flipping local state re-enables the composer without a page reload.
const handleRevive = async () => {
  if (isReviving.value || !canRevive.value || !authStore.token) return
  isReviving.value = true
  try {
    const result = await dwellerDeathStore.reviveDweller(props.dwellerId)
    if (result) locallyRevived.value = true
  } finally {
    isReviving.value = false
  }
}

// Register WebSocket event handlers during setup
chatWs.on('typing', (msg: any) => {
  if (msg.sender === 'dweller') {
    isTyping.value = msg.is_typing
  }
})

chatWs.on('happiness_update', (msg: any) => {
  if (msg.happiness_impact && msg.message_id) {
    const messageIndex = messages.value.findIndex((m) => m.messageId === msg.message_id)
    if (messageIndex !== -1) {
      messages.value[messageIndex] = {
        ...messages.value[messageIndex],
        happinessImpact: msg.happiness_impact,
      }
    }
  }
})

chatWs.on('action_suggestion', (msg: any) => {
  if (msg.message_id && msg.action_suggestion) {
    const messageIndex = messages.value.findIndex((m) => m.messageId === msg.message_id)
    if (messageIndex !== -1) {
      messages.value[messageIndex] = {
        ...messages.value[messageIndex],
        actionSuggestion: msg.action_suggestion,
      }
    }
  }
})

// Reactively connect/disconnect WebSocket when userId changes
watch(
  userId,
  (id) => {
    if (id) {
      chatWs.connect()
    } else {
      chatWs.disconnect()
    }
  },
  { immediate: true }
)

const startingRecording = ref(false)
async function recordVoice() {
  player.stopAudio()
  startingRecording.value = true
  try {
    await startRecording()
  } finally {
    startingRecording.value = false
  }
}

const sendAudioMessage = async () => {
  let placeholderMessage: ChatMessageDisplay | undefined
  try {
    isSendingAudio.value = true
    const audioBlob = await stopRecording()

    placeholderMessage = {
      type: 'user',
      content: '[Transcribing audio...]',
      timestamp: new Date(),
    }
    messages.value.push(placeholderMessage)

    const response = await chatApi.sendVoiceMessage(props.dwellerId, audioBlob, {
      returnAudio: false,
    })

    const index = messages.value.indexOf(placeholderMessage)
    if (index !== -1)
      messages.value[index] = {
        ...placeholderMessage,
        content: response.transcription,
        audioUrl: response.user_audio_url ?? undefined,
      }

    appendDwellerResponse(response)

    if (response.dweller_audio_url) {
      void player.playAudio(response.dweller_audio_url)
    }

    refreshAfterChat()
  } catch (error: unknown) {
    const placeholderIndex = placeholderMessage ? messages.value.indexOf(placeholderMessage) : -1
    if (placeholderIndex !== -1) messages.value.splice(placeholderIndex, 1)
    const message = getErrorMessage(error, 'Unable to send audio message')
    notifyErrorOnce(error, `Failed to send audio: ${message}`)
  } finally {
    isSendingAudio.value = false
  }
}

onMounted(() => {
  loadChatHistory()
  if (props.vaultId && authStore.token) {
    void mapStore.fetchMap(props.vaultId)
  }
  if (!profileStore.hasProfile) {
    profileStore.fetchProfile().catch(() => {
      // Already reported by the store (handleStoreError); chat falls back to the icon avatar.
    })
  }
  if (!profileStore.aiUsageStats) {
    profileStore.fetchAIUsage().catch(() => {
      // Chat remains usable when the optional budget readout is unavailable.
    })
  }
})

onUnmounted(() => {
  if (chatWs) {
    chatWs.disconnect()
  }
})
</script>

<template>
  <div class="chat-container" :class="{ 'chat-embedded': modalTitle }">
    <div class="chat-texture"></div>
    <div class="chat-identity-header max-sm:gap-1">
      <div class="identity-avatar">
        <DwellerPortrait
          :thumbnail-url="dwellerAvatarUrl"
          :alt="dwellerName"
          image-class="header-avatar-image"
          fallback-class="header-avatar-icon"
        />
      </div>
      <div class="identity-info">
        <span class="identity-name truncate">{{ modalTitle || dwellerName }}</span>
        <span class="identity-status truncate">{{ dwellerActivity }}</span>
      </div>
      <div class="ml-auto flex shrink-0 items-center gap-2 max-sm:gap-0">
        <TooltipProvider :delay-duration="200">
          <RouterLink
            v-if="chatBudgetSummary"
            class="chat-budget-status flex h-11 min-w-11 items-center justify-center gap-1 text-xs text-theme-primary/80 hover:underline"
            to="/profile"
            :aria-label="`Usage details, ${chatBudgetSummary}`"
          >
            <Icon icon="mdi:robot-outline" class="size-5" />
            <span class="max-sm:sr-only">{{ chatBudgetSummary }}</span>
          </RouterLink>
          <Tooltip v-if="messages.length">
            <TooltipTrigger as-child>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Search conversation"
                :aria-expanded="search !== null"
                @click="toggleSearch"
              >
                <Icon icon="mdi:magnify" class="size-5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Search conversation</TooltipContent>
          </Tooltip>
          <Tooltip v-if="isSuperuser">
            <TooltipTrigger as-child>
              <Button
                :variant="captureDebug ? 'default' : 'ghost'"
                class="h-11 min-w-11 px-2"
                aria-label="Chat diagnostics"
                :aria-pressed="captureDebug"
                @click="showDebug = !showDebug"
              >
                <Icon icon="mdi:bug-outline" /><span class="max-sm:sr-only">Debug</span>
              </Button>
            </TooltipTrigger>
            <TooltipContent>Capture diagnostics for new text replies</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>
    </div>

    <div
      v-if="search !== null"
      role="search"
      class="flex items-center gap-1 border-b border-theme-primary/20 bg-surface-sunken px-3 py-1"
      @keydown.esc.stop.prevent="toggleSearch"
      @keydown.enter="onSearchEnter"
    >
      <Input
        v-model="search"
        ref="searchInput"
        type="search"
        aria-label="Find in loaded messages"
        placeholder="Find in loaded messages…"
        class="min-w-0 flex-1"
      />
      <span v-if="search.trim()" class="px-1 text-xs tabular-nums" role="status">{{
        matches.length ? cursor + 1 + ' / ' + matches.length : 'No matches'
      }}</span>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Previous match"
        :disabled="matches.length < 2"
        @click="stepMatch(-1)"
        ><Icon icon="mdi:chevron-up"
      /></Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Next match"
        :disabled="matches.length < 2"
        @click="stepMatch(1)"
        ><Icon icon="mdi:chevron-down"
      /></Button>
      <Button variant="ghost" size="icon" aria-label="Close search" @click="toggleSearch"
        ><Icon icon="mdi:close"
      /></Button>
    </div>
    <div ref="chatMessages" class="chat-messages" @scroll="handleMessagesScroll">
      <p v-if="loadingHistory" role="status" class="py-6 text-center text-sm text-theme-primary/80">
        Loading conversation…
      </p>
      <div
        v-else-if="conversationStarters.length"
        class="chat-starters flex min-h-full flex-col items-center justify-center gap-3"
        aria-label="Conversation starters"
      >
        <div
          class="flex items-center gap-3 text-xs font-bold tracking-[.16em] text-theme-primary/80"
        >
          <span class="h-px w-8 bg-theme-primary/40"></span>
          VAULT INTERCOM
          <span class="h-px w-8 bg-theme-primary/40"></span>
        </div>
        <DwellerPortrait
          v-if="dwellerAvatarUrl"
          :thumbnail-url="dwellerAvatarUrl"
          :alt="dwellerName"
          image-class="intercom-portrait"
          :zoom="false"
        />
        <div class="flex flex-wrap justify-center gap-2">
          <Button
            v-for="starter in conversationStarters"
            :key="starter"
            type="button"
            variant="ghost"
            class="conversation-starter h-auto min-h-11 max-w-full whitespace-normal border border-theme-primary/35 bg-theme-primary/5 px-2.5 py-1.5 text-left text-xs text-theme-primary transition-colors hover:bg-theme-primary/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-theme-primary"
            @click="prefillConversationStarter(starter)"
          >
            {{ starter }}
          </Button>
        </div>
      </div>
      <ChatMessageList
        :active-match="activeMatch"
        :show-debug="captureDebug"
        :messages="messages"
        :vault-id="vaultId"
        :place-links="placeLinks"
        :dweller-name="dwellerName"
        :username="username"
        :dweller-avatar-url="dwellerAvatarUrl"
        :user-avatar-url="userAvatar"
        :is-typing="isTyping && messages.at(-1)?.type !== 'dweller'"
        :player="player"
        :latest-action-suggestion-index="latestActionSuggestionIndex"
        :is-performing-action="isPerformingAction"
        :dweller-can-explore="dwellerCanExplore"
        :get-happiness-color="getHappinessColor"
        :get-happiness-icon="getHappinessIcon"
        @confirm-action="handleActionConfirm"
        @dismiss-action="dismissAction"
        @retry-message="handleRetryMessage"
      />
    </div>

    <div v-if="!isNearBottom" class="relative z-10 flex justify-center">
      <Button
        size="sm"
        variant="outline"
        class="absolute bottom-2 bg-surface-sunken"
        @click="jumpToLatest"
        ><Icon icon="mdi:arrow-down" />Jump to latest</Button
      >
    </div>
    <div
      v-if="showVoiceVerificationReminder"
      class="voice-verification-reminder flex flex-wrap items-center justify-between gap-2 border-t border-theme-primary/15 bg-surface-sunken px-4 py-2 text-xs text-theme-primary/80"
      role="status"
    >
      <span class="flex items-center gap-1.5">
        <Icon icon="mdi:email-alert-outline" class="h-4 w-4 shrink-0" />
        Voice chat uses AI credits — verify your email to keep it available.
      </span>
      <span v-if="resendStatus === 'sent'" class="font-bold text-theme-primary">EMAIL SENT</span>
      <Button
        v-else
        variant="outline"
        size="xs"
        class="border-theme-primary/40 text-theme-primary hover:bg-theme-primary/10"
        :disabled="resendStatus === 'sending'"
        @click="resendVerification"
      >
        {{ resendLabel }}
      </Button>
    </div>

    <div v-if="isDead" class="flex flex-col gap-2 border-t border-theme-glow bg-black/80 p-4">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <p class="dead-notice flex items-center gap-1.5 text-xs text-theme-primary/70">
          <Icon icon="mdi:heart-broken" class="h-4 w-4" />
          The dead cannot reply — revive to continue
        </p>
        <Button
          v-if="canRevive"
          variant="default"
          size="sm"
          class="dead-revive-btn"
          :disabled="isReviving"
          @click="handleRevive"
        >
          <Icon
            :icon="isReviving ? 'mdi:loading' : 'mdi:heart-pulse'"
            class="h-4 w-4"
            :class="{ 'animate-spin': isReviving }"
          />
          Revive
        </Button>
        <span v-else class="text-xs uppercase tracking-wider text-theme-primary/50">
          Permanently dead
        </span>
      </div>
      <div class="flex items-center gap-2">
        <span class="terminal-prompt">&gt;</span>
        <Input
          v-model="userMessage"
          class="chat-input-field"
          placeholder="The dead cannot reply"
          disabled
        />
        <Button variant="ghost" class="chat-send-btn h-auto" disabled aria-label="Send message">
          <Icon icon="mdi:send" class="h-5 w-5" />
        </Button>
      </div>
    </div>

    <div v-else-if="isQuotaExceeded" class="chat-input quota-exceeded">
      <div class="quota-blocked-message">
        <Icon icon="mdi:alert-circle" class="quota-icon" />
        <div class="quota-text">
          <span class="quota-title">Monthly quota exceeded</span>
          <span class="quota-reset">Resets on {{ resetDate }}</span>
        </div>
        <RouterLink to="/profile" class="quota-profile-btn">View Profile</RouterLink>
      </div>
    </div>

    <div v-else>
      <p
        v-if="captureDebug && !messages.some((message) => message.debug)"
        class="bg-surface-sunken px-3 py-1 text-center text-xs text-theme-primary/80"
        role="status"
      >
        Debug on · New text replies will show details in this session.
      </p>
      <div class="chat-input">
        <TooltipProvider :delay-duration="200">
          <Tooltip>
            <TooltipTrigger as-child>
              <Button
                variant="ghost"
                :disabled="
                  loadingHistory || pending || startingRecording || isRecording || isSendingAudio
                "
                class="mode-toggle-btn h-auto"
                :aria-label="audioMode ? 'Switch to text input' : 'Switch to voice input'"
                @click="audioMode = !audioMode"
              >
                <Icon :icon="audioMode ? 'mdi:keyboard' : 'mdi:microphone'" class="h-5 w-5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{{ audioMode ? 'Switch to text' : 'Switch to voice' }}</TooltipContent>
          </Tooltip>
          <template v-if="!audioMode">
            <span class="terminal-prompt">&gt;</span>
            <!-- @vue-ignore -->
            <Input
              :ref="setChatInputRef"
              v-model="userMessage"
              class="chat-input-field"
              aria-label="Message"
              :placeholder="`Message ${dwellerName}…`"
              @input="handleTyping"
              @beforeinput="playSound('typeKey')"
            />
            <Button
              variant="ghost"
              class="chat-send-btn h-auto"
              :class="{ disabled: !canSend }"
              :disabled="!canSend"
              aria-label="Send message"
              @click="handleSendMessage"
            >
              <Icon icon="mdi:send" class="h-5 w-5" />
            </Button>
          </template>
          <template v-else>
            <div v-if="isRecording" class="recording-indicator">
              <span class="recording-dot"></span>
              Recording: {{ formatDuration(recordingDuration) }}
            </div>
            <div v-else-if="isSendingAudio" class="processing-indicator">
              <Icon icon="mdi:loading" class="spinning h-5 w-5" />
              Processing audio...
            </div>
            <div v-else class="ready-indicator">
              <Icon icon="mdi:microphone" class="h-5 w-5" />
              Ready to record
            </div>
            <Tooltip v-if="!isRecording">
              <TooltipTrigger as-child>
                <Button
                  variant="ghost"
                  class="record-btn h-auto"
                  aria-label="Start recording"
                  :disabled="startingRecording || isSendingAudio"
                  @click="recordVoice"
                >
                  <Icon icon="mdi:microphone" class="h-6 w-6" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Start recording</TooltipContent>
            </Tooltip>
            <template v-else>
              <Tooltip>
                <TooltipTrigger as-child>
                  <Button
                    variant="ghost"
                    class="cancel-btn h-auto"
                    aria-label="Cancel recording"
                    @click="cancelRecording"
                  >
                    <Icon icon="mdi:close" class="h-5 w-5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Cancel recording</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger as-child>
                  <Button
                    variant="ghost"
                    class="send-audio-btn h-auto"
                    aria-label="Send recording"
                    @click="sendAudioMessage"
                  >
                    <Icon icon="mdi:send" class="h-5 w-5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Send recording</TooltipContent>
              </Tooltip>
            </template>
          </template>
        </TooltipProvider>
      </div>
    </div>

    <ExplorationDurationModal
      :show="sendWasteland.showModal.value"
      :dweller-name="`${sendWasteland.pendingDweller.value?.firstName ?? ''} ${sendWasteland.pendingDweller.value?.lastName ?? ''}`"
      :max-stimpaks="chatMaxStimpaks"
      :max-radaways="chatMaxRadaways"
      :allow-radaway="chatAllowRadaway"
      :heading="
        sendWasteland.headingDegrees.value !== null
          ? formatHeading(sendWasteland.headingDegrees.value)
          : null
      "
      :heading-degrees="sendWasteland.headingDegrees.value"
      :can-reroll="true"
      :is-suggesting-heading="sendWasteland.isSuggestingHeading.value"
      :initial-duration="sendWasteland.pendingPrefill.value?.duration"
      :initial-stimpaks="sendWasteland.pendingPrefill.value?.stimpaks"
      :initial-radaways="sendWasteland.pendingPrefill.value?.radaways"
      @confirm="handleChatSendConfirm"
      @cancel="sendWasteland.cancel"
      @reroll="sendWasteland.reroll"
      @select-heading="sendWasteland.setHeading"
    />
  </div>
</template>

<style src="./DwellerChat.css"></style>
