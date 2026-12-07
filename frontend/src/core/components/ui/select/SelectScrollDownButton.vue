<script setup lang="ts">
import type { SelectScrollDownButtonProps } from 'reka-ui'

import type { HTMLAttributes } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { reactiveOmit } from '@vueuse/core'
import { SelectScrollDownButton, useForwardProps } from 'reka-ui'
import { cn } from '@/core/utils/cn'

const props = defineProps<SelectScrollDownButtonProps & { class?: HTMLAttributes['class'] }>()

const delegatedProps = reactiveOmit(props, 'class')

const forwardedProps = useForwardProps(delegatedProps)
</script>

<template>
  <!-- @vue-ignore -->
  <SelectScrollDownButton
    data-slot="select-scroll-down-button"
    v-bind="forwardedProps"
    :class="
      cn(
        'bg-popover z-10 flex cursor-default items-center justify-center py-1 [&_svg:not([class*=size-])]:size-4',
        props.class
      )
    "
  >
    <slot>
      <Icon icon="mdi:chevron-down" />
    </slot>
  </SelectScrollDownButton>
</template>
