<script setup lang="ts">
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'

const props = withDefaults(
  defineProps<{
    cancelLabel: string
    confirmLabel: string
    destructive?: boolean
    confirmIcon?: string
    alignment?: 'end' | 'between' | 'equal'
    confirmDisabled?: boolean
    cancelDisabled?: boolean
    /** Explains a disabled cancel button to screen readers, which skip `disabled`. */
    cancelAriaLabel?: string
  }>(),
  {
    confirmIcon: 'mdi:check',
    alignment: 'equal',
    confirmDisabled: false,
    cancelDisabled: false,
  }
)

const actionClass =
  'h-auto min-h-11 max-w-full whitespace-normal [overflow-wrap:anywhere] compact-modal:grow compact-modal:basis-48'

const emit = defineEmits<{
  cancel: []
  confirm: []
}>()
</script>

<template>
  <div
    class="flex w-full flex-wrap gap-3"
    :class="props.alignment === 'between' ? 'justify-between' : 'justify-end'"
  >
    <Button
      :class="['modal-button cancel', actionClass, alignment === 'equal' && 'grow basis-48']"
      variant="secondary"
      size="lg"
      :disabled="cancelDisabled"
      :aria-label="cancelAriaLabel"
      @click="emit('cancel')"
    >
      <Icon icon="mdi:close" class="h-5 w-5" />
      {{ cancelLabel }}
    </Button>
    <Button
      :class="['modal-button confirm', actionClass, alignment === 'equal' && 'grow basis-48']"
      :variant="destructive ? 'destructive' : 'default'"
      size="lg"
      :disabled="confirmDisabled"
      @click="emit('confirm')"
    >
      <Icon :icon="destructive ? 'mdi:alert-circle-outline' : confirmIcon" class="h-5 w-5" />
      {{ confirmLabel }}
    </Button>
  </div>
</template>
