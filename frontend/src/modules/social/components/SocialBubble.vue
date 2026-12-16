<script setup lang="ts">
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'
import type { AmbientTone } from '../models/ambient'
import { toneIcon, toneVar } from '../models/ambient'

defineProps<{
  text: string
  tone: AmbientTone
}>()

defineEmits<{ dismiss: [] }>()
</script>

<template>
  <Button
    type="button"
    variant="ghost"
    class="social-bubble"
    :style="{ '--ambient-tone': toneVar(tone) }"
    :title="text"
    :aria-label="`${text}. Dismiss`"
    @click.stop="$emit('dismiss')"
  >
    <Icon :icon="toneIcon(tone)" class="size-3.5" :ariaHidden="true" />
  </Button>
</template>

<style scoped>
/* Lives inside the dweller band (.room-content clips overflow), so it flows in
   the band like the ambient chip and never floats outside the room card. */
.social-bubble {
  flex: none;
  align-self: center;
  height: auto;
  padding: 0.15rem;
  border: 1px solid color-mix(in srgb, var(--ambient-tone) 55%, transparent);
  border-radius: 999px;
  background: color-mix(in srgb, var(--ambient-tone) 14%, rgb(0 0 0 / 0.85));
  color: var(--ambient-tone);
  cursor: pointer;
  animation: bubble-in 0.3s ease-out both;
}

@keyframes bubble-in {
  from {
    opacity: 0;
    transform: translateY(2px);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .social-bubble {
    animation: none;
  }
}
</style>
