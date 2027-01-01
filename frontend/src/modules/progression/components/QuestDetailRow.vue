<script setup lang="ts">
/** One labelled line of a quest's facts; the fixed label column keeps stacked rows aligned. */
defineProps<{ label: string }>()
</script>

<template>
  <div class="flex items-start gap-3 text-base leading-6">
    <span class="w-20 shrink-0 text-sm leading-6 font-bold uppercase text-theme-accent">{{
      label
    }}</span>
    <slot />
  </div>
</template>
