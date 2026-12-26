<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { useGameBalance } from '@/core/composables/useGameBalance'
import { useNow } from '@/core/composables/useNow'
import { apprenticeProgress } from '@/modules/dwellers/models/apprentice'
import { getAbilityConfig, type DwellerShort } from '@/modules/dwellers/models/dweller'

const props = defineProps<{
  ability?: string | null
  roomTier: number
  apprentice?: DwellerShort
}>()

const now = useNow(30_000)
const { training, juniorWorkerOutput } = useGameBalance()
const output = computed(() =>
  juniorWorkerOutput.value > 0
    ? `adds ${Math.round(juniorWorkerOutput.value * 100)}% of a worker’s output`
    : ''
)
const skill = computed(
  () => getAbilityConfig(props.apprentice?.apprentice_stat ?? props.ability)?.label ?? 'a skill'
)
const learning = computed(() =>
  props.apprentice
    ? apprenticeProgress(props.apprentice, props.roomTier, now.value, training.value)
    : null
)
</script>

<template>
  <p class="flex items-start gap-2 text-xs text-muted-foreground">
    <Icon icon="mdi:school-outline" class="size-4 shrink-0" aria-hidden="true" />
    <span v-if="apprentice && learning">
      <strong class="text-theme-primary"
        >{{ apprentice.first_name }} is learning {{ skill }}</strong
      >
      <template v-if="learning.currentStat < 10"
        >: {{ learning.currentStat }} → {{ learning.targetStat
        }}{{ learning.timeRemaining && ` · ${learning.timeRemaining}` }}</template
      ><template v-else> (maxed)</template><template v-if="output"> and {{ output }}</template>.
    </span>
    <span v-else>
      <strong class="text-theme-primary">Apprentice spot (optional)</strong> · A child or teen
      learns {{ skill }} here{{ output && ` and ${output}` }}. They don’t take a worker spot.
    </span>
  </p>
</template>
