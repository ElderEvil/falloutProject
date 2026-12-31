<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { onClickOutside, useLocalStorage } from '@vueuse/core'
import { Button } from '@/core/components/ui/button'
import { Slider } from '@/core/components/ui/slider'
import { useToast } from '@/core/composables/useToast'
import { getErrorMessage } from '@/core/utils/errorHandler'
import { parseUtcMs } from '@/core/utils/time'
import { fetchRadioNews, regenerateRadioNews, type RadioNewsBroadcast } from '../api/radioNews'

// `panelHost` is where the card renders when the trigger sits inside a scroller that would clip it.
const props = defineProps<{ vaultId: string; panelHost?: string }>()
const emit = defineEmits<{ newBroadcast: [broadcast: RadioNewsBroadcast] }>()
const toast = useToast()
const broadcast = ref<RadioNewsBroadcast | null>(null)
const isPlaying = ref(false)
const audioEl = shallowRef<HTMLAudioElement | null>(null)
const volume = useLocalStorage('radio_news_volume', 75, {
  serializer: {
    read: (value) => {
      const percent = Number.parseFloat(value)
      return Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 75
    },
    write: String,
  },
})
const lastAudibleVolume = ref(volume.value || 75)
const isPaused = computed(() => audioEl.value !== null && !isPlaying.value)
const playLabel = computed(() => (isPlaying.value ? 'Pause' : isPaused.value ? 'Resume' : 'Play'))
const hasPlayed = ref(false)
const isRegenerating = ref(false)
const isOpen = ref(false)
const showTranscript = ref(false)
const rootRef = ref<HTMLElement | null>(null)
const triggerRef = ref<InstanceType<typeof Button> | null>(null)
const panelRef = ref<HTMLElement | null>(null)
let loadVersion = 0
let regenerateVersion = 0
let playbackVersion = 0

const utcDayStart = () => {
  const now = new Date()
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
}

const today = ref(utcDayStart())

function isPlayedToday(broadcastId: string): boolean {
  try {
    return !!JSON.parse(localStorage.getItem('radio_news_played') || '{}')[broadcastId]
  } catch {
    return false
  }
}

function markPlayed(broadcastId: string): void {
  hasPlayed.value = true
  try {
    const played = JSON.parse(localStorage.getItem('radio_news_played') || '{}')
    played[broadcastId] = Date.now()
    localStorage.setItem('radio_news_played', JSON.stringify(played))
  } catch {
    // localStorage may be unavailable; ignore
  }
}

const isToday = computed(() => {
  if (!broadcast.value?.created_at) return false
  const created = new Date(parseUtcMs(broadcast.value.created_at))
  return (
    Date.UTC(created.getUTCFullYear(), created.getUTCMonth(), created.getUTCDate()) ===
    today.value.getTime()
  )
})
const isNew = computed(() => isToday.value && !hasPlayed.value)
const isAudioAvailable = computed(() => !!broadcast.value?.audio_url)
const hasScript = computed(() => !!broadcast.value?.script)
const isTranscriptOnly = computed(() => !isAudioAvailable.value && hasScript.value)
// Nothing to listen to and nothing to read: the widget stays out of the HUD entirely.
const hasBroadcast = computed(
  () => broadcast.value !== null && (isAudioAvailable.value || hasScript.value)
)
const title = computed(() => broadcast.value?.title?.trim() || 'Vault Radio Hour')
const broadcastDate = computed(() => {
  const createdAt = broadcast.value?.created_at
  if (!createdAt) return 'Awaiting transmission'
  return new Date(parseUtcMs(createdAt)).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  })
})

const loadBroadcast = async () => {
  const requestVersion = ++loadVersion
  const requestedVaultId = props.vaultId
  today.value = utcDayStart()
  try {
    const data = await fetchRadioNews(requestedVaultId)
    if (requestVersion !== loadVersion) return
    if (broadcast.value?.id !== data.id) stopAudio()
    broadcast.value = data
    hasPlayed.value = data.id ? isPlayedToday(data.id) : false
    emit('newBroadcast', data)
  } catch (error) {
    if (requestVersion !== loadVersion) return
    // Nothing to render: the widget simply stays out of the HUD.
    console.warn(
      `[radio-news] Failed to load broadcast for vault ${requestedVaultId}: ${getErrorMessage(error)}`
    )
    toast.warning('Broadcast unavailable')
  }
}

function stopAudio(): void {
  playbackVersion += 1
  if (audioEl.value) {
    audioEl.value.onended = null
    audioEl.value.onerror = null
    audioEl.value.pause()
  }
  audioEl.value = null
  isPlaying.value = false
}

function startAudio(url: string): HTMLAudioElement {
  stopAudio()
  const audio = new Audio(url)
  audio.volume = playbackGain.value
  audioEl.value = audio
  isPlaying.value = true
  audio.onended = stopAudio
  audio.onerror = () => {
    stopAudio()
    toast.error('Unable to play audio')
  }
  return audio
}

