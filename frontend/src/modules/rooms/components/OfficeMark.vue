<script setup lang="ts">
import { computed } from 'vue'
import { useNow } from '@/core/composables/useNow'
import { officeHint } from '@/modules/social/models/petition'
import { usePetitionBoardStore } from '@/modules/social/stores/petitionBoard'
import { useVaultStore } from '@/modules/vault/stores/vault'

/** The "!" on the Office tile, and the decision it stands for on hover or focus. */
const boardStore = usePetitionBoardStore()
const vaultStore = useVaultStore()
const now = useNow(30_000)
const hint = computed(
  () => officeHint(boardStore.boardFor(vaultStore.activeVaultId ?? ''), now.value)?.text
)
</script>

<template>
  <template v-if="hint">
    <span class="office-mark" aria-hidden="true">!</span>
    <span class="office-hint">{{ hint }}</span>
  </template>
</template>

<style scoped>
/* Below the tier, which owns the corner. */
.office-mark {
  position: absolute;
  top: 1.4rem;
  right: 6px;
  width: 22px;
  border-radius: 50%;
  background: var(--color-warning);
  color: #000;
  font-weight: 700;
  line-height: 22px;
  z-index: 6;
}

.office-hint {
  position: absolute;
  inset: auto 0 0;
  padding-block: 2px;
  background: rgb(0 0 0 / 0.85);
  color: var(--color-warning);
  font-size: 0.75rem;
  opacity: 0;
  z-index: 6;
}

:global(.built-room:is(:hover, :focus-visible) .office-hint) {
  opacity: 1;
}
</style>
