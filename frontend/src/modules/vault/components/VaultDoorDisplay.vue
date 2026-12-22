<script setup lang="ts">
defineProps<{
  number?: string
  busy?: boolean
  boosted: boolean
  survival: boolean
  experiment: boolean
}>()
defineEmits<{ tick: [] }>()
</script>

<template>
  <svg
    viewBox="0 0 360 244"
    fill="none"
    stroke="currentColor"
    aria-hidden="true"
    class="w-full motion-safe:transition-colors"
    :class="
      survival
        ? 'text-warning'
        : experiment
          ? 'text-info'
          : boosted
            ? 'text-pit-amber'
            : 'text-theme-primary'
    "
  >
    <g opacity=".22">
      <path v-for="i in 17" :key="i" :d="`M${i * 20} 12v220`" />
      <path v-for="i in 11" :key="i" :d="`M8 ${i * 20}h344`" />
    </g>
    <path d="M6 30V8h22m304 0h22v22M6 214v22h22m304 0h22v-22" stroke-width="2" />
    <g v-for="side in [1, -1]" :key="side" :transform="`translate(180 122) scale(${side} 1)`">
      <path
        d="M72 -64h36l17 17h38m-90 111h35l17-17h38M82-32h54l8 8h20v48h-20l-8 8H82"
        opacity=".55"
      />
      <path d="M90-16h42m-42 16h54M90 16h42" stroke-width="5" />
      <g v-if="survival" stroke-width="5">
        <path v-for="i in 5" :key="i" :d="`M${103 + i * 9} 82l8-16`" />
      </g>
      <path v-else d="M119 80h35m-26-7h26m-17-7h17" opacity=".65" />
      <circle
        v-for="i in 3"
        :key="i"
        :cx="116 + i * 12"
        cy="-72"
        r="3"
        fill="currentColor"
        class="motion-safe:animate-pulse"
      />
    </g>
    <g transform="translate(180 122)">
      <circle r="110" class="fill-surface-sunken" opacity=".88" />
      <circle r="105" stroke-dasharray="1 4.5" stroke-width="5" opacity=".65" />
      <g
        class="motion-safe:animate-[spin_90s_linear_infinite]"
        :class="{ 'motion-safe:[animation-duration:5s]': busy }"
      >
        <g v-for="i in 12" :key="i" :transform="`rotate(${i * 30})`">
          <path d="M-15-81l4-15h22l4 15" fill="currentColor" fill-opacity=".24" stroke-width="2" />
          <circle cy="-76" r="2.5" fill="currentColor" />
          <path d="M-7-66l1 14h12l1-14" fill="currentColor" fill-opacity=".35" />
        </g>
        <circle r="83" stroke-width="2" />
        <circle r="69" stroke-width="3" />
      </g>
      <circle r="49" stroke-width="2" fill="currentColor" fill-opacity=".08" />
      <circle r="44" stroke-dasharray="44 2" opacity=".65" />
      <svg
        v-if="number"
        :key="number"
        x="-33"
        y="-16"
        width="66"
        height="32"
        overflow="hidden"
        fill="currentColor"
        stroke="none"
        text-anchor="middle"
        class="text-3xl font-bold"
      >
        <g
          v-for="(digit, index) in number"
          :key="index"
          @animationend.self="$emit('tick')"
          class="motion-safe:animate-in motion-safe:slide-in-from-top-[128px] motion-safe:ease-out"
          :class="['duration-500', 'duration-[650ms]', 'duration-[800ms]'][index]"
        >
          <text v-for="offset in 5" :key="offset" :x="11 + index * 22" :y="26 + (offset - 1) * 32">
            {{ (Number(digit) + offset - 1) % 10 }}
          </text>
        </g>
      </svg>
      <path v-else d="M-25-19h13L0 9l12-28h13L5 24H-5zM-7-19H7L0-3z" fill="currentColor" />
      <g v-if="boosted" fill="none" stroke-width="3">
        <path v-for="i in 3" :key="i" :d="`M-10 ${-33 + i * 5}l10-5 10 5`" />
      </g>
      <g v-if="survival" transform="translate(0 -29)" fill="currentColor" stroke="none">
        <path
          fill-rule="evenodd"
          d="M-6 5Q-11 3-10-2Q-10-10 0-10T10-2Q11 3 6 5V9H3V6H1V9H-1V6H-3V9H-6ZM-8-2l6 1v3h-5zm16 0L2-1v3h5z"
        />
      </g>
      <g
        v-if="experiment"
        transform="translate(0 28)"
        class="text-info"
        stroke-width="2"
        stroke-linejoin="round"
      >
        <path d="M-5-9H5M-3-9V-3L-9 7H9L3-3V-9M-6 2H6" />
        <circle cy="4" r="1.5" fill="currentColor" />
      </g>
    </g>
  </svg>
</template>
