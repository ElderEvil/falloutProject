<template>
  <span class="planter" aria-hidden="true" />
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
</style>
