<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useTimeoutFn } from '@vueuse/core'
import { FEEDBACK_TIMING_MS } from '@/core/config/feedback'
import ProductionEquipment from '../components/ProductionEquipment.vue'
import WaterFlow from '../components/WaterFlow.vue'
import LabEquipment from '../components/LabEquipment.vue'
import DinerService from '../components/DinerService.vue'
import { Button } from '@/core/components/ui/button'
import { productionLayouts, rooms, sizes, tiers, type RoomArt } from '../models/productionLayouts'

const initial = new URLSearchParams(window.location.search).get('room')
const room = ref<RoomArt>(
  initial && Object.hasOwn(rooms, initial) ? (initial as RoomArt) : 'power-generator'
)

const tier = ref<(typeof tiers)[number]>(1)
const size = ref<(typeof sizes)[number]>(3)
const layout = computed(() => productionLayouts[room.value][tier.value][size.value])
// The room previews share an 83px storey, 128px bay pitch,
// chamfered ceiling and a walkable line at row 77.
const width = computed(() => (size.value / 3) * 128 - 1)
const floor = 77
// Size-6 treatment rooms have extra headroom. Fit the ceiling strip separately
// so the pressure vessels and valve wheels below it keep their aspect ratio.
const fit = computed(() => {
  const { ceiling, floor: grating, equipmentTop } = layout.value
  const sx = (width.value - 8) / 1024
  const sy = equipmentTop ? sx : (floor - 4) / (grating - ceiling)
  const top = floor - (grating - ceiling) * sy
  const body = `translate(4 ${top}) scale(${sx} ${sy}) translate(0 ${-ceiling})`
  if (!equipmentTop) return { body }
  const split = floor - (grating - equipmentTop) * sy
  return {
    body,
    split,
    ceiling: `translate(0 ${split}) scale(1 ${(split - 4) / (split - top)}) translate(0 ${-split})`,
  }
})
const showWorker = ref(false)
const screenTransform = computed(() => {
  if (!layout.value.screen) return
  const [x, y, w, h, skew = 0] = layout.value.screen
  return `translate(${x} ${y}) skewX(${skew}) scale(${w / 98} ${h / 72}) translate(-218 -574)`
})
const arcTransform = computed(() => {
  if (!layout.value.terminals) return
  const [left, right, y] = layout.value.terminals
  return `translate(${left} ${y}) scale(${(right - left) / 323}) translate(-468 -292)`
})

const modes = ['Original', 'Running', 'Rush', 'Unstaffed', 'Power outage'] as const
const mode = ref<(typeof modes)[number]>('Running')
const signal = computed(() => {
  if (room.value === 'medbay')
    return 'M0 0H7L10 -4 13 0H16L19 7 23 -25 26 17 29 0H34Q39 -11 43 0H48'
  if (room.value === 'science-lab') return 'M0 12H7V-8H14V5H22V-17H30V-2H37V12H48'
  return mode.value === 'Running'
    ? 'M0 0 C6 -23 18 -23 24 0 S42 23 48 0'
    : 'M0 0 L5 -5 10 7 14 -26 20 23 25 -11 30 3 35 -5 40 13 44 -9 48 0'
})
const rushMessages = {
  cooking: 'Cooking…',
  success: 'Orders ready!',
  fire: 'Rush failed! Kitchen fire',
}
const rush = ref<'cooking' | 'success' | 'fire' | null>(null)
const outcome = ref<'success' | 'fire'>('success')
const reset = useTimeoutFn(
  () => {
    rush.value = null
  },
  FEEDBACK_TIMING_MS.rushDuration,
  { immediate: false }
)
const finish = useTimeoutFn(
  () => {
    rush.value = outcome.value
    reset.start()
  },
  FEEDBACK_TIMING_MS.rushDelay,
  { immediate: false }
)

function previewRush(result: typeof outcome.value) {
  outcome.value = result
  rush.value = 'cooking'
  finish.start()
}

watch([room, tier, size, mode], () => {
  finish.stop()
  reset.stop()
  rush.value = null
})
</script>

