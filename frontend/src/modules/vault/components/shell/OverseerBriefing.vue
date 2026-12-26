<script setup lang="ts">
import { computed, ref } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'
import TerminalMetric from '@/core/components/common/TerminalMetric.vue'
import { ATTENTION_LIMIT, type OverseerBriefingData } from '@/modules/vault/models/overseerBriefing'

interface BriefingItem {
  id: string
  icon: string
  label: string
  tone: 'critical' | 'warning'
  /** Review destination; absent when the warning has no page to open. */
  to?: string
}

interface BriefingMetric {
  icon: string
  label: string
  value: string | number
  to?: string
}

const props = defineProps<OverseerBriefingData>()

const emit = defineEmits<{
  reviewIncidents: []
}>()

const activeOperationCount = computed(
  () => props.activeExplorationCount + props.trainingCount + props.questingCount
)
const metrics = computed<BriefingMetric[]>(() => [
  {
    icon: 'mdi:compass',
    label: 'EXPEDITIONS',
    value: props.activeExplorationCount,
    to: props.explorationPath,
  },
  { icon: 'mdi:dumbbell', label: 'TRAINING', value: props.trainingCount, to: props.trainingPath },
  { icon: 'mdi:sword-cross', label: 'QUESTS', value: props.questingCount, to: props.questsPath },
  {
    icon: 'mdi:account-alert',
    label: 'UNASSIGNED',
    value: props.unassignedCount,
    to: props.dwellersPath,
  },
  {
    icon: 'mdi:home-city-outline',
    label: 'CAPACITY',
    value: `${Math.round(props.populationUtilization)}%`,
  },
  {
    icon: 'mdi:emoticon-outline',
    label: 'MORALE',
    value: `${Math.round(props.happiness)}%`,
    to: props.happinessPath,
  },
])

const attentionItems = computed<BriefingItem[]>(() => {
  const items: BriefingItem[] = []

  if (props.activeIncidentCount > 0) {
    items.push({
      id: 'incidents',
      icon: 'mdi:alert-octagon',
      label:
        props.activeIncidentCount === 1
          ? '1 INCIDENT REQUIRES RESPONSE'
          : `${props.activeIncidentCount} INCIDENTS REQUIRE RESPONSE`,
      tone: 'critical',
    })
  }

  const critical = (warning: { type: string }) => warning.type.startsWith('critical_')
  const warnings = [...props.resourceWarnings].sort(
    (a, b) => Number(critical(b)) - Number(critical(a))
  )
  for (const warning of warnings) {
    items.push({
      id: `resource-${warning.type}`,
      icon: 'mdi:water-alert',
      label: warning.message,
      tone: critical(warning) ? 'critical' : 'warning',
      to: warning.to ?? props.dwellersPath,
    })
  }

  if (props.unassignedCount > 0) {
    items.push({
      id: 'dwellers',
      icon: 'mdi:account-alert',
      label:
        props.unassignedCount === 1
          ? '1 DWELLER AWAITS ASSIGNMENT'
          : `${props.unassignedCount} DWELLERS AWAIT ASSIGNMENT`,
      tone: 'warning',
      to: props.dwellersPath,
    })
  }

  if (props.populationUtilization >= 90) {
    items.push({
      id: 'capacity',
      icon: 'mdi:account-multiple-check',
      label: `POPULATION CAPACITY IS NEAR LIMIT (${Math.round(props.populationUtilization)}%)`,
      tone: 'warning',
    })
  }

  if (props.happiness < 50) {
    items.push({
      id: 'happiness',
      icon: 'mdi:emoticon-sad-outline',
      label: `DWELLER MORALE NEEDS ATTENTION (${Math.round(props.happiness)}%)`,
      tone: 'warning',
      to: props.happinessPath,
    })
  }

  return items
})

const expanded = ref(false)
const visibleItems = computed(() =>
  expanded.value ? attentionItems.value : attentionItems.value.slice(0, ATTENTION_LIMIT)
)

const statusLabel = computed(() => {
  if (props.activeIncidentCount > 0) return 'RESPONSE REQUIRED'
  if (props.isPaused) return 'PAUSED — NO PRODUCTION'
  if (attentionItems.value.length > 0) return 'WATCH LIST ACTIVE'
  return 'SYSTEMS NOMINAL'
})

const statusClass = computed(() => {
  if (props.activeIncidentCount > 0) return 'border-danger/60 bg-danger/10 text-foreground'
  if (props.isPaused) return 'border-warning/60 bg-warning/10 text-foreground'
  if (attentionItems.value.length > 0) return 'border-warning/60 bg-warning/10 text-foreground'
  return 'border-terminal-green/50 bg-terminal-green/10 text-terminal-green'
})

const attentionClass = (tone: BriefingItem['tone']) =>
  tone === 'critical'
    ? 'border-danger/40 bg-danger/10 text-foreground'
    : 'border-warning/40 bg-warning/10 text-foreground'

const attentionIconClass = (tone: BriefingItem['tone']) =>
  tone === 'critical' ? 'text-danger' : 'text-warning'
</script>

<template>
  <section class="overseer-briefing border-y border-theme-primary/20 py-4">
    <div class="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p class="text-xs font-bold tracking-[0.2em] text-theme-accent">
          VAULT {{ vaultNumber }} / COMMAND TERMINAL
        </p>
        <h3 class="mt-1 text-base font-bold text-theme-primary">VAULT STATUS</h3>
        <p class="text-xs text-muted-foreground">{{ activeOperationCount }} active operations</p>
      </div>
      <span
        class="inline-flex items-center gap-2 rounded border px-2 py-1 text-[0.65rem] font-bold tracking-wider"
        :class="statusClass"
      >
        <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-current" aria-hidden="true"></span>
        {{ statusLabel }}
      </span>
    </div>

    <div class="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
      <TerminalMetric
        v-for="metric in metrics"
        :key="metric.label"
        class="briefing-metric"
        :icon="metric.icon"
        :label="metric.label"
        :value="metric.value"
        :to="metric.to"
        tone="accent"
        compact
      />
    </div>

    <div v-if="attentionItems.length" class="mt-4 space-y-2">
      <div
        v-for="item in visibleItems"
        :key="item.id"
        class="flex items-center gap-3 rounded border px-3 py-2"
        :class="attentionClass(item.tone)"
      >
        <Icon :icon="item.icon" class="h-5 w-5 shrink-0" :class="attentionIconClass(item.tone)" />
        <div class="min-w-0 flex-1">
          <p class="text-xs font-bold tracking-wide">{{ item.label }}</p>
        </div>
        <span v-if="item.id === 'incidents'" class="briefing-respond shrink-0">
          <Button
            variant="outline"
            size="xs"
            class="border-2 border-theme-primary bg-transparent"
            aria-label="Respond to active incidents"
            @click="emit('reviewIncidents')"
          >
            RESPOND
          </Button>
        </span>
        <router-link
          v-else-if="item.to"
          :aria-label="`Review ${item.label}`"
          :to="item.to"
          class="shrink-0 rounded border border-warning/50 px-2 py-1 text-[0.65rem] font-bold hover:bg-warning/10"
        >
          REVIEW
        </router-link>
      </div>
      <Button
        v-if="attentionItems.length > ATTENTION_LIMIT"
        variant="outline"
        size="sm"
        class="w-full"
        :aria-expanded="expanded"
        @click="expanded = !expanded"
      >
        {{ expanded ? 'Show fewer' : `View all ${attentionItems.length} alerts` }}
      </Button>
    </div>
    <p v-else class="mt-4 text-center text-xs tracking-wider text-terminal-green/80">All clear.</p>
  </section>
</template>
