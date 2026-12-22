<script setup lang="ts">
import { useToast } from '@/core/composables/useToast'
import { Icon } from '@iconify/vue/offline'
import type { useChatAudio } from '../composables/useChatAudio'
import ChatVoiceClip from './ChatVoiceClip.vue'
import ChatDebugPanel from './ChatDebugPanel.vue'
import LoadingInline from '@/core/components/common/LoadingInline.vue'
import { Button } from '@/core/components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/core/components/ui/tooltip'
import DwellerPortrait from '@/modules/dwellers/components/DwellerPortrait.vue'
import DwellerPlacesBadge from '@/modules/dwellers/components/DwellerPlacesBadge.vue'
import type { ActionSuggestion, ChatMessageDisplay, MapDiscovery } from '../models/chat'
import type { MapPlaceLink } from '@/modules/dwellers/models/dweller'

const props = withDefaults(
  defineProps<{
    messages: ChatMessageDisplay[]
    showDebug?: boolean
    activeMatch?: number
    vaultId?: string | null
    placeLinks?: MapPlaceLink[]
    dwellerName: string
    username: string
    dwellerAvatarUrl: string | null
    userAvatarUrl: string | null
    isTyping: boolean
    player: ReturnType<typeof useChatAudio>
    latestActionSuggestionIndex: number
    isPerformingAction: boolean
    dwellerCanExplore?: boolean
    getHappinessColor: (delta: number) => string
    getHappinessIcon: (delta: number) => string
  }>(),
  { dwellerCanExplore: true }
)

const emit = defineEmits<{
  confirmAction: [action: ActionSuggestion, index: number]
  dismissAction: [index: number]
  retryMessage: [index: number]
}>()

const toast = useToast()
async function copyMessage(content: string) {
  try {
    await navigator.clipboard.writeText(content)
    toast.success('Message copied')
  } catch {
    toast.error('Could not copy message. Select the text to copy it manually.')
  }
}

const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
function startsDay(index: number) {
  const date = props.messages[index]?.timestamp
  return (
    date &&
    Number.isFinite(date.getTime()) &&
    date.toDateString() !== props.messages[index - 1]?.timestamp?.toDateString()
  )
}

function reaction(message: ChatMessageDisplay) {
  const delta = message.happinessImpact?.delta
  if (!message.fromHistory && message.type === 'dweller' && delta)
    return delta > 0 ? 'happy' : 'sad'
}

const clock = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

const mapDiscoveryTitle = (places: MapDiscovery[]) =>
  `Map intel: ${places.map((place) => place.name).join(', ')} unlocked`

const mapPlaceHref = (vaultId: string | null | undefined, locationId: string) =>
  vaultId ? `/vault/${vaultId}/map?place=${locationId}` : undefined

const actionIcon = (action: ActionSuggestion) => {
  switch (action.action_type) {
    case 'assign_to_room':
      return 'mdi:door-open'
    case 'start_training':
      return 'mdi:dumbbell'
    case 'start_exploration':
      return 'mdi:map-marker-radius'
    case 'recall_exploration':
      return 'mdi:arrow-u-left-top'
    case 'request_stimpak':
      return 'mdi:medical-bag'
    case 'request_radaway':
      return 'mdi:radiation'
    case 'bio_addendum':
      return 'mdi:notebook-edit-outline'
    case 'no_action':
      return 'mdi:help-circle-outline'
  }
}

const actionLabel = (action: ActionSuggestion) => {
  switch (action.action_type) {
    case 'assign_to_room':
      return `Assign to ${action.room_name}`
    case 'start_training':
      return `Train ${action.stat}`
    case 'start_exploration':
      return `Explore wasteland for ${action.duration_hours}h`
    case 'recall_exploration':
      return 'Recall from wasteland'
    case 'request_stimpak':
      return 'Give Stimpak'
    case 'request_radaway':
      return 'Give RadAway'
    case 'bio_addendum':
      return 'Add to biography'
    case 'no_action':
      return 'No action'
  }
}

/** What the confirm button will actually do; a bio addendum shows the exact text. */
const actionDetail = (action: ActionSuggestion) =>
  action.action_type === 'bio_addendum' ? `“${action.bio_text}”` : action.reason

const isBlockedExploration = (action: ActionSuggestion) =>
  action.action_type === 'start_exploration' && !props.dwellerCanExplore

