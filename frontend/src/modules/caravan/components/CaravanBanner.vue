<script setup lang="ts">
import { computed, onMounted, onUnmounted, watch } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { useCountdown } from '@/core/composables/useCountdown'
import { computeRemainingSeconds, formatDuration } from '@/core/utils/time'
import { useCaravanStore } from '../stores/caravan'

/**
 * The caravan's only entry point: nothing is shown while the road is empty, so the banner
 * *appears* when a trader parks — which is how the player learns the page exists.
 */
const props = defineProps<{ vaultId: string | null }>()

const store = useCaravanStore()

const departureSeconds = computed(() => {
  const departure = store.departureAt
  return departure ? computeRemainingSeconds(departure, Date.now()) : 0
})
const { secondsLeft } = useCountdown(departureSeconds)

const departureLabel = computed(() =>
  secondsLeft.value <= 0
    ? 'packing up'
    : formatDuration(secondsLeft.value, { omitZeroHours: true, suffix: 'left' })
)

let timer: ReturnType<typeof setInterval> | null = null

async function refresh(): Promise<void> {
  if (props.vaultId) await store.load(props.vaultId)
}

onMounted(async () => {
  await refresh()
  timer = setInterval(() => void refresh(), 60_000)
})

onUnmounted(() => {
  if (timer) clearInterval(timer)
})

watch(
  () => props.vaultId,
  () => void refresh()
)
</script>

<template>
  <router-link
    v-if="store.inTown && store.merchant && props.vaultId"
    :to="`/vault/${props.vaultId}/caravan`"
    class="mb-4 flex w-full max-w-4xl items-center gap-3 rounded border-2 border-terminal-green/50 bg-surface-raised px-4 py-3 text-left text-terminal-green transition-colors hover:border-terminal-green"
  >
    <Icon icon="mdi:truck-delivery" class="h-6 w-6 shrink-0" ariaHidden="true" />
    <span class="min-w-0 flex-1">
      <span class="block text-sm font-bold tracking-[0.12em]">A CARAVAN IS IN TOWN</span>
      <span class="block truncate text-sm text-terminal-green/70">
        {{ store.merchant.name }} — trading {{ store.merchant.specialty }} · {{ departureLabel }}
      </span>
    </span>
    <span class="shrink-0 text-xs font-bold tracking-[0.12em] text-terminal-green/70">TRADE →</span>
  </router-link>
</template>