<template>
  <div class="production-room mx-auto w-full max-w-6xl px-3 py-5 font-mono">
    <header class="mb-4 flex flex-wrap items-center justify-between gap-3">
      <div>
        <p class="text-xs tracking-widest text-theme-primary/70">
          PRODUCTION / TIER 0{{ tier }} / SIZE {{ size }}
        </p>
        <h1 class="text-xl font-bold text-theme-primary">Production rooms</h1>
      </div>
      <div class="flex flex-wrap gap-1" role="group" aria-label="Room">
        <Button
          v-for="(name, slug) in rooms"
          :key="slug"
          size="sm"
          :variant="room === slug ? 'default' : 'outline'"
          :aria-pressed="room === slug"
          @click="room = slug"
          >{{ name }}</Button
        >
      </div>
      <div class="flex flex-wrap gap-4">
        <div class="flex items-center gap-1" role="group" aria-label="Tier">
          <span class="mr-1 text-sm">Tier</span>
          <Button
            v-for="n in tiers"
            :key="n"
            size="sm"
            :aria-label="`Tier ${n}`"
            :aria-pressed="tier === n"
            :variant="tier === n ? 'default' : 'outline'"
            @click="tier = n"
            >{{ n }}</Button
          >
        </div>
        <div class="flex items-center gap-1" role="group" aria-label="Size">
          <span class="mr-1 text-sm">Size</span>
          <Button
            v-for="n in sizes"
            :key="n"
            size="sm"
            :aria-label="`Size ${n}`"
            :aria-pressed="size === n"
            :variant="size === n ? 'default' : 'outline'"
            @click="size = n"
            >{{ n }}</Button
          >
        </div>
      </div>
      <div class="flex flex-wrap gap-1" role="group" aria-label="Room state">
        <Button
          v-for="option in modes"
          :key="option"
          size="sm"
          :variant="mode === option ? 'default' : 'outline'"
          :aria-pressed="mode === option"
          @click="mode = option"
          >{{ option }}</Button
        >
      </div>
      <label class="flex cursor-pointer items-center gap-2 text-sm">
        <input v-model="showWorker" class="accent-theme-primary" type="checkbox" />
        Show floor reference
      </label>
    </header>

    <div class="overflow-x-auto">
      <svg
        :viewBox="`0 0 ${width} 83`"
        class="mx-auto block h-[clamp(12rem,24vw,15rem)] w-auto"
        role="img"
        :aria-label="`${rooms[room]}, tier ${tier}, size ${size}, ${mode}`"
      >
        <defs>
          <clipPath id="room-outline">
            <path
              v-if="
                room === 'diner' ||
                room === 'medbay' ||
                room === 'science-lab' ||
                room === 'radio-studio' ||
                room === 'nuka-cola-bottler' ||
                room === 'water-purification'
              "
              :d="`M4 79V4H${width - 4}V79Z`"
            />
            <path
              v-else-if="room === 'water-treatment'"
              :d="`M4 79V18L10 12V4H${width - 10}V12L${width - 4} 18V79Z`"
            />
            <path v-else :d="`M4 79V23L23 4H${width - 23}L${width - 4} 23V79Z`" />
          </clipPath>
        </defs>
        <g clip-path="url(#room-outline)">
          <g id="production-art" :transform="fit.body">
            <image
              id="room-background"
              :href="`/assets/room-scenes/production/${room}-t${tier}-s${size}-flare-v3.webp`"
              width="1024"
              :height="3072 / size"
            />
            <g v-if="mode !== 'Original'">
              <defs>
                <radialGradient
                  v-for="(color, id) in {
                    scope: 'var(--color-room-scope)',
                    charge: 'var(--color-room-charge)',
                    alarm: 'var(--color-room-alarm)',
                    warm: 'var(--color-room-warm)',
                  }"
                  :key="id"
                  :id="id"
                >
                  <stop :stop-color="color" stop-opacity=".85" />
                  <stop offset="1" :stop-color="color" stop-opacity="0" />
                </radialGradient>
                <linearGradient id="beam" x2="0" y2="1">
                  <stop stop-color="var(--color-room-beam)" stop-opacity=".2" />
                  <stop offset="1" stop-color="var(--color-room-beam)" stop-opacity="0" />
                </linearGradient>
                <filter id="soft" x="-100%" y="-100%" width="300%" height="300%">
                  <feGaussianBlur stdDeviation="7" />
                </filter>
              </defs>

              <g v-if="screenTransform" :transform="screenTransform">
                <rect
                  x="169"
                  y="538"
                  width="98"
                  height="72"
                  rx="10"
                  fill="var(--color-room-display)"
                />
                <path
                  v-if="mode === 'Unstaffed'"
                  d="M177 574H259"
                  stroke="var(--color-room-trace)"
                  stroke-width="3"
                />
                <g v-else-if="mode !== 'Power outage'" :class="{ accelerated: mode === 'Rush' }">
                  <defs>
                    <clipPath id="screen">
                      <rect x="174" y="542" width="88" height="64" rx="9" />
                    </clipPath>
                    <!-- Two 48-unit periods span the display. Repeat one for a seamless scroll. -->
                    <path id="signal" :d="signal" />
                  </defs>
                  <ellipse
                    cx="218"
                    cy="574"
                    rx="106"
                    ry="88"
                    :fill="layout.samples ? 'url(#charge)' : 'url(#scope)'"
                    opacity=".36"
                  />
                  <g clip-path="url(#screen)">
                    <path
                      d="M174 558H262 M174 574H262 M174 590H262 M196 542V606 M218 542V606 M240 542V606"
                      stroke="var(--color-room-signal)"
                      opacity=".22"
                    />
                    <g transform="translate(174 574)">
                      <g
                        class="trace"
                        fill="none"
                        :stroke="
                          layout.samples ? 'var(--color-room-reflection)' : 'var(--color-room-beam)'
                        "
                        stroke-width="3.5"
                        stroke-linejoin="round"
                      >
                        <use v-for="x in [0, 48, 96]" :key="x" href="#signal" :x="x" />
                      </g>
                    </g>
                  </g>
                </g>
              </g>

              <g v-if="mode === 'Power outage'">
                <rect
                  v-for="[x, y, w] in layout.lamps"
                  :key="y + '-' + x"
                  :x="x - w / 2"
                  :y="y - 0.09 * w"
                  :width="w"
                  :height="0.18 * w"
                  fill="var(--color-room-steel)"
                />
                <rect width="1024" height="1024" fill="var(--color-room-outage)" opacity=".76" />
              </g>
              <rect
                v-else-if="mode === 'Unstaffed'"
                width="1024"
                height="1024"
                fill="var(--color-room-dim)"
                opacity=".32"
              />
              <template v-else-if="layout.leak">
                <WaterFlow v-if="mode === 'Rush'" :layout="layout" rushing />
              </template>
              <g v-else>
                <g v-if="mode === 'Rush' && layout.terminals">
                  <!-- The arc spans the terminals behind the glass. -->
                  <g class="charge" fill="url(#charge)" :transform="arcTransform">
                    <ellipse cx="630" cy="320" rx="346" ry="141" opacity=".45" />
                    <ellipse v-for="x in [456, 804]" :key="x" :cx="x" cy="292" rx="73" ry="72" />

                    <g fill="none" stroke-linejoin="round" stroke-linecap="round">
                      <path
                        id="arc"
                        class="arc"
                        d="M468 292L510 282 531 296 574 284 565 306 622 295 638 303 680 279 704 291 723 281 753 302 791 292 M622 295L609 274 596 277 580 258 M704 291L697 306 715 311 719 326"
                      />
                      <use
                        href="#arc"
                        stroke="var(--color-room-arc)"
                        stroke-width="17"
                        filter="url(#soft)"
                      />
                      <use href="#arc" stroke="var(--color-room-foam)" stroke-width="2.5" />
                    </g>
                  </g>
                </g>
                <g
                  v-else-if="layout.terminals && !layout.screen"
                  class="output"
                  fill="url(#charge)"
                >
                  <ellipse v-for="x in [382, 664, 862]" :key="x" :cx="x" cy="423" rx="97" ry="62" />
                </g>
                <g
                  v-for="[x, y, w] in layout.lamps"
                  :key="y + '-' + x"
                  :transform="`translate(${x} ${y}) scale(${w / 140})`"
                >
                  <ellipse
                    v-if="layout.tables"
                    :class="rush === 'cooking' ? 'kitchen-light' : 'warm-light'"
                    cy="90"
                    rx="292"
                    ry="224"
                    :fill="rush === 'fire' ? 'url(#alarm)' : 'url(#warm)'"
                  />
                  <g v-else-if="mode === 'Rush'" class="warning" fill="url(#alarm)">
                    <ellipse cy="21" rx="375" ry="167" />
                    <rect x="-65" y="-6" width="130" height="12" fill="var(--color-room-lamp)" />
                    <ellipse :cy="((layout.floor - y) * 140) / w" rx="410" ry="48" />
                  </g>
                  <path
                    v-else
                    d="M-67 4H66L288 753H-299Z"
                    fill="url(#beam)"
                    filter="url(#soft)"
                    opacity=".42"
                  />
                </g>
                <ProductionEquipment
                  v-if="layout.cores || layout.meter || layout.rollers"
                  :layout="layout"
                  :rushing="mode === 'Rush'"
                />
                <WaterFlow v-if="layout.crops" :layout="layout" :rushing="mode === 'Rush'" />
                <LabEquipment
                  v-if="layout.spotlight || layout.samples"
                  :layout="layout"
                  :rushing="mode === 'Rush'"
                />
                <DinerService
                  v-if="layout.tables"
                  :tables="layout.tables"
                  :tier="tier"
                  :rushing="mode === 'Rush'"
                  :rush="rush"
                  :jukebox="layout.jukebox"
                  :taps="layout.taps"
                />
                <g
                  v-for="[x, y, w, h] in layout.tanks"
                  :key="x"
                  :transform="`translate(${x} ${y})`"
                >
                  <ellipse
                    class="water-glow"
                    :cy="-h / 2"
                    :rx="w * 0.8"
                    :ry="h * 0.8"
                    :fill="layout.rollers ? 'url(#warm)' : 'url(#charge)'"
                    opacity=".32"
                  />
                  <g
                    v-for="(fraction, i) in [-0.32, 0.13, 0.3, -0.09, -0.25]"
                    :key="i"
                    :transform="`translate(${fraction * w} 0) scale(${h / 100})`"
                  >
                    <circle
                      :class="['bubble', { pressurized: mode === 'Rush' }]"
                      :r="Math.max(4, Math.min(8, (w / h) * 6)) + (i % 3)"
                      fill="var(--color-room-foam)"
                      fill-opacity=".35"
                      :stroke="
                        layout.rollers ? 'var(--color-room-bread)' : 'var(--color-room-foam)'
                      "
                      stroke-width="2"
                    />
                  </g>
                </g>
                <g
                  v-if="layout.gauge"
                  :transform="`translate(${layout.gauge[0]} ${layout.gauge[1]}) scale(${layout.gauge[2]})`"
                >
                  <circle r="10" fill="var(--color-room-dial)" />
                  <path
                    d="M-8 0 A8 8 0 0 1 8 0"
                    fill="none"
                    stroke="var(--color-room-patina)"
                    stroke-width="2"
                  />
                  <path
                    d="M4 -7 A8 8 0 0 1 8 0"
                    fill="none"
                    stroke="var(--color-room-alarm)"
                    stroke-width="2"
                  />
                  <g :transform="mode === 'Rush' ? 'rotate(68)' : 'rotate(-18)'">
                    <path
                      class="needle"
                      d="M0 2V-9"
                      stroke="var(--color-room-needle)"
                      stroke-width="2"
                    />
                  </g>
                </g>
                <g v-if="layout.vents && (mode === 'Rush' || layout.steam)">
                  <g
                    v-for="[x, y, scale] in layout.vents"
                    :key="x"
                    :transform="`translate(${x} ${y}) scale(${scale})`"
                    :opacity="mode === 'Running' ? 0.52 : 1"
                    fill="var(--color-room-foam)"
                    filter="url(#soft)"
                  >
                    <ellipse v-for="n in 4" :key="n" class="vapor" rx="22" ry="17" />
                  </g>
                </g>
              </g>
            </g>
          </g>
          <svg v-if="fit.ceiling" width="100%" :height="fit.split" overflow="hidden">
            <use href="#production-art" :transform="fit.ceiling" />
          </svg>
        </g>
        <!-- The last 10 pixels of the 150 × 300 poster are transparent below the boots. -->
        <g
          v-if="showWorker"
          :transform="`translate(${width / 2} ${floor}) scale(0.128)`"
          :opacity="mode === 'Power outage' ? 0.45 : 1"
          aria-hidden="true"
        >
          <ellipse cy="-2" rx="64" ry="9" fill="var(--color-room-shadow)" opacity=".55" />
          <image
            href="/assets/dwellers/idle_work-poster.webp"
            x="-75"
            y="-290"
            width="150"
            height="300"
          />
        </g>
      </svg>
    </div>
    <div
      v-if="room === 'diner' && (mode === 'Running' || mode === 'Rush')"
      class="mt-4 flex w-full flex-wrap items-center gap-2 text-sm"
      role="group"
      aria-label="Rush preview"
    >
      <span>Preview Rush</span>
      <Button size="sm" variant="outline" :disabled="!!rush" @click="previewRush('success')"
        >Success</Button
      >
      <Button size="sm" variant="outline" :disabled="!!rush" @click="previewRush('fire')"
        >Kitchen fire</Button
      >
      <span role="status" class="text-theme-primary">{{ rush ? rushMessages[rush] : '' }}</span>
    </div>
  </div>
