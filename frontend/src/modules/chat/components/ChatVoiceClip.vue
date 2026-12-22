<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/core/components/ui/tooltip'
import { Slider } from '@/core/components/ui/slider'
import { formatClock } from '@/core/utils/format'
import type { useChatAudio } from '../composables/useChatAudio'

const { player, url, own, duration } = defineProps<{
  player: ReturnType<typeof useChatAudio>
  url: string
  own: boolean
  duration?: number
}>()
const active = computed(() => player.state.url === url)
const playing = computed(() => active.value && player.state.playing)
const loading = computed(() => active.value && player.state.loading)
const clip = computed(() => player.state.clips.get(url))
const length = computed(() => clip.value?.duration || duration || 0)
const position = computed(() => (active.value ? player.state.position : 0))
const label = computed(() =>
  playing.value ? 'Pause audio' : 'Play ' + (own ? 'your' : 'dweller') + ' audio'
)
const clock = (seconds: number) => formatClock(seconds, { showHours: false, padMinutes: false })
</script>

<template>
  <div class="voice-player flex w-full items-center gap-3 py-1">
    <Tooltip>
      <TooltipTrigger as-child
        ><Button
          variant="outline"
          size="icon"
          class="shrink-0 rounded-full"
          :aria-label="label"
          :disabled="loading"
          @click="player.playAudio(url)"
        >
          <Icon
            :icon="loading ? 'mdi:loading' : playing ? 'mdi:pause' : 'mdi:play'"
            class="size-5"
            :class="{ 'motion-safe:animate-spin': loading }"
          />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{{ label }}</TooltipContent>
    </Tooltip>
    <div class="relative min-w-0 flex-1">
      <svg
        v-if="clip?.bars"
        class="pointer-events-none absolute inset-0 size-full fill-current"
        viewBox="0 0 192 32"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <rect
          v-for="(height, i) in clip.bars"
          :key="i"
          :x="i * 4"
          :y="16 - height / 2"
          width="2.6"
          :height="height"
          rx="1"
          :opacity="i < (position / length) * clip.bars.length ? 1 : 0.4"
        />
      </svg>
      <Slider
        v-if="active && length"
        :model-value="[position]"
        :max="length"
        :step="0.1"
        class="h-8 cursor-pointer [&_[data-slot=slider-thumb]]:h-6 [&_[data-slot=slider-thumb]]:w-1"
        :class="{ '[&_[data-slot=slider-track]]:opacity-0': clip?.bars }"
        aria-label="Seek voice message"
        @update:model-value="player.seek($event?.[0] ?? position)"
      />
      <div v-else-if="clip?.bars" class="h-8"></div>
      <div v-else class="flex h-8 items-center gap-2 text-xs tracking-wide text-theme-primary/75">
        <span class="truncate">{{ loading ? 'Loading…' : 'Voice message' }}</span
        ><span class="h-px flex-1 bg-theme-primary/30"></span>
      </div>
    </div>
    <span v-if="length || active" class="shrink-0 text-xs tabular-nums">
      <template v-if="active">{{ clock(position) }}<span v-if="length"> / </span></template
      >{{ length ? clock(length) : '' }}
    </span>
  </div>
</template>
