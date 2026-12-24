<script setup lang="ts">
import { onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { usePreferredReducedMotion, useRafFn } from '@vueuse/core'
import { Button } from '@/core/components/ui/button'
import { Slider } from '@/core/components/ui/slider'
import { getErrorMessage } from '@/core/utils/errorHandler'
import { armorStage } from '../models/armorLighting'

const canvas = ref<HTMLCanvasElement>()
const error = ref('')
const playing = ref(usePreferredReducedMotion().value !== 'reduce')
const small = ref(false)
const sweep = ref(false)
const ready = ref(false)
const defaults = {
  clip: 'idle',
  color: 0xffd39a,
  x: 320,
  y: 355,
  power: 1,
  roughness: 0.41,
  metal: 0.72,
}
const controls = reactive({ ...defaults })
const lights = {
  Tungsten: defaults.color,
  'Cold white': 0xacd4ff,
  Alarm: 0xff4224,
}
const sliders = { power: 'Intensity', roughness: 'Roughness', metal: 'Metallic' }
let stage: Awaited<ReturnType<typeof armorStage>> | undefined
let elapsed = 0
let disposed = false
function render() {
  stage?.draw(
    elapsed,
    sweep.value
      ? {
          ...controls,
          x: 200 + 190 * Math.sin(elapsed * 1.7),
          y: 240 + 140 * Math.cos(elapsed * 1.7),
        }
      : controls
  )
}
watch([controls, sweep], render)
useRafFn(
  ({ delta }) => {
    if (!stage || !playing.value) return
    elapsed += Math.min(delta, 80) / 1000
    render()
  },
  { fpsLimit: 30 }
)
onMounted(async () => {
  try {
    const view = await armorStage(canvas.value!)
    if (disposed) return view.dispose()
    stage = view
    render()
    ready.value = true
  } catch (cause) {
    console.error('T-51 lighting lab', cause)
    error.value = getErrorMessage(cause)
  }
})
onBeforeUnmount(() => {
  disposed = true
  stage?.dispose()
})
function aim(event: PointerEvent) {
  sweep.value = false
  const box = canvas.value!.getBoundingClientRect()
  controls.x = ((event.clientX - box.left) / box.width) * 800 - 400
  controls.y = ((box.bottom - event.clientY) / box.height) * 440
}
</script>
<template>
  <div class="mx-auto grid max-w-6xl gap-4 lg:grid-cols-[1fr_17rem]">
    <section
      class="relative self-start overflow-hidden rounded-xl border border-theme-primary/30 bg-linear-to-b from-surface-raised to-surface-sunken"
    >
      <div class="relative mx-auto pt-6" :class="small ? 'w-64' : 'w-full'">
        <div
          class="absolute inset-x-0 top-3 grid grid-cols-2 text-center font-mono text-xs tracking-widest text-white/80"
        >
          <span>ORIGINAL</span><span>LIT ARMOR</span>
        </div>
        <div class="absolute inset-y-0 left-1/2 border-l border-white/10"></div>
        <canvas
          ref="canvas"
          width="1200"
          height="660"
          class="block w-full"
          aria-label="T-51 original and lit armor comparison"
        ></canvas>
        <div
          class="absolute inset-y-0 right-0 w-1/2 cursor-crosshair touch-none"
          @pointerdown="aim"
          @pointermove="aim"
        ></div>
        <p v-if="!ready" role="status" class="absolute inset-x-0 top-1/2 text-center text-white">
          {{ error || 'Loading armor…' }}
        </p>
      </div>
      <div class="flex flex-wrap items-center justify-center gap-2 border-t border-white/10 p-3">
        <Button size="sm" variant="outline" @click="playing = !playing">{{
          playing ? 'Pause' : 'Play'
        }}</Button>
        <Button
          v-for="clip in ['idle', 'walk', 'run', 'attack']"
          :key="clip"
          size="sm"
          class="capitalize"
          :variant="controls.clip === clip ? 'default' : 'secondary'"
          :aria-pressed="controls.clip === clip"
          @click="
            elapsed = 0;
            controls.clip = clip;
            render()
          "
          >{{ clip }}</Button
        >
        <Button size="sm" variant="outline" :aria-pressed="small" @click="small = !small">{{
          small ? 'Enlarge' : 'Vault size'
        }}</Button>
      </div>
    </section>
    <section
      class="flex flex-col gap-5 rounded-xl border border-theme-primary/30 bg-surface-sunken p-4"
    >
      <h2 class="font-bold tracking-widest text-theme-primary">LIGHT SOURCE</h2>
      <p class="text-sm text-muted-foreground">
        Move the light across the right panel or choose a preset.
      </p>
      <div class="grid gap-2">
        <Button
          v-for="(color, label) in lights"
          :key="label"
          size="sm"
          :variant="controls.color === color ? 'default' : 'outline'"
          :aria-pressed="controls.color === color"
          @click="controls.color = color"
          >{{ label }}</Button
        >
      </div>
      <div v-for="(label, key) in sliders" :key="key" class="grid gap-2">
        <div class="flex justify-between text-sm">
          {{ label }}<output class="font-mono">{{ controls[key].toFixed(2) }}</output>
        </div>
        <Slider
          :aria-label="label"
          :model-value="[controls[key]]"
          :min="key === 'roughness' ? 0.22 : 0"
          :max="key === 'power' ? 2 : 1"
          :step="0.01"
          @update:model-value="controls[key] = $event?.[0] ?? controls[key]"
        />
      </div>
      <div class="flex gap-2">
        <Button
          variant="secondary"
          size="sm"
          :aria-pressed="sweep"
          @click="
            sweep = !sweep;
            if (sweep) playing = true
          "
          >{{ sweep ? 'Stop sweep' : 'Sweep light' }}</Button
        >
        <Button
          variant="outline"
          size="sm"
          @click="
            sweep = false;
            Object.assign(controls, defaults)
          "
          >Reset</Button
        >
      </div>
    </section>
  </div>
</template>