async function playAudio(url: string): Promise<boolean> {
  const audio = audioEl.value ?? startAudio(url)
  const requestVersion = ++playbackVersion
  isPlaying.value = true
  try {
    await audio.play()
    return requestVersion === playbackVersion && audioEl.value === audio && isPlaying.value
  } catch {
    if (requestVersion === playbackVersion && audioEl.value === audio && isPlaying.value) {
      stopAudio()
      toast.error('Unable to play audio')
    }
    return false
  }
}

const onTogglePlay = async () => {
  const current = broadcast.value
  if (!current?.audio_url) return
  if (isPlaying.value) {
    playbackVersion += 1
    audioEl.value?.pause()
    isPlaying.value = false
  } else if ((await playAudio(current.audio_url)) && current.id) {
    markPlayed(current.id)
  }
}

function replayAudio(): void {
  if (!audioEl.value) return
  audioEl.value.currentTime = 0
  if (!isPlaying.value) void onTogglePlay()
}

// Same perceptual (squared) curve as the audio manager's buses
// (audioManager.playbackVolume), so the slider feels consistent everywhere.
const playbackGain = computed(() => (volume.value / 100) ** 2)

function setVolume(values: number[] | undefined): void {
  if (values?.[0] !== undefined) volume.value = values[0]
}

watch(
  volume,
  (value, previous) => {
    if (previous > 0) lastAudibleVolume.value = previous
    if (audioEl.value) audioEl.value.volume = (value / 100) ** 2
  },
  { flush: 'sync' }
)

function toggleMute(): void {
  volume.value = volume.value > 0 ? 0 : lastAudibleVolume.value
}

const onRegenerate = async () => {
  const current = broadcast.value
  if (!current || isRegenerating.value) return
  const requestVersion = ++regenerateVersion
  const requestedVaultId = props.vaultId
  isRegenerating.value = true
  stopAudio()
  try {
    const data = await regenerateRadioNews(requestedVaultId)
    if (requestVersion !== regenerateVersion) return
    broadcast.value = data
    hasPlayed.value = data.id ? isPlayedToday(data.id) : false
    emit('newBroadcast', data)
    toast.success('Broadcast regenerated')
  } catch (err) {
    if (requestVersion === regenerateVersion) {
      toast.error(err instanceof Error ? err.message : 'Unable to regenerate broadcast')
    }
  } finally {
    if (requestVersion === regenerateVersion) isRegenerating.value = false
  }
}

function openPanel(): void {
  isOpen.value = true
  void nextTick(() => panelRef.value?.focus())
}

function closePanel(returnFocus = true): void {
  if (!isOpen.value) return
  isOpen.value = false
  if (returnFocus) void nextTick(() => (triggerRef.value?.$el as HTMLElement | undefined)?.focus())
}

const togglePanel = () => {
  if (isOpen.value) closePanel()
  else openPanel()
}

// The panel is non-modal, so Escape and a click outside both dismiss it.
const onKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Escape' && isOpen.value) closePanel()
}

onClickOutside(
  rootRef,
  () => {
    if (isOpen.value) closePanel(false)
  },
  { ignore: [panelRef] }
)

// A transcript-only broadcast has nothing to play, so an open console counts it
// as read. Watch the broadcast too: it can arrive or change while the panel is open.
watch([isOpen, broadcast], ([open, current]) => {
  if (
    open &&
    current?.id &&
    isToday.value &&
    !hasPlayed.value &&
    !current.audio_url &&
    current.script
  ) {
    markPlayed(current.id)
  }
})

let midnightTimer: ReturnType<typeof setTimeout> | null = null

const scheduleNextMidnight = () => {
  if (midnightTimer) clearTimeout(midnightTimer)
  const now = new Date()
  const nextUtcMidnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)
  midnightTimer = setTimeout(
    () => {
      today.value = utcDayStart()
      void loadBroadcast()
      scheduleNextMidnight()
    },
    Math.max(0, nextUtcMidnight - now.getTime())
  )
}

watch(
  () => props.vaultId,
  () => {
    regenerateVersion += 1
    isRegenerating.value = false
    stopAudio()
    broadcast.value = null
    void loadBroadcast()
  }
)

onMounted(() => {
  document.addEventListener('keydown', onKeydown)
  void loadBroadcast()
  scheduleNextMidnight()
})

onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKeydown)
  stopAudio()
  if (midnightTimer) clearTimeout(midnightTimer)
})
</script>

