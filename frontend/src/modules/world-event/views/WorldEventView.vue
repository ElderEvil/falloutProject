<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import { Icon } from '@iconify/vue/offline'
import PageContentRail from '@/core/components/common/PageContentRail.vue'
import PageHeader from '@/core/components/common/PageHeader.vue'
import VaultPageShell from '@/core/components/common/VaultPageShell.vue'
import TerminalLoadingState from '@/core/components/common/TerminalLoadingState.vue'
import TerminalMetric from '@/core/components/common/TerminalMetric.vue'
import { Progress } from '@/core/components/ui/progress'
import { useCountdown } from '@/core/composables/useCountdown'
import { usePolling } from '@/core/composables/usePolling'
import { computeRemainingSeconds, formatDuration } from '@/core/utils/time'
import { weekIcon } from '../models/weeks'
import { useWorldEventStore } from '../stores/worldEvent'

const route = useRoute()
const store = useWorldEventStore()

const vaultId = computed(() => route.params.id as string)
const running = computed(() => store.event?.status === 'ACTIVE')

const remainingSeconds = computed(() => {
  const endsAt = store.event?.ends_at
  return endsAt ? computeRemainingSeconds(endsAt, Date.now()) : 0
})
const { secondsLeft } = useCountdown(remainingSeconds)

const countdownLabel = computed(() => {
  if (!running.value || secondsLeft.value <= 0) return 'Ended'
  return formatDuration(secondsLeft.value, { omitZeroHours: true, suffix: 'left' })
})

const standing = computed(() => {
  const event = store.event
  if (!event) return ''
  if (event.paid_caps != null) return `The bounty paid your vault ${event.paid_caps} caps.`
  if (event.contribution > 0)
    return running.value
      ? 'Your vault has a share: every tier the server reaches pays you at week end.'
      : 'Your vault took part, but the server fell short of the first tier.'
  return running.value
    ? `Add one to the bounty (${event.bounty_label ?? 'any'}) to earn a share.`
    : 'Your vault sat this week out.'
})

onMounted(() => store.load(vaultId.value))
usePolling(() => store.load(vaultId.value, { silent: true }), {
  interval: 10_000,
  immediate: false,
})
</script>

<template>
  <div class="relative min-h-screen bg-terminal-background font-mono text-terminal-green">
    <VaultPageShell flicker>
      <PageContentRail class="flex flex-col gap-6">
        <PageHeader
          title="World week"
          icon="mdi:radio-tower"
          subtitle="Every vault on this server lives the same week"
        />

        <TerminalLoadingState
          v-if="store.loading && !store.hasEvent"
          message="Tuning the relay..."
        />

        <div
          v-else-if="!store.hasEvent || !store.event"
          class="rounded border-2 border-terminal-green/40 bg-surface-raised p-8 text-center"
        >
          <Icon icon="mdi:radio-tower" class="mx-auto mb-3 h-8 w-8 text-terminal-green/50" />
          <p class="text-terminal-green/80">No week is broadcasting right now.</p>
        </div>

        <template v-else>
          <div class="rounded border-2 border-terminal-green/40 bg-surface-raised p-6">
            <div class="flex flex-wrap items-center gap-3">
              <Icon :icon="weekIcon(store.event.kind)" class="h-8 w-8" ariaHidden="true" />
              <h2 class="text-2xl font-bold">{{ store.event.title }}</h2>
              <span
                v-if="!running"
                class="rounded border border-terminal-green/40 px-2 py-0.5 text-xs font-bold tracking-[0.12em]"
              >
                ENDED
              </span>
            </div>
            <p v-if="store.event.description" class="mt-2 text-sm text-terminal-green/80">
              {{ store.event.description }}
            </p>

            <dl class="mt-4 grid gap-3 sm:grid-cols-2">
              <div v-if="store.event.bane" class="week-bane flex gap-2">
                <Icon icon="mdi:alert-outline" class="mt-0.5 h-4 w-4 shrink-0 text-danger" />
                <div>
                  <dt class="text-xs font-bold tracking-[0.12em] text-danger">BANE</dt>
                  <dd class="text-sm">{{ store.event.bane }}</dd>
                </div>
              </div>
              <div v-if="store.event.boon" class="week-boon flex gap-2">
                <Icon icon="mdi:star-four-points-outline" class="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <dt class="text-xs font-bold tracking-[0.12em]">BOON</dt>
                  <dd class="text-sm">{{ store.event.boon }}</dd>
                </div>
              </div>
            </dl>

            <div class="mt-6">
              <div class="mb-1 flex justify-between text-sm">
                <span>
                  Bounty: {{ store.event.progress_amount }} {{ store.event.bounty_label }}
                </span>
                <span>{{ store.progressPercent }}%</span>
              </div>
              <Progress :model-value="store.progressPercent" label="Shared bounty" />
              <ol class="mt-3 grid grid-cols-3 gap-2 text-xs">
                <li
                  v-for="tier in store.tiers"
                  :key="tier.at"
                  class="bounty-tier flex items-center gap-1.5 rounded border px-2 py-1"
                  :class="tier.reached ? 'border-terminal-green' : 'border-terminal-green/30'"
                >
                  <Icon
                    :icon="tier.reached ? 'mdi:check-circle' : 'mdi:circle-outline'"
                    class="h-3.5 w-3.5 shrink-0"
                    ariaHidden="true"
                  />
                  <span>{{ tier.at }} → {{ tier.caps }} caps</span>
                </li>
              </ol>
            </div>

            <div class="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-3">
              <TerminalMetric
                label="YOUR SHARE"
                icon="mdi:account-star"
                :value="store.event.contribution"
              />
              <TerminalMetric
                label="VAULTS"
                icon="mdi:account-group"
                :value="store.event.participant_count"
              />
              <TerminalMetric label="ENDS" icon="mdi:clock-outline" :value="countdownLabel" />
            </div>

            <p class="week-standing mt-4 flex items-center gap-1.5 text-sm">
              <Icon icon="mdi:coins" class="h-4 w-4 text-(--color-caps)" ariaHidden="true" />
              {{ standing }}
            </p>
          </div>

          <div
            v-if="store.event.next_week"
            class="next-week flex items-center gap-3 rounded border border-terminal-green/30 bg-surface-raised px-4 py-3 text-sm"
          >
            <Icon :icon="weekIcon(store.event.next_week.kind)" class="h-5 w-5 shrink-0" />
            <span class="text-terminal-green/70">Next week:</span>
            <span class="font-bold">{{ store.event.next_week.title }}</span>
          </div>

          <p v-if="store.error" class="text-sm text-danger">{{ store.error }}</p>
        </template>
      </PageContentRail>
    </VaultPageShell>
  </div>
</template>
