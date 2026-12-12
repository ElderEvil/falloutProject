<script setup lang="ts">
import { watch } from 'vue'
import { useNow } from '@/core/composables/useNow'
import { Icon } from '@iconify/vue/offline'
import { raidCountdown } from '../models/envoy'
import { useEnvoyStore } from '../stores/envoy'

const props = defineProps<{ vaultId: string }>()
const relay = useEnvoyStore()
const now = useNow()

watch(
  () => props.vaultId,
  (id, _, onCleanup) => {
    void relay.start(id, 'travel')
    onCleanup(() => relay.stop())
  },
  { immediate: true }
)
</script>

<template>
  <section
    v-if="relay.stateVaultId === vaultId && relay.travelling.length"
    aria-label="Raids in transit"
    class="mb-3 grid gap-2"
  >
    <RouterLink
      v-for="raid in relay.travelling"
      :key="raid.raid_id"
      :to="{ name: 'envoyTerminal', params: { id: vaultId }, query: { tab: 'raids' } }"
      class="flex flex-wrap items-center gap-x-3 gap-y-1 rounded border bg-surface-sunken px-3 py-2 text-sm hover:underline"
      :class="
        raid.incoming
          ? 'border-warning/60 text-warning'
          : 'border-theme-primary/40 text-theme-primary'
      "
    >
      <Icon :icon="raid.incoming ? 'mdi:shield-alert' : 'mdi:sword-cross'" class="size-5" />
      <strong
        >{{ raid.incoming ? 'INCOMING RAID FROM' : 'RAIDING' }} VAULT
        {{ raid.target_number }}</strong
      >
      <span class="tabular-nums">{{ raidCountdown(raid, now) }}</span>
      <span class="ml-auto text-xs">Open raid log →</span>
    </RouterLink>
  </section>
</template>