<template>
  <div v-if="hasBroadcast" ref="rootRef" class="radio-news-widget shrink-0">
    <Button
      ref="triggerRef"
      type="button"
      variant="outline"
      size="icon-sm"
      title="Vault radio"
      class="radio-news-widget__toggle relative size-9 rounded-full border-theme-primary/40 text-theme-primary hover:bg-theme-primary/10"
      :class="{ 'bg-theme-primary/15': isOpen }"
      :aria-expanded="isOpen"
      aria-controls="radio-news-panel"
      @click="togglePanel"
    >
      <span class="sr-only">
        Vault radio:
        <span class="radio-news-widget__badge">{{ isNew ? 'New Broadcast' : 'Radio' }}</span>
        {{ isPlaying ? 'On air' : isPaused ? 'Paused' : title }}
      </span>
      <Icon
        icon="mdi:radio"
        class="size-4 motion-reduce:animate-none"
        :class="{ 'animate-pulse': isPlaying }"
      />
      <span
        v-if="isPlaying || isNew"
        class="absolute right-0 top-0 size-2 rounded-full"
        :class="isPlaying ? 'bg-danger' : 'bg-theme-primary'"
        aria-hidden="true"
      />
    </Button>

    <Teleport defer :to="panelHost ?? 'body'" :disabled="!panelHost">
      <aside
        v-show="isOpen"
        id="radio-news-panel"
        ref="panelRef"
        tabindex="-1"
        role="region"
        aria-label="Vault radio broadcast"
        class="radio-news-widget__panel flex max-h-[calc(100dvh-8rem)] flex-col gap-2 rounded border border-theme-primary/40 bg-surface-warm p-3 text-theme-primary shadow-lg focus:outline-none motion-safe:animate-in motion-safe:fade-in"
      >
        <header class="flex shrink-0 items-start gap-1">
          <div class="min-w-0 flex-1">
            <h3 class="radio-news-widget__title m-0 truncate text-sm font-bold" :title="title">
              {{ title }}
            </h3>
            <p class="m-0 text-xs text-theme-primary/80">
              {{ isPlaying ? 'On air' : isPaused ? 'Paused' : isNew ? 'New' : 'Broadcast' }} ·
              {{ broadcastDate }}
            </p>
          </div>
          <Button
            v-if="isAudioAvailable && hasScript"
            type="button"
            variant="ghost"
            size="icon-sm"
            class="radio-news-widget__transcript-toggle"
            :class="{ 'bg-theme-primary/15': showTranscript }"
            :aria-label="showTranscript ? 'Hide transcript' : 'Show transcript'"
            :title="showTranscript ? 'Hide transcript' : 'Show transcript'"
            :aria-expanded="showTranscript"
            aria-controls="radio-news-details"
            @click="showTranscript = !showTranscript"
          >
            <Icon icon="mdi:text-box-outline" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            class="radio-news-widget__close"
            aria-label="Close the vault radio"
            @click="closePanel()"
          >
            <Icon icon="mdi:close" />
          </Button>
        </header>

        <div v-if="isAudioAvailable" class="flex shrink-0 items-center gap-1">
          <Button
            variant="outline"
            size="sm"
            class="radio-news-widget__play-btn shrink-0 border-theme-primary/40"
            :class="{ 'bg-theme-primary/15': isPlaying }"
            :aria-label="`${playLabel} broadcast`"
            :disabled="isRegenerating"
            @click="onTogglePlay"
          >
            <Icon
              :icon="isPlaying ? 'mdi:pause' : 'mdi:play'"
              v-bind="{ 'data-icon': 'inline-start' }"
            />
            {{ playLabel }}
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Replay broadcast from the beginning"
            title="Replay from the beginning"
            :disabled="!audioEl || isRegenerating"
            @click="replayAudio"
          >
            <Icon icon="mdi:skip-previous" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            :aria-label="volume === 0 ? 'Unmute broadcast' : 'Mute broadcast'"
            :aria-pressed="volume === 0"
            :title="volume === 0 ? 'Unmute broadcast' : 'Mute broadcast'"
            @click="toggleMute"
          >
            <Icon
              :icon="
                volume === 0 ? 'mdi:volume-off' : volume < 50 ? 'mdi:volume-low' : 'mdi:volume-high'
              "
            />
          </Button>
          <Slider
            :model-value="[volume]"
            :min="0"
            :max="100"
            :step="1"
            aria-label="Broadcast volume"
            class="min-w-0 flex-1 py-3 pr-2"
            @update:model-value="setVolume"
          />
        </div>

        <!-- Without audio the transcript is the broadcast, so it is always open. -->
        <section
          v-show="showTranscript || isTranscriptOnly"
          id="radio-news-details"
          class="radio-news-widget__transcript flex min-h-0 flex-col items-start gap-2 border-t border-theme-primary/20 pt-2"
          :class="{
            'radio-news-widget__caption': isPlaying,
            'radio-news-widget__text-panel': isTranscriptOnly,
          }"
        >
          <p
            class="m-0 max-h-40 min-h-0 overflow-y-auto whitespace-pre-wrap pb-4 text-xs leading-relaxed [mask-image:linear-gradient(to_bottom,black_calc(100%-1.5rem),transparent)]"
          >
            {{ broadcast?.script }}
          </p>
          <Button
            variant="ghost"
            size="sm"
            class="radio-news-widget__regenerate-btn shrink-0"
            :disabled="isRegenerating"
            aria-label="Regenerate the broadcast"
            @click="onRegenerate"
          >
            <Icon
              :icon="isRegenerating ? 'mdi:loading' : 'mdi:refresh'"
              :class="{ 'animate-spin': isRegenerating }"
            />
            Regenerate
          </Button>
        </section>
      </aside>
    </Teleport>
  </div>
</template>
