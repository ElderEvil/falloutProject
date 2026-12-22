<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'
import { useNow } from '@/core/composables/useNow'
import { tollMinutesLeft } from '../composables/useExplorationProgress'
import type { PendingToll, TollChoice } from '../api/exploration'

const props = defineProps<{
  toll: PendingToll
  /** The vault's caps; null while unknown, which leaves Pay enabled for the server to judge. */
  caps: number | null
  busy?: boolean
}>()

const emit = defineEmits<{ answer: [choice: TollChoice] }>()

const now = useNow(30_000)
const minutesLeft = computed(() => tollMinutesLeft(props.toll.deadline, now.value))
const canPay = computed(() => props.caps === null || props.caps >= props.toll.toll)
const gang = computed(() => ['country road', 'highway', 'highway junction'][props.toll.tier - 1])
</script>

<template>
  <section
    class="mb-4 rounded-lg border-2 border-warning bg-terminal-background p-4 shadow-[0_0_20px_var(--color-theme-glow)]"
  >
    <h3 class="mb-1 flex items-center text-base font-bold text-warning">
      <Icon icon="mdi:boom-gate" class="mr-2 h-5 w-5" />
      Raider tollbooth
    </h3>
    <p class="mb-3 text-sm text-theme-primary/80">
      A gang holds this {{ gang }} and wants {{ toll.toll }} caps to let your dweller pass. With no
      answer in {{ minutesLeft }} min, they go around it.
    </p>
    <div class="grid grid-cols-1 gap-2 sm:grid-cols-3">
      <Button :disabled="busy || !canPay" @click="emit('answer', 'pay')">
        <Icon icon="mdi:bottle-tonic-outline" class="h-4 w-4" />
        Pay {{ toll.toll }} caps
      </Button>
      <Button variant="destructive" :disabled="busy" @click="emit('answer', 'fight')">
        <Icon icon="mdi:sword-cross" class="h-4 w-4" />
        Fight
      </Button>
      <Button variant="secondary" :disabled="busy" @click="emit('answer', 'detour')">
        <Icon icon="mdi:sign-direction" class="h-4 w-4" />
        Detour
      </Button>
    </div>
    <p v-if="!canPay" class="mt-2 text-xs text-theme-primary/70">
      The vault has {{ caps }} caps: not enough to pay.
    </p>
    <p class="mt-2 text-xs text-theme-primary/60">
      Fighting can wound but never kill; losing means a detour. A detour takes longer.
    </p>
  </section>
</template>
