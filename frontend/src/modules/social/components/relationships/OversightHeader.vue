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
      v-if="board.overseer && !governed"
      variant="outline"
      size="sm"
      class="overseer-recall ml-auto"
      :disabled="recalling"
      aria-label="Recall Overseer"
      @click="emit('recall')"
    >
      Recall
    </Button>
    <p v-if="clock" class="election-clock w-full text-xs text-theme-primary/70">
      {{ clock }}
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
  assemblyClockLabel,
  assemblyRecordLabel,
  electionClockLabel,
  electionTallyLabel,
  oversightLabel,
  selfGoverned,
  type PetitionBoard,
} from '../../models/petition'

const props = defineProps<{ board: PetitionBoard; recalling?: boolean }>()
const emit = defineEmits<{ (e: 'recall'): void }>()

const label = computed(() => oversightLabel(props.board))
const now = useNow(30_000)
const governed = computed(() => selfGoverned(props.board))
const clock = computed(() => {
  const { election, assembly } = props.board
  if (election) return `Residents elect the Overseer · ${electionClockLabel(election, now.value)}`
  if (assembly) return `Residents rule by assembly · ${assemblyClockLabel(assembly, now.value)}`
  return null
})
const tally = computed(() => {
  const { election, assembly } = props.board
  if (election) return electionTallyLabel(election)
  return assembly ? assemblyRecordLabel(assembly) : null
})
</script>
