<script setup lang="ts">
/** One labelled line of a quest's facts; the fixed label column keeps stacked rows aligned. */
defineProps<{ label: string }>()
</script>

<template>
  <div class="flex items-start gap-2 text-sm leading-5">
    <span class="w-18 shrink-0 text-xs leading-5 font-bold uppercase text-theme-accent">{{
      label
    }}</span>
    <slot />
  </div>
</template>
