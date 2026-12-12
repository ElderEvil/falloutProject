<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'
import { RATE } from '../models/holotape'

const props = defineProps<{ id: string; pcm: string; disabled?: boolean }>()
const current = defineModel<string>('playing', { required: true })
const playing = computed(() => current.value === props.id)
const error = ref(false)
let context: AudioContext | undefined

function stop() {
  void context?.close()
  context = undefined
  if (playing.value) current.value = ''
}
watch(() => props.pcm, stop)
watch(playing, (active) => {
  if (!active) stop()
})
onScopeDispose(stop)

async function toggle() {
  if (playing.value) return stop()
  error.value = false
  let audio: AudioContext | undefined
  try {
    const raw = atob(props.pcm)
    audio = new AudioContext()
    context = audio

    const buffer = audio.createBuffer(1, raw.length, RATE)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < raw.length; i++) data[i] = (raw.charCodeAt(i) - 128) / 128
    const source = audio.createBufferSource()
    source.buffer = buffer
    source.connect(audio.destination)
    source.onended = () => {
      if (context === audio) stop()
    }
    source.start()
    current.value = props.id
    await audio.resume()
  } catch {
    if (context !== audio) return
    error.value = true
    stop()
  }
}
</script>
<template>
  <div class="flex flex-wrap items-center gap-3">
    <Button size="sm" variant="outline" :disabled="disabled" @click="toggle">
      <Icon :icon="playing ? 'mdi:stop' : 'mdi:play'" />{{ playing ? 'Stop' : 'Play' }} ·
      {{ ((pcm.replace(/=+$/, '').length * 0.75) / RATE).toFixed(1) }}s
    </Button>
    <div
      class="flex items-center gap-2 rounded-sm border border-theme-primary/40 bg-surface-sunken px-2 py-1"
      aria-hidden="true"
    >
      <span
        class="size-4 rounded-full border-2 border-dashed border-theme-primary"
        :class="playing && 'motion-safe:animate-spin'"
      />
      <span class="h-2 w-10 rounded-sm bg-theme-primary/30" />
      <span
        class="size-4 rounded-full border-2 border-dashed border-theme-primary"
        :class="playing && 'motion-safe:animate-spin'"
      />
    </div>
    <span v-if="error" role="alert">Playback unavailable.</span>
  </div>
</template>
