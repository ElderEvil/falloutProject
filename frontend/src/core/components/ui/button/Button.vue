<script setup lang="ts">
import type { PrimitiveProps } from 'reka-ui'
import type { HTMLAttributes } from 'vue'
import type { ButtonVariants } from '.'
import { computed, useAttrs } from 'vue'
import { Primitive } from 'reka-ui'
import { cn } from '@/core/utils/cn'
import { buttonVariants } from '.'

interface Props extends PrimitiveProps {
  variant?: ButtonVariants['variant']
  size?: ButtonVariants['size']
  class?: HTMLAttributes['class']
  disabled?: boolean
  id?: string
  'aria-label'?: string
  'aria-disabled'?: boolean
  ariaDisabled?: boolean
  'aria-describedby'?: string
  ariaDescribedby?: string
  'aria-controls'?: string
  ariaControls?: string
  ariaLabel?: string
  'aria-expanded'?: boolean
  ariaExpanded?: boolean
  'aria-pressed'?: boolean
  ariaPressed?: boolean
  // Popup/disclosure triggers need these; they ride the attrs spread at runtime,
  // the type just has to admit them under strictTemplates.
  'aria-haspopup'?: string
  ariaHaspopup?: string
  role?: string
  title?: string
  type?: string
}

const props = withDefaults(defineProps<Props>(), {
  as: 'button',
})

const emit = defineEmits<{
  (e: 'click', event: MouseEvent): void
}>()

// A single `<Primitive>` root (no leading `@vue-ignore` comment) keeps this
// component composable with Reka `asChild` triggers such as TooltipTrigger,
// which resolve the child's `$el` and inject pointer/focus handlers. Every
// attribute is passed through one v-bind object so `strictTemplates` still
// accepts the extra data-/aria- attributes on `Primitive`.
const attrs = useAttrs()
const rootAttrs = computed<Record<string, unknown>>(() => ({
  'data-slot': 'button',
  'data-variant': props.variant,
  'data-size': props.size,
  disabled: props.disabled,
  id: props.id,
  type: props.type,
  'aria-label': props.ariaLabel ?? props['aria-label'],
  'aria-disabled': props.ariaDisabled ?? props['aria-disabled'],
  'aria-describedby': props.ariaDescribedby ?? props['aria-describedby'],
  'aria-controls': props.ariaControls ?? props['aria-controls'],
  'aria-expanded': props.ariaExpanded ?? props['aria-expanded'],
  'aria-haspopup': props.ariaHaspopup ?? props['aria-haspopup'],
  'aria-pressed': props.ariaPressed ?? props['aria-pressed'],
  role: props.role,
  title: props.title,
  onClick: (event: MouseEvent) => emit('click', event),
  class: cn(buttonVariants({ variant: props.variant, size: props.size }), props.class),
  ...attrs,
}))
</script>

<template>
  <Primitive :as="as" :as-child="asChild" v-bind="rootAttrs">
    <slot />
  </Primitive>
</template>
