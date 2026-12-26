<script setup lang="ts">
import { ref, useTemplateRef } from 'vue'
import { onClickOutside } from '@vueuse/core'
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'

/** A "⋯" button that opens a short list of rarely used actions. Put `Button`s with role="menuitem" inside. */
defineProps<{
  label: string
  /** Open upwards, for a menu at the bottom of a window. */ up?: boolean
}>()

const open = ref(false)
const root = useTemplateRef<HTMLElement>('root')
onClickOutside(root, () => (open.value = false))

/** Close the menu alone: the window around it listens for the same key. */
function onEscape(event: KeyboardEvent): void {
  if (!open.value) return
  event.stopPropagation()
  open.value = false
  root.value?.querySelector('button')?.focus()
}
</script>

<template>
  <div ref="root" class="overflow-menu" @keydown.esc="onEscape">
    <Button
      type="button"
      variant="outline"
      size="icon-sm"
      aria-haspopup="menu"
      :aria-expanded="open"
      :aria-label="label"
      :title="label"
      @click="open = !open"
    >
      <Icon icon="mdi:dots-vertical" />
    </Button>
    <div v-show="open" class="menu" :class="{ up }" role="menu" @click="open = false">
      <slot />
    </div>
  </div>
</template>

<style scoped>
.overflow-menu {
  position: relative;
}

.menu {
  position: absolute;
  top: calc(100% + 0.35rem);
  right: 0;
  z-index: 30;
  display: flex;
  flex-direction: column;
  min-width: 10rem;
  padding: 0.25rem;
  border: 1px solid var(--color-theme-primary);
  border-radius: 4px;
  background: var(--color-surface-sunken);
  box-shadow: 0 4px 18px rgba(0, 0, 0, 0.6);
}

.menu.up {
  top: auto;
  bottom: calc(100% + 0.35rem);
}

.menu > :slotted(*) {
  justify-content: flex-start;
  white-space: nowrap;
}
</style>
