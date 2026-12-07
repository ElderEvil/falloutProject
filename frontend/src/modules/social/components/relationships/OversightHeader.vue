<template>
  <section
    class="overseer-header flex flex-wrap items-center gap-3 border-y border-theme-primary/20 py-2"
  >
    <Icon
      icon="mdi:account-tie"
      class="h-5 w-5 shrink-0 text-theme-primary/70"
      :ariaHidden="true"
    />
    <span class="overseer-label text-xs tracking-[0.12em] text-theme-primary/80">{{ label }}</span>
    <Button
      v-if="board.overseer"
      variant="outline"
      size="sm"
      class="overseer-recall ml-auto"
      :disabled="recalling"
      aria-label="Recall Overseer"
      @click="emit('recall')"
    >
      Recall
    </Button>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'
import { oversightLabel, type PetitionBoard } from '../../models/petition'

const props = defineProps<{ board: PetitionBoard; recalling?: boolean }>()
const emit = defineEmits<{ (e: 'recall'): void }>()

const label = computed(() => oversightLabel(props.board))
</script>
