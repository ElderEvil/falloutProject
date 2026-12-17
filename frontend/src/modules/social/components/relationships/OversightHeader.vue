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
      v-if="board.overseer && !board.election"
      variant="outline"
      size="sm"
      class="overseer-recall ml-auto"
      :disabled="recalling"
      aria-label="Recall Overseer"
      @click="emit('recall')"
    >
      Recall
    </Button>
    <p v-if="board.election" class="election-clock w-full text-xs text-theme-primary/70">
      Residents elect the Overseer · {{ clock }}
    </p>
    <p v-if="tally" class="election-tally w-full text-xs text-theme-primary/60">
      {{ tally }}
    </p>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'
import { useNow } from '@/core/composables/useNow'
import {
  electionClockLabel,
  electionTallyLabel,
  oversightLabel,
  type PetitionBoard,
} from '../../models/petition'

const props = defineProps<{ board: PetitionBoard; recalling?: boolean }>()
const emit = defineEmits<{ (e: 'recall'): void }>()

const label = computed(() => oversightLabel(props.board))
const now = useNow(30_000)
const clock = computed(() =>
  props.board.election ? electionClockLabel(props.board.election, now.value) : null
)
const tally = computed(() =>
  props.board.election ? electionTallyLabel(props.board.election) : null
)
</script>
