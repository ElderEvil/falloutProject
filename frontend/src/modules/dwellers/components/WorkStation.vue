<script setup lang="ts">
// The prop a resident works at: shared by the vault grid and the room preview.
defineProps<{ planter?: boolean }>()
</script>

<template>
  <span :class="planter ? 'planter' : 'work-panel'" aria-hidden="true" />
</template>

<style scoped>
.planter {
  position: absolute;
  bottom: 5px;
  translate: -50% 0;
  border-radius: 0 0 30% 30%;
  background: var(--color-surface-warm-hover);
  border-top: 2px solid var(--color-warning);
  pointer-events: none;
}
.planter::before,
.planter::after {
  content: '';
  position: absolute;
  bottom: 100%;
  width: 48%;
  height: 110%;
  background: var(--color-success);
  border-radius: 0 100%;
}
.planter::after {
  right: 0;
  scale: -1 1;
}
.work-panel {
  position: absolute;
  bottom: 5px;
  translate: -50% 0;
  background: linear-gradient(
    90deg,
    transparent 22%,
    color-mix(in srgb, var(--color-muted-foreground) 28%, var(--color-surface-raised)) 22% 68%,
    var(--color-surface-raised) 68% 80%,
    transparent 80%
  );
  pointer-events: none;
}
.work-panel::before {
  content: '';
  display: block;
  height: 34%;
  border-radius: 2px;
  border: 2px solid
    color-mix(in srgb, var(--color-muted-foreground) 32%, var(--color-surface-raised));
  background: linear-gradient(
    var(--color-surface-sunken) 35%,
    var(--color-success) 35% 52%,
    var(--color-surface-sunken) 52%
  );
  box-shadow: 0 2px var(--color-surface-dark);
}
</style>
