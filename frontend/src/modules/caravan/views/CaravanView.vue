<script setup lang="ts">
import { computed, onMounted, onUnmounted, watch } from 'vue'
import { useRoute } from 'vue-router'
import PageContentRail from '@/core/components/common/PageContentRail.vue'
import PageHeader from '@/core/components/common/PageHeader.vue'
import VaultPageShell from '@/core/components/common/VaultPageShell.vue'
import TerminalLoadingState from '@/core/components/common/TerminalLoadingState.vue'
import { useToast } from '@/core/composables/useToast'
import CaravanShop from '../components/CaravanShop.vue'
import { useCaravanStore } from '../stores/caravan'

const route = useRoute()
const store = useCaravanStore()
const toast = useToast()

const vaultId = computed(() => route.params.id as string)

async function refresh(): Promise<void> {
  await store.load(vaultId.value)
}

async function buy(itemName: string, quantity: number): Promise<void> {
  const receipt = await store.buy(itemName, quantity)
  if (receipt)
    toast.success(`${receipt.quantity} × ${receipt.item_name} for ${receipt.caps_spent} caps`)
}

let timer: ReturnType<typeof setInterval> | null = null

onMounted(async () => {
  await refresh()
  // The schedule is derived server-side, so a slow tick is enough to notice the trader leave.
  timer = setInterval(() => void refresh(), 60_000)
})

onUnmounted(() => {
  if (timer) clearInterval(timer)
})

watch(vaultId, () => void refresh())
</script>

<template>
  <div class="relative min-h-screen bg-terminal-background font-mono text-terminal-green">
    <VaultPageShell flicker>
      <PageContentRail class="flex flex-col gap-6">
        <PageHeader
          title="Caravan"
          icon="mdi:truck-delivery"
          subtitle="A trader parks on the road while the caps last"
        />

        <TerminalLoadingState v-if="store.loading && !store.state" message="Hailing the road..." />

        <CaravanShop
          v-else-if="store.state"
          :state="store.state"
          :busy-item="store.buying"
          @buy="buy"
        />
      </PageContentRail>
    </VaultPageShell>
  </div>
</template>
