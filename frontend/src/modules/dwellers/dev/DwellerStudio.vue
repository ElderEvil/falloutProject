<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch, watchEffect } from 'vue'
import { useIntervalFn, usePreferredReducedMotion } from '@vueuse/core'
import { Button } from '@/core/components/ui/button'
import { Slider } from '@/core/components/ui/slider'
import { ToggleGroup, ToggleGroupItem } from '@/core/components/ui/toggle-group'
import { useDevQuery } from '@/core/views/dev/useDevQuery'
import { actions, sample, type Sequence } from './rigActions'
import { referenceFrame } from './portraitRig'
import { crew, duration, frames, render, type Expression, type Motion } from './dwellerRig'

function option<T extends string>(title: string, labels: Record<T, string>, initial: NoInfer<T>) {
  const keys = Object.keys(labels) as T[]
  const selected = useDevQuery(title.toLowerCase(), keys, initial)
  return {
    title,
    selected,
    choices: keys.map((key) => ({ key, label: labels[key] })),
    // A single ToggleGroup emits an empty value when its pressed item is clicked again.
    pick: (key: unknown) => {
      if (keys.includes(key as T)) selected.value = key as T
    },
  }
}

const art = option(
  'Art',
  { generated: 'Generated', original: 'Existing', mixed: 'Existing heads' },
  'generated'
)
const motion = option<Motion>('Motion', { walk: 'Walk', idle: 'Idle', run: 'Run' }, 'walk')
const expression = option<Expression>(
  'Expression',
  { smile: 'Smile', focus: 'Focused', worry: 'Worried', surprise: 'Surprised', talk: 'Talking' },
  'smile'
)
const outfit = option('Outfit', { blue: 'Blue & yellow', teal: 'Mechanic' }, 'blue')
const camera = option('Camera', { full: 'Full body', face: 'Close-up' }, 'full')
const action = option('Action', { none: 'None', ...actions, sequence: 'Sequence' }, 'none')
const side = option('Target', { right: 'Right', left: 'Left' }, 'right')
const height = option('Height', { high: 'High', low: 'Low' }, 'high')
const sequence = computed<Sequence | undefined>(() => {
  const name = action.selected.value
  if (name === 'none' || art.selected.value === 'original') return undefined
  const tool = name === 'useTool' || name === 'sequence'
  const direction = side.selected.value === 'right' ? 1 : -1
  return {
    target: [
      direction * (tool ? 72 : 46),
      name === 'sequence' ? 166 : height.selected.value === 'high' ? 96 : 146,
    ],
    prop: tool ? 'ratchet' : name === 'hold' || name === 'carry' ? 'case' : undefined,
    cues:
      name === 'sequence'
        ? [
            ['lookAt', 0, 1],
            ['crouch', 0.05, 0.95],
            ['bend', 0.12, 0.88],
            ['useTool', 0.2, 0.8],
          ]
        : [[name, 0, 1]],
  }
})
const groups = computed(() => [
  art,
  ...(sequence.value ? [action, side] : [motion, action]),
  ...(sequence.value && ['reach', 'lookAt', 'useTool'].includes(action.selected.value)
    ? [height]
    : []),
  expression,
  outfit,
  camera,
])
const speed = ref(1)
const frame = ref(referenceFrame)
const source = ref(false)
const stage = ref<HTMLCanvasElement>()
const images = shallowRef<{ image: HTMLImageElement; portrait: HTMLImageElement }[]>([])
const failed = ref(false)
const reduced = usePreferredReducedMotion()
const playback = computed(() => {
  if (!sequence.value) return motion.selected.value
  return action.selected.value === 'carry' ? 'walk' : 'idle'
})
const interval = computed(() => duration[playback.value] / frames / speed.value)
const { isActive, pause, resume } = useIntervalFn(
  () => (frame.value = (frame.value + 1) % frames),
  interval,
  { immediate: false }
)
watch(reduced, (value) => {
  if (value === 'reduce') pause()
})

function compare() {
  pause()
  frame.value = referenceFrame
  source.value = !source.value
}

watch([art.selected, motion.selected], () => {
  source.value = false
})
watch(isActive, (playing) => {
  if (playing) source.value = false
})

function seek(index: number) {
  source.value = false
  pause()
  frame.value = (index + frames) % frames
}

async function load(src: string) {
  const image = new Image()
  image.src = src
  await image.decode()
  return image
}

onMounted(async () => {
  try {
    images.value = await Promise.all(
      crew.map(async (model) => {
        const [image, portrait] = await Promise.all([load(model.sheet), load(model.portrait)])
        return { image, portrait }
      })
    )
    if (stage.value && reduced.value !== 'reduce') resume()
  } catch (error) {
    console.error('Dweller studio failed to load artwork', error)
    failed.value = true
  }
})

