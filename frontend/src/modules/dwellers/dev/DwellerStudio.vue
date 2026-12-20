<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch, watchEffect } from 'vue'
import { onKeyStroke, useIntervalFn, usePreferredReducedMotion } from '@vueuse/core'
import { Button } from '@/core/components/ui/button'
import { Slider } from '@/core/components/ui/slider'
import { ToggleGroup, ToggleGroupItem } from '@/core/components/ui/toggle-group'
import { useDevQuery } from '@/core/views/dev/useDevQuery'
import { actions, presets, targets, sample, type Sequence } from './rigActions'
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
const cast = option('Dwellers', { both: 'Both', male: 'Male', female: 'Female' }, 'both')
const backdrop = option('Backdrop', { studio: 'Studio', dark: 'Vault dark' }, 'studio')
// Review aids, kept in the link like every other setting.
const guides = useDevQuery('guides', ['on', 'off'], 'off')
const onion = useDevQuery('onion', ['on', 'off'], 'off')
const aids = [
  { label: 'Onion skin', state: onion },
  { label: 'Guides', state: guides },
]
const shown = computed(() =>
  cast.selected.value === 'both' ? [0, 1] : [cast.selected.value === 'male' ? 0 : 1]
)
const action = option('Action', { none: 'None', ...actions, sequence: 'Sequence' }, 'none')
const side = option('Target', { right: 'Right', left: 'Left' }, 'right')
const height = option('Height', { high: 'High', waist: 'Waist', low: 'Low' }, 'high')
const sequence = computed<Sequence | undefined>(() => {
  const name = action.selected.value
  if (name === 'none' || art.selected.value === 'original') return undefined
  const preset = presets[name]
  const level = height.selected.value
  const [x, y] = level === 'high' ? preset.target : (targets[name]?.[level] ?? preset.target)
  return { ...preset, target: [side.selected.value === 'right' ? x : -x, y] }
})
const sections = computed(() => [
  { title: 'Character', groups: [art, outfit, expression] },
  {
    title: 'Movement',
    groups: [
      ...(sequence.value ? [action, side] : [motion, action]),
      ...(sequence.value && action.selected.value in targets ? [height] : []),
    ],
  },
  { title: 'View', groups: [cast, camera, backdrop] },
])
const disabled = (group: { title: string }) =>
  (group === expression && art.selected.value !== 'generated') ||
  ((group === action || group === outfit) && art.selected.value === 'original')
const speed = ref(1)
// The selected choice fills with the theme colour, so the current setup reads at a glance.
const PRESSED =
  'data-[state=on]:bg-theme-primary data-[state=on]:text-background data-[state=on]:border-theme-primary'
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

onKeyStroke(
  [' ', 'ArrowLeft', 'ArrowRight', 'g', 'o'],
  (event) => {
    const target = event.target as HTMLElement | null
    if (target?.closest('input, textarea, [role="slider"], button, [contenteditable]')) return
    event.preventDefault()
    if (event.key === ' ') {
      if (!images.value.length) return
      if (isActive.value) pause()
      else resume()
    } else if (event.key === 'ArrowLeft') seek(frame.value - 1)
    else if (event.key === 'ArrowRight') seek(frame.value + 1)
    else if (event.key === 'g') guides.value = guides.value === 'on' ? 'off' : 'on'
    else onion.value = onion.value === 'on' ? 'off' : 'on'
  },
  { dedupe: true }
)

// Every pass paints a whole scene here first: the rig clears its own cell, so ghosts and the live frame
// composite onto the stage instead of erasing each other.
const layer = document.createElement('canvas')
layer.width = layer.height = 900

function poseAt(phase: number) {
  return sequence.value && sample(sequence.value, phase)
}

