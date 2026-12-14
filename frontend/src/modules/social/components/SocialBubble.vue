<script setup lang="ts">
import { Button } from '@/core/components/ui/button'
import type { AmbientTone } from '../models/ambient'
import { toneVar } from '../models/ambient'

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
    :aria-label="`${text}. Dismiss`"
    @click.stop="$emit('dismiss')"
  >
    {{ text }}
  </Button>
</template>

<style scoped>
/* Lives inside the dweller band (.room-content clips overflow), so it flows in
   the band like the ambient chip and never floats outside the room card. */
.social-bubble {
  flex: none;
  align-self: center;
  max-width: 8.5rem;
  overflow: hidden;
  padding: 0 0.3rem;
  border: 1px solid color-mix(in srgb, var(--ambient-tone) 55%, transparent);
  border-radius: 3px;
  background: color-mix(in srgb, var(--ambient-tone) 14%, rgb(0 0 0 / 0.85));
  color: var(--ambient-tone);
  font-family: 'Courier New', monospace;
  font-size: 0.55rem;
  letter-spacing: 0.04em;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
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
