<script setup lang="ts">
import { Icon } from '@iconify/vue/offline'
import type { OrderOption } from '../../models/petition'

/** What an order gives and what it costs, one line each. */
defineProps<{ effects: OrderOption['effects']; exact?: boolean }>()
</script>

<template>
  <ul class="flex flex-col gap-1 text-sm">
    <li
      v-for="effect in effects"
      :key="effect.text"
      class="order-effect flex items-center gap-2"
      :class="effect.gain ? 'text-theme-primary' : 'text-warning'"
    >
      <span class="w-9 shrink-0 text-xs">{{ effect.gain ? 'Gain' : 'Cost' }}</span>
      <Icon
        :icon="effect.rising ? 'mdi:arrow-up-bold' : 'mdi:arrow-down-bold'"
        class="size-4 shrink-0"
        :ariaHidden="true"
      />
      <span>{{ effect.text }}<template v-if="exact"> ({{ effect.amount }})</template></span>
    </li>
  </ul>
</template>