function paint(ctx: CanvasRenderingContext2D, phase: number) {
  const pose = poseAt(phase)
  const close = camera.selected.value === 'face'
  ctx.clearRect(0, 0, 900, 900)
  shown.value.forEach((index, slot) => {
    const image = images.value[index]!
    const rig = crew[index]!
    ctx.save()
    ctx.scale(3, 3)
    // One dweller stands in the middle; two share the stage side by side.
    ctx.translate(shown.value.length === 1 ? 75 : slot * 150, 0)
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
        outfit.selected.value,
        pose || undefined
      )
    ctx.restore()
  })
}

/** Floor, centre line and hip height, in the theme colour, for checking contact and drift. */
function drawGuides(ctx: CanvasRenderingContext2D) {
  const pose = poseAt(frame.value / frames)
  ctx.save()
  ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue(
    '--color-theme-primary'
  )
  ctx.lineWidth = 2
  shown.value.forEach((index, slot) => {
    const rig = crew[index]!
    const left = (shown.value.length === 1 ? 75 : slot * 150) * 3
    const centre = left + (pose ? 75 : rig.center) * 3
    ctx.globalAlpha = 0.7
    ctx.setLineDash([])
    ctx.beginPath()
    ctx.moveTo(left + 12, rig.floor * 3)
    ctx.lineTo(left + 438, rig.floor * 3)
    ctx.stroke()
    ctx.globalAlpha = 0.45
    ctx.setLineDash([10, 8])
    ctx.beginPath()
    ctx.moveTo(centre, 30)
    ctx.lineTo(centre, rig.floor * 3)
    if (!pose) {
      ctx.moveTo(left + 60, rig.hip * 3)
      ctx.lineTo(left + 390, rig.hip * 3)
    }
    ctx.stroke()
  })
  ctx.restore()
}

function download(canvas: HTMLCanvasElement, name: string) {
  canvas.toBlob((blob) => {
    if (!blob) return
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = name
    link.click()
    URL.revokeObjectURL(link.href)
  }, 'image/png')
}

const subject = computed(() =>
  [
    sequence.value ? action.selected.value : motion.selected.value,
    outfit.selected.value,
    cast.selected.value,
  ].join('-')
)

function saveFrame() {
  if (stage.value)
    download(
      stage.value,
      `dweller-${subject.value}-f${String(frame.value + 1).padStart(2, '0')}.png`
    )
}

/** Every frame of the current setup on one sheet, eight to a row, numbered. */
function saveStrip() {
  const columns = 8
  const cell = 300
  const sheet = document.createElement('canvas')
  sheet.width = columns * cell
  sheet.height = Math.ceil(frames / columns) * cell
  const ctx = sheet.getContext('2d')
  const scratch = layer.getContext('2d')
  if (!ctx || !scratch) return
  ctx.font = '600 20px monospace'
  ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(
    '--color-theme-primary'
  )
  for (let index = 0; index < frames; index++) {
    const [x, y] = [(index % columns) * cell, Math.floor(index / columns) * cell]
    paint(scratch, index / frames)
    ctx.drawImage(layer, x, y, cell, cell)
    ctx.fillText(String(index + 1).padStart(2, '0'), x + 10, y + 28)
  }
  download(sheet, `dweller-${subject.value}-strip.png`)
}

const copied = ref(false)
async function copyLink() {
  await navigator.clipboard.writeText(window.location.href)
  copied.value = true
  setTimeout(() => (copied.value = false), 1500)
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
  const scratch = layer.getContext('2d')
  if (!ctx || !scratch || !images.value.length) return
  ctx.clearRect(0, 0, 900, 900)
  if (onion.value === 'on' && !source.value)
    for (const step of [-1, 1]) {
      paint(scratch, ((frame.value + step + frames) % frames) / frames)
      ctx.globalAlpha = 0.22
      ctx.drawImage(layer, 0, 0)
      ctx.globalAlpha = 1
    }
  paint(scratch, frame.value / frames)
  ctx.drawImage(layer, 0, 0)
  if (guides.value === 'on' && camera.selected.value === 'full') drawGuides(ctx)
})
</script>