watchEffect(() => {
  const ctx = stage.value?.getContext('2d')
  if (!ctx || !images.value.length) return
  const phase = frame.value / frames
  const pose = sequence.value && sample(sequence.value, phase)
  const close = camera.selected.value === 'face'
  images.value.forEach((image, index) => {
    const rig = crew[index]!
    ctx.save()
    ctx.scale(3, 3)
    ctx.translate(index * 150, 0)
    ctx.beginPath()
    ctx.rect(0, 0, 150, 300)
    ctx.clip()
    if (close) {
      ctx.translate(75, 0)
      ctx.scale(1.6, 1.6)
      ctx.translate(pose ? -75 : -rig.center, pose ? -60 : 0)
    }
    if (source.value) {
      ctx.clearRect(0, 0, 150, 300)
      ctx.drawImage(image.portrait, 0, 0, 150, 300)
    } else
      render(
        ctx,
        rig,
        image,
        art.selected.value,
        phase,
        playback.value,
        expression.selected.value,
        outfit.selected.value === 'blue',
        pose
      )
    ctx.restore()
  })
})
</script>

<template>
  <section
    aria-label="Dweller studio"
    class="mx-auto grid max-w-5xl gap-6 md:grid-cols-[1.2fr_1fr]"
  >
    <div class="min-w-0 space-y-3">
      <div
        class="relative overflow-hidden rounded-lg border border-theme-primary/40 bg-radial from-white to-white/70"
      >
        <canvas
          ref="stage"
          width="900"
          height="900"
          aria-label="Male and female dwellers"
          class="mx-auto aspect-square w-full max-w-[58vh]"
        />
        <p
          v-if="failed"
          role="alert"
          class="absolute inset-0 grid place-items-center bg-background"
        >
          Could not load the dweller sheets.
        </p>
      </div>
      <div class="flex items-center gap-2">
        <Button
          size="sm"
          class="w-20"
          :disabled="!images.length"
          @click="isActive ? pause() : resume()"
          >{{ isActive ? 'Pause' : 'Play' }}</Button
        >
        <Button variant="outline" size="sm" aria-label="Previous frame" @click="seek(frame - 1)"
          >‹</Button
        >
        <Slider
          aria-label="Frame"
          class="min-w-0 flex-1"
          :min="0"
          :max="frames - 1"
          :step="1"
          :model-value="[frame]"
          @update:model-value="(value) => value && seek(value[0])"
        />
        <Button variant="outline" size="sm" aria-label="Next frame" @click="seek(frame + 1)"
          >›</Button
        >
        <span class="text-sm tabular-nums"
          >{{ String(frame + 1).padStart(2, '0') }}/{{ frames }}</span
        >
      </div>
    </div>
    <div class="space-y-4 rounded-lg border border-theme-primary/30 bg-theme-primary/5 p-5">
      <fieldset
        v-for="group in groups"
        class="disabled:opacity-45"
        :key="group.title"
        :disabled="
          (group === expression && art.selected.value !== 'generated') ||
          ((group === action || group === outfit) && art.selected.value === 'original')
        "
      >
        <legend class="mb-2 text-xs tracking-widest uppercase">{{ group.title }}</legend>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          :spacing="8"
          class="flex-wrap"
          :aria-label="group.title"
          :model-value="group.selected.value"
          @update:model-value="group.pick"
        >
          <ToggleGroupItem v-for="choice in group.choices" :key="choice.key" :value="choice.key">{{
            choice.label
          }}</ToggleGroupItem>
        </ToggleGroup>
      </fieldset>
      <Button
        v-if="art.selected.value === 'original' && motion.selected.value === 'walk'"
        size="sm"
        variant="outline"
        :aria-pressed="source"
        @click="compare"
      >
        {{ source ? 'Show animated pose' : 'Compare source portrait' }}
      </Button>
      <p v-if="art.selected.value !== 'generated'" class="text-xs text-theme-primary/75">
        Existing faces keep their painted expression.
        {{
          art.selected.value === 'original'
            ? 'The original suit is fixed.'
            : 'The body uses the new rig.'
        }}
      </p>
      <fieldset>
        <legend class="mb-2 text-xs tracking-widest uppercase">Playback speed</legend>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          :spacing="8"
          aria-label="Playback speed"
          :model-value="String(speed)"
          @update:model-value="(rate) => rate && (speed = Number(rate))"
        >
          <ToggleGroupItem v-for="rate in [0.25, 0.5, 1]" :key="rate" :value="String(rate)"
            >{{ rate }}×</ToggleGroupItem
          >
        </ToggleGroup>
      </fieldset>
    </div>
  </section>
  <svg width="0" height="0" aria-hidden="true">
    <filter id="uniform" color-interpolation-filters="sRGB">
      <feColorMatrix
        values="1.04 .1 -.24 0 0
                           .45 .98 -.09 0 -.024
                           -.22 .34 1.96 0 -.049
                           0 0 0 1 0"
      />
    </filter>
  </svg>
</template>
