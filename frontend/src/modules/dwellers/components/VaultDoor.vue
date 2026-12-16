<script setup lang="ts">
import type { DwellerShort } from '../models/dweller'
import DwellerPortrait from './DwellerPortrait.vue'

defineProps<{ explorers: DwellerShort[] }>()
</script>

<template>
  <div class="relative min-h-14">
    <div
      v-bind="{ 'data-vault-door': '' }"
      class="pointer-events-none absolute bottom-2 left-0 size-10 rounded-full bg-surface-sunken"
      aria-hidden="true"
    >
      <svg
        viewBox="0 0 40 40"
        class="size-full text-theme-primary"
        fill="var(--color-surface-sunken)"
        stroke="currentColor"
      >
        <g transform="translate(20 20)">
          <rect
            v-for="n in 6"
            :key="n"
            x="-3"
            y="-19"
            width="6"
            height="38"
            :transform="`rotate(${n * 30})`"
          />
          <circle r="16" />
          <circle r="12" />
          <path d="M-12 0H12M0 -12V12" />
          <circle r="5" />
        </g>
      </svg>
    </div>
    <!-- Returning explorers can be idle with no room to supply their portrait. -->
    <div
      v-for="d in explorers"
      :key="d.id"
      v-bind="{ 'data-explorer': d.id }"
      class="invisible absolute bottom-2 left-0 size-10"
      aria-hidden="true"
    >
      <DwellerPortrait
        :thumbnail-url="d.thumbnail_url"
        alt=""
        image-class="size-full object-cover"
        fallback-class="size-10 text-theme-primary"
      />
    </div>
    <slot />
  </div>
</template>