<template>
  <section
    aria-label="Dweller studio"
    class="mx-auto grid max-w-6xl items-start gap-6 lg:grid-cols-[1.25fr_1fr]"
  >
    <div class="min-w-0 space-y-3 lg:sticky lg:top-4">
      <div
        class="relative overflow-hidden rounded-lg border border-theme-primary/40"
        :class="
          backdrop.selected.value === 'dark' ? 'bg-background' : 'bg-radial from-white to-white/70'
        "
      >
        <canvas
          ref="stage"
          width="900"
          height="900"
          aria-label="Male and female dwellers"
          class="mx-auto aspect-square w-full max-w-[62vh]"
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
        <span class="w-12 text-right text-sm tabular-nums"
          >{{ String(frame + 1).padStart(2, '0') }}/{{ frames }}</span
        >
      </div>
      <div class="flex flex-wrap items-center gap-2">
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          :spacing="4"
          aria-label="Playback speed"
          :model-value="String(speed)"
          @update:model-value="(rate) => rate && (speed = Number(rate))"
        >
          <ToggleGroupItem
            v-for="rate in [0.25, 0.5, 1, 2]"
            :key="rate"
            :value="String(rate)"
            :class="PRESSED"
            >{{ rate }}×</ToggleGroupItem
          >
        </ToggleGroup>
        <span class="mx-1 h-5 w-px bg-theme-primary/30" aria-hidden="true" />
        <Button
          v-for="aid in aids"
          :key="aid.label"
          size="sm"
          variant="outline"
          :class="PRESSED"
          v-bind="{ 'data-state': aid.state.value }"
          :aria-pressed="aid.state.value === 'on'"
          @click="aid.state.value = aid.state.value === 'on' ? 'off' : 'on'"
          >{{ aid.label }}</Button
        >
        <span class="mx-1 h-5 w-px bg-theme-primary/30" aria-hidden="true" />
        <Button size="sm" variant="outline" :disabled="!images.length" @click="saveFrame"
          >Save frame</Button
        >
        <Button size="sm" variant="outline" :disabled="!images.length" @click="saveStrip"
          >Save strip</Button
        >
        <Button size="sm" variant="outline" @click="copyLink">{{
          copied ? 'Copied' : 'Copy link'
        }}</Button>
      </div>
      <p class="text-xs text-theme-primary/70">
        <kbd>Space</kbd> play · <kbd>←</kbd> <kbd>→</kbd> step · <kbd>O</kbd> onion skin ·
        <kbd>G</kbd> guides (floor, centre, hip)
      </p>
    </div>
    <div class="space-y-5 rounded-lg border border-theme-primary/30 bg-theme-primary/5 p-5">
      <section
        v-for="section in sections"
        :key="section.title"
        :aria-label="section.title"
        class="space-y-3 border-b border-theme-primary/20 pb-4 last:border-b-0 last:pb-0"
      >
        <h2 class="text-sm font-semibold tracking-widest uppercase">{{ section.title }}</h2>
        <fieldset
          v-for="group in section.groups"
          class="disabled:opacity-45"
          :key="group.title"
          :disabled="disabled(group)"
        >
          <legend class="mb-1.5 text-xs tracking-widest text-theme-primary/75 uppercase">
            {{ group.title }}
          </legend>
          <ToggleGroup
            type="single"
            variant="outline"
            size="sm"
            :spacing="4"
            class="flex-wrap justify-start"
            :aria-label="group.title"
            :model-value="group.selected.value"
            @update:model-value="group.pick"
          >
            <ToggleGroupItem
              v-for="choice in group.choices"
              :key="choice.key"
              :value="choice.key"
              :class="PRESSED"
              >{{ choice.label }}</ToggleGroupItem
            >
          </ToggleGroup>
        </fieldset>
        <template v-if="section.title === 'Character'">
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
        </template>
      </section>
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