const actionConfirmLabel = (action: ActionSuggestion, isPerformingAction: boolean) => {
  if (isPerformingAction) return 'Processing...'
  switch (action.action_type) {
    case 'request_stimpak':
      return 'Give Stimpak'
    case 'request_radaway':
      return 'Give RadAway'
    case 'bio_addendum':
      return 'Remember'
    default:
      return 'Confirm'
  }
}

const messageContentSegments = (
  content: string,
  type: ChatMessageDisplay['type'],
  placeLinks: MapPlaceLink[] | undefined
) => {
  if (type !== 'dweller' || !placeLinks?.length) return [{ text: content }]

  const lookup = new Map(placeLinks.map((place) => [place.name.toLowerCase(), place.locationId]))
  const pattern = [...placeLinks]
    .sort((a, b) => b.name.length - a.name.length)
    .map((place) => place.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|')
  const matches = [...content.matchAll(new RegExp(pattern, 'gi'))]
  if (!matches.length) return [{ text: content }]

  const segments: { text: string; locationId?: string }[] = []
  let cursor = 0
  for (const match of matches) {
    const index = match.index ?? 0
    if (index > cursor) segments.push({ text: content.slice(cursor, index) })
    segments.push({ text: match[0], locationId: lookup.get(match[0].toLowerCase()) })
    cursor = index + match[0].length
  }
  if (cursor < content.length) segments.push({ text: content.slice(cursor) })
  return segments
}
</script>

<template>
  <TooltipProvider :delay-duration="200">
    <template v-for="(message, index) in messages" :key="message.messageId ?? index">
      <div
        v-if="startsDay(index)"
        class="chat-date mb-3 flex items-center justify-center gap-3 text-xs tracking-wide text-theme-primary/70"
      >
        <span class="h-px w-12 bg-theme-primary/25"></span>{{ day.format(message.timestamp)
        }}<span class="h-px w-12 bg-theme-primary/25"></span>
      </div>
      <div
        class="message-wrapper group"
        :aria-current="activeMatch === index ? 'true' : undefined"
        :class="message.type"
      >
        <div class="message-avatar" v-bind="{ 'data-reaction': reaction(message) }">
          <DwellerPortrait
            v-if="message.type === 'dweller'"
            :thumbnail-url="dwellerAvatarUrl"
            :alt="dwellerName"
            image-class="avatar-image"
            fallback-class="avatar-icon"
          />
          <DwellerPortrait
            v-else
            :image-url="userAvatarUrl"
            :alt="username"
            image-class="avatar-image"
            fallback-class="avatar-icon"
            fallback-icon="mdi:account-circle"
          />
        </div>

        <div class="message-bubble">
          <div class="message-header">
            <span class="message-sender">
              <span class="terminal-prefix">{{ message.type === 'user' ? '>' : '<' }}</span>
              {{ message.type === 'user' ? username : dwellerName }}
            </span>
            <div class="flex flex-wrap items-center gap-2">
              <Tooltip v-if="message.content">
                <TooltipTrigger as-child
                  ><Button
                    variant="ghost"
                    size="icon"
                    class="size-6 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100"
                    aria-label="Copy message"
                    @click="copyMessage(message.content)"
                  >
                    <Icon icon="mdi:content-copy" class="size-3.5" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>Copy message</TooltipContent>
              </Tooltip>
              <time
                v-if="message.timestamp && Number.isFinite(message.timestamp.getTime())"
                class="text-xs tabular-nums text-theme-primary/70"
                :datetime="message.timestamp.toISOString()"
                :aria-label="message.timestamp.toLocaleString()"
                >{{ clock.format(message.timestamp) }}</time
              >
              <Tooltip v-if="message.type === 'dweller' && message.happinessImpact">
                <TooltipTrigger as-child>
                  <span
                    class="happiness-indicator"
                    :class="getHappinessColor(message.happinessImpact.delta)"
                  >
                    <Icon :icon="getHappinessIcon(message.happinessImpact.delta)" class="h-4 w-4" />
                    <span class="text-xs">
                      {{ message.happinessImpact.delta > 0 ? '+' : ''
                      }}{{ message.happinessImpact.delta }}
                    </span>
                  </span>
                </TooltipTrigger>
                <TooltipContent>{{ message.happinessImpact.reason_text }}</TooltipContent>
              </Tooltip>
              <DwellerPlacesBadge
                v-if="message.type === 'dweller' && message.unlockedPlaces?.length"
                class="map-discovery-indicator happiness-indicator text-theme-primary"
                :count="message.unlockedPlaces.length"
                :title="mapDiscoveryTitle(message.unlockedPlaces)"
              />
            </div>
          </div>
          <ChatVoiceClip
            v-if="message.audioUrl"
            :player="player"
            :url="message.audioUrl"
            :duration="message.audioDuration"
            :own="message.type === 'user'"
          />
          <component
            :is="message.audioUrl ? 'details' : 'div'"
            v-if="message.content"
            :open="(message.audioUrl && activeMatch === index) || undefined"
          >
            <summary
              v-if="message.audioUrl"
              class="cursor-pointer py-1 text-xs text-theme-primary/80 hover:text-theme-primary"
            >
              Transcript
            </summary>
            <div class="message-content">
              <template
                v-for="(segment, segmentIndex) in messageContentSegments(
                  message.content,
                  message.type,
                  placeLinks
                )"
                :key="segmentIndex"
              >
                <a
                  v-if="segment.locationId && vaultId"
                  class="chat-place-link"
                  :href="mapPlaceHref(vaultId, segment.locationId)"
                  >{{ segment.text }}</a
                >
                <span v-else>{{ segment.text }}</span>
              </template>
            </div>
          </component>

          <div
            v-if="message.type === 'dweller' && message.unlockedPlaces?.length"
            class="map-discovery-links"
          >
            <Icon icon="mdi:map-outline" class="h-4 w-4 shrink-0" />
            <span class="map-discovery-label">Map intel:</span>
            <template v-for="(place, placeIndex) in message.unlockedPlaces" :key="place.locationId">
              <span v-if="placeIndex" aria-hidden="true">·</span>
              <a
                v-if="vaultId"
                class="map-discovery-link"
                :href="mapPlaceHref(vaultId, place.locationId)"
                >{{ place.name }}</a
              >
              <span v-else>{{ place.name }}</span>
            </template>
          </div>

          <div v-if="message.error" class="message-error" role="alert" aria-live="polite">
            <Icon icon="mdi:alert-circle-outline" class="message-error-icon" />
            <span>{{ message.error }}</span>
            <Button
              v-if="message.type === 'user'"
              variant="ghost"
              size="xs"
              class="h-auto text-theme-primary hover:text-theme-primary"
              @click="emit('retryMessage', index)"
            >
              Retry
            </Button>
          </div>

          <div
            v-if="
              message.type === 'dweller' &&
              message.actionSuggestion &&
              message.actionSuggestion.action_type !== 'no_action' &&
              index === latestActionSuggestionIndex
            "
            class="action-suggestion-card"
          >
            <div class="action-suggestion-header">
              <Icon :icon="actionIcon(message.actionSuggestion)" class="h-4 w-4" />
              <span class="text-xs font-bold uppercase tracking-wider">Suggested Action</span>
            </div>
            <div class="action-suggestion-body">
              <p class="action-suggestion-text">
                {{ actionLabel(message.actionSuggestion) }}
              </p>
              <p class="action-suggestion-reason">{{ actionDetail(message.actionSuggestion) }}</p>
            </div>
            <div class="action-suggestion-actions">
              <span
                v-if="isBlockedExploration(message.actionSuggestion)"
                class="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-theme-primary/50"
              >
                <Icon icon="mdi:account-lock-outline" class="h-4 w-4" />
                Too young for the wasteland
              </span>
              <Button
                v-else
                variant="ghost"
                class="action-confirm-btn h-auto"
                :disabled="isPerformingAction"
                @click="emit('confirmAction', message.actionSuggestion, index)"
              >
                <LoadingInline v-if="isPerformingAction" decorative class="h-4 w-4" />
                <Icon v-else icon="mdi:check" class="h-4 w-4" />
                <span>{{ actionConfirmLabel(message.actionSuggestion, isPerformingAction) }}</span>
              </Button>
              <Button
                variant="ghost"
                class="action-dismiss-btn h-auto"
                aria-label="Dismiss suggested action"
                @click="emit('dismissAction', index)"
              >
                <Icon icon="mdi:close" class="h-4 w-4" />
              </Button>
            </div>
          </div>
          <ChatDebugPanel
            v-if="showDebug && message.debug"
            :debug="message.debug"
            :message-id="message.messageId"
          />
        </div>
      </div>
    </template>
    <div v-if="isTyping" class="typing-wrapper dweller">
      <div class="message-avatar">
        <DwellerPortrait
          :thumbnail-url="dwellerAvatarUrl"
          :alt="dwellerName"
          image-class="avatar-image"
          fallback-class="avatar-icon"
        />
      </div>
      <div class="typing-indicator">
        <span class="terminal-cursor">_</span>
        {{ dwellerName }} is typing...
      </div>
    </div>
  </TooltipProvider>
</template>
