<script setup lang="ts">
import { Button } from '@/core/components/ui/button'

withDefaults(
  defineProps<{
    error: string | null
    showSkeleton: boolean
    /** Headline for a failed load, e.g. "Caps history unavailable". */
    errorTitle: string
    /** Replaces the whole body when there is nothing to show yet. */
    emptyText?: string
  }>(),
  { emptyText: undefined }
)

const emit = defineEmits<{ retry: [] }>()
</script>

<template>
  <div v-if="showSkeleton" class="vault-widget-skeleton space-y-3" aria-hidden="true">
    <slot name="skeleton" />
  </div>

  <div v-else-if="error" class="space-y-3 rounded-md border border-danger/50 p-4" role="alert">
    <p class="text-sm font-bold text-danger">{{ errorTitle }}</p>
    <p class="text-xs text-theme-primary/70">{{ error }}</p>
    <Button variant="outline" size="sm" @click="emit('retry')">Retry</Button>
  </div>

  <p
    v-else-if="emptyText"
    class="rounded-md border border-theme-primary/20 bg-surface-sunken p-4 text-sm text-theme-primary/70"
  >
    {{ emptyText }}
  </p>

  <slot v-else />
</template>
