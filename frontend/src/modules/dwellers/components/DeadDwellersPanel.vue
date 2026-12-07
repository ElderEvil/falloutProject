<script setup lang="ts">
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'
import TerminalEmptyState from '@/core/components/common/TerminalEmptyState.vue'
import type { DwellerDead } from '@/modules/dwellers/models/dweller'
import { DeadDwellerCard } from './death'

defineProps<{
  dwellers: DwellerDead[]
  isLoading: boolean
  revivingDwellers: Record<string, boolean>
}>()

const emit = defineEmits<{
  (e: 'revive', dwellerId: string): void
  (e: 'view-details', dwellerId: string): void
  (e: 'view-graveyard'): void
}>()
</script>

<template>
  <section>
    <div class="mb-6 flex w-full justify-end">
      <Button variant="secondary" size="sm" @click="emit('view-graveyard')">
        <Icon icon="mdi:grave-stone" class="mr-2 h-4 w-4" />
        View Graveyard
      </Button>
    </div>

    <div v-if="isLoading" class="w-full py-12 text-center">
      <Icon icon="mdi:loading" class="mx-auto h-12 w-12 animate-spin text-theme-primary" />
      <p class="mt-4 text-theme-primary/60">Loading deceased dwellers...</p>
    </div>

    <TerminalEmptyState
      v-else-if="dwellers.length === 0"
      icon="mdi:emoticon-happy"
      title="No Dead Dwellers"
      description="All dwellers are alive and well. Check the graveyard for permanently deceased."
    >
      <template #actions>
        <Button variant="secondary" size="sm" @click="emit('view-graveyard')">
          <Icon icon="mdi:grave-stone" class="mr-2 h-4 w-4" />
          View Graveyard
        </Button>
      </template>
    </TerminalEmptyState>

    <div v-else class="w-full dead-dweller-grid">
      <DeadDwellerCard
        v-for="dweller in dwellers"
        :key="dweller.id"
        :dweller="dweller"
        :loading="revivingDwellers[dweller.id]"
        @revive="emit('revive', $event)"
        @view-details="emit('view-details', $event)"
      />
    </div>
  </section>
</template>

<style scoped>
.dead-dweller-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(320px, 1fr));
  gap: 1.5rem;
  width: 100%;
}
@media (max-width: 640px) {
  .dead-dweller-grid {
    grid-template-columns: 1fr;
    gap: 1rem;
  }
}
</style>