</template>

<style scoped>
.warm-light {
  animation: warmth 5s ease-in-out infinite alternate;
}
@keyframes warmth {
  from {
    opacity: 0.24;
  }
  to {
    opacity: 0.52;
  }
}
.kitchen-light {
  opacity: 0.95;
  animation: pulse 1s ease-in-out infinite;
}
.needle {
  animation: gauge 1.7s ease-in-out infinite alternate;
}
@keyframes gauge {
  to {
    transform: rotate(16deg);
  }
}
.water-glow {
  animation: shimmer 2.6s ease-in-out infinite alternate;
}
@keyframes shimmer {
  from {
    opacity: 0.14;
  }
  to {
    opacity: 0.64;
  }
}
.bubble {
  opacity: 0;
  animation: rise 2.9s linear infinite;
}
.pressurized {
  animation-duration: 1.2s;
}
g:nth-of-type(2) > .bubble {
  animation-delay: -1.84s;
}
g:nth-of-type(3) > .bubble {
  animation-delay: -0.52s;
}
g:nth-of-type(4) > .bubble {
  animation-delay: -2.31s;
}
g:nth-of-type(5) > .bubble {
  animation-delay: -1.1s;
}
@keyframes rise {
  0% {
    transform: translateY(-6px) scale(0.4);
    opacity: 0;
  }
  20%,
  70% {
    opacity: 0.96;
  }
  100% {
    transform: translateY(-94px);
    opacity: 0;
  }
}

