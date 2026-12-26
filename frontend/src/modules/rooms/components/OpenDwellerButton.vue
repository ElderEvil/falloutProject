<script setup lang="ts">
import { Button } from '@/core/components/ui/button'

/** Covers a figure in a scene, so clicking the person opens their details. */
defineProps<{ name: string }>()
const emit = defineEmits<{ click: [] }>()
</script>

<template>
  <Button
    type="button"
    variant="ghost"
    class="pointer-events-auto absolute inset-0 z-10 size-full p-0 hover:bg-theme-primary/5"
    :aria-label="`Open ${name}`"
    @click="emit('click')"
  />
</template>
