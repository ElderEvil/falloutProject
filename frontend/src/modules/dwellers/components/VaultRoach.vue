<script setup lang="ts">
defineProps<{ biting: boolean; alternate: boolean }>()
</script>

<template>
  <svg
    width="200"
    height="100"
    viewBox="0 0 200 100"
    v-bind="{ 'data-creature': 'radroach' }"
    :class="{ biting, alternate }"
    stroke="var(--ink)"
    stroke-width="3"
    stroke-linejoin="round"
    stroke-linecap="round"
    fill="var(--shell)"
  >
    <!-- Near fore and hind legs move with the far middle leg. -->
    <template v-for="side in [0, 1]" :key="side">
      <g :transform="side ? 'translate(0 0)' : 'translate(-17 -4)'">
        <g v-for="(x, i) in [84, 105, 141]" :key="x" :transform="`translate(${x} 58)`">
          <g v-bind="{ 'data-leg': i }" :class="{ opposite: (side + i) % 2 }">
            <g :transform="i === 0 ? 'scale(-1 1)' : 'scale(1 1)'">
              <path d="M-4 3 Q7 -12 20 -9 L24 -4 L16 3 L1 9 Z" />
              <g transform="translate(20 -5)">
                <path
                  class="shin"
                  d="M-5 0 Q-2 -7 4 -2 L11 12 L16 11 L13 18 L22 36 L32 40 L18 41 L5 20 L0 20 L2 15 Z"
                  :fill="side ? 'var(--copper)' : 'var(--shade)'"
                />
              </g>
            </g>
          </g>
        </g>
      </g>
      <g v-if="!side">
        <path d="M53 58 Q85 8 147 31 Q172 36 192 63 Q124 89 53 68 Z" fill="var(--shade)" />
        <path d="M59 49 Q101 5 162 38 L192 63 Q140 50 103 64 Z" />
        <path d="M97 26 Q117 30 128 58 M127 25 Q151 35 158 57 M73 40 L101 57" fill="none" />
        <path d="M61 40 Q114 0 171 44 Q114 20 61 48" fill="var(--glint)" stroke="none" />
        <path d="M37 53 Q42 17 77 24 Q99 29 105 60 L79 55 L59 63 Z" fill="var(--copper)" />
        <path d="M41 42 Q61 15 87 36 L63 33 Z" fill="var(--glint)" stroke="none" />
        <g transform="translate(41 42)" stroke-width="2.5" fill="none">
          <path class="feeler" d="M0 0 Q8 -22 44 -34" />
          <path class="feeler near" d="M0 0 Q-16 -28 -38 -23" />
        </g>
        <g transform="translate(43 60)">
          <path class="jaw" d="M0 0 L-9 17 L-23 14 L-11 8 L-9 -1 Z" fill="var(--glint)" />
          <path d="M-19 1 Q-17 -20 1 -21 Q26 -16 13 7 L5 12 L-6 3 L-21 9 Z" />
          <path d="M-12 -9 L6 -3 Q-7 10 -12 -9" fill="var(--glint)" />
        </g>
      </g>
    </template>
  </svg>
</template>

<style scoped>
svg {
  --ink: var(--color-surface-sunken);
  --copper: var(--color-warning);
  --shell: color-mix(in srgb, var(--copper) 65%, var(--ink));
  --shade: color-mix(in srgb, var(--copper) 32%, var(--ink));
  --glint: color-mix(in srgb, var(--copper) 32%, white);
  --step: calc(0.52s / var(--tempo));
  overflow: visible;
}
.biting {
  --step: calc(0.2s / var(--tempo));
}
[data-leg],
.shin,
.feeler,
.jaw {
  transform-origin: 0 0;
  animation: stride var(--step) linear infinite var(--play);
}
.shin {
  animation-name: bend;
}
.opposite,
.opposite .shin,
.alternate [data-leg],
.alternate .shin {
  animation-delay: calc(-0.5 * var(--step));
}
.alternate .opposite,
.alternate .opposite .shin {
  animation-delay: 0s;
}
.feeler {
  animation: scan calc(0.65s / var(--tempo)) ease-in-out infinite alternate var(--play);
}
.near {
  animation-direction: alternate-reverse;
}
.jaw {
  animation-name: snap;
  animation-play-state: paused;
}
.biting .jaw {
  animation-play-state: var(--play);
}
@keyframes stride {
  18% {
    transform: translateY(-6px) rotate(-9deg);
  }
  42% {
    transform: rotate(5deg);
  }
  65%,
  100% {
    transform: none;
  }
}
@keyframes bend {
  23% {
    transform: rotate(17deg);
  }
  50%,
  100% {
    transform: none;
  }
}
@keyframes scan {
  from {
    transform: rotate(-8deg);
  }
  to {
    transform: rotate(12deg);
  }
}
@keyframes snap {
  45% {
    transform: rotate(-38deg);
  }
}
</style>