.trace {
  animation: scroll-trace 1.15s linear infinite;
}
.accelerated .trace {
  animation-duration: 0.68s;
}
.output {
  animation: pulse 3.5s ease-in-out infinite;
}

.charge {
  animation: pulse 1.1s ease-in-out infinite;
}
.arc {
  animation: current 0.19s linear infinite alternate;
}
.warning {
  animation: pulse 1.4s ease-in-out infinite;
}
.vapor {
  opacity: 0;
  animation: vent 2.4s ease-out infinite;
}
.vapor:nth-child(2) {
  animation-delay: -1.8s;
}
.vapor:nth-child(3) {
  animation-delay: -1.2s;
}
.vapor:nth-child(4) {
  animation-delay: -0.6s;
}

@keyframes scroll-trace {
  to {
    transform: translateX(-48px);
  }
}
@keyframes pulse {
  0%,
  100% {
    opacity: 0.22;
  }
  50% {
    opacity: 1;
  }
}
@keyframes current {
  50% {
    d: path(
      'M468 292L505 299 534 276 558 287 591 280 614 300 654 285 669 302 706 315 731 288 760 293 791 292 M614 300L609 292 604 295 590 282 M706 315L711 324 712 321 718 329'
    );
  }
  100% {
    d: path(
      'M468 292L500 279 546 303 557 295 580 314 622 302 648 276 691 291 715 274 739 302 768 283 791 292 M622 302L613 280 604 284 594 272 M715 274L710 290 720 295 714 308'
    );
  }
}
@keyframes vent {
  0% {
    transform: translate(0, 0) scale(0.3);
    opacity: 0;
  }
  20% {
    transform: translate(17px, -29px) scale(0.8);
    opacity: 0.52;
  }
  58% {
    transform: translate(7px, -92px) scale(1.7);
    opacity: 0.24;
  }
  100% {
    transform: translate(62px, -181px) scale(2.7);
    opacity: 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  svg * {
    animation: none !important;
  }
}
</style>
