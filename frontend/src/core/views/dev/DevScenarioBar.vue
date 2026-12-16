<script setup lang="ts" generic="T extends string">
import { Button } from '@/core/components/ui/button'

defineProps<{ label: string; options: readonly { id: T; label: string }[] }>()
const selected = defineModel<T>({ required: true })
</script>

<template>
  <nav :aria-label="label" class="flex flex-wrap items-center gap-2">
    <span class="mr-1 text-xs text-theme-primary/60">{{ label }}</span>
    <Button
      v-for="option in options"
      :key="option.id"
      size="sm"
      :variant="option.id === selected ? 'default' : 'outline'"
      :aria-pressed="option.id === selected"
      @click="selected = option.id"
    >
      {{ option.label }}
    </Button>
  </nav>
</template>
