<script setup lang="ts">
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'

const props = withDefaults(
  defineProps<{
    cancelLabel: string
    confirmLabel: string
    confirmIcon?: string
    alignment?: 'end' | 'between'
    confirmDisabled?: boolean
    cancelDisabled?: boolean
    /** Explains a disabled cancel button to screen readers, which skip `disabled`. */
    cancelAriaLabel?: string
  }>(),
  {
    confirmIcon: 'mdi:check',
    alignment: 'end',
    confirmDisabled: false,
    cancelDisabled: false,
  }
)

const emit = defineEmits<{
  cancel: []
  confirm: []
}>()
</script>

<template>
  <div
    class="flex w-full max-sm:flex-col gap-3"
    :class="props.alignment === 'between' ? 'justify-between' : 'justify-end'"
  >
    <Button
      class="modal-button cancel shrink-0 whitespace-nowrap max-sm:w-full"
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
      class="modal-button confirm shrink-0 whitespace-nowrap max-sm:w-full"
      variant="default"
      size="lg"
      :disabled="confirmDisabled"
      @click="emit('confirm')"
    >
      <Icon :icon="confirmIcon" class="h-5 w-5" />
      {{ confirmLabel }}
    </Button>
  </div>
</template>
