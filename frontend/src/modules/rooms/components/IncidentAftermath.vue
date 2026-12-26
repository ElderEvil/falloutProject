<script setup lang="ts">
import { computed, ref } from 'vue'
import { Icon } from '@iconify/vue/offline'
import type { RoomMainAction } from '../models/roomParts'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useIncidentStore } from '@/modules/combat/stores/incident'
import { getIncidentIcon, type IncidentAftermath } from '@/modules/combat/models/incident'
import RewardCard from '@/core/components/common/RewardCard.vue'
import { Button } from '@/core/components/ui/button'
import { getRarityBorderClass, getRarityTextClass } from '@/core/models/items'
import { threatName } from '@/core/utils/format'

const props = defineProps<{
  aftermath: IncidentAftermath
  vaultId: string
  dwellers?: DwellerShort[]
}>()

const authStore = useAuthStore()
const incidentStore = useIncidentStore()
const acting = ref<{ index: number; action: 'take' | 'sell' } | null>(null)
const isActing = computed(() => acting.value !== null)

const threatLabel = computed(() => threatName(props.aftermath.type))
const threatIcon = computed(() => getIncidentIcon(props.aftermath.type))

const outcomeLabel = computed(() => {
  if (props.aftermath.outcome === 'victory') return 'Incident contained'
  if (props.aftermath.outcome === 'defeat') return 'Incident lost'
  return 'Incident ended'
})

const outcomeIcon = computed(() => {
  if (props.aftermath.outcome === 'victory') return 'mdi:shield-check'
  if (props.aftermath.outcome === 'defeat') return 'mdi:shield-off-outline'
  return 'mdi:help-circle-outline'
})

const outcomeClass = computed(() => {
  if (props.aftermath.outcome === 'victory') return 'text-terminal-green'
  if (props.aftermath.outcome === 'defeat') return 'text-danger'
  return 'text-terminal-green-dim'
})

// The journal is a rolling window. Only report observed hits, once per defender.
const injuries = computed(() => {
  const latest = new Map<string, number>()
  for (const event of props.aftermath.scene?.events ?? []) {
    if (event.action?.actor_id !== 'threat') continue
    for (const hit of event.action.targets) {
      if (hit.health_after != null) latest.set(hit.target_id, hit.health_after)
    }
  }
  const fallen = [...latest.values()].filter((hp) => hp === 0).length
  return { fallen, wounded: latest.size - fallen }
})
const returned = computed(() =>
  props.dwellers
    ?.filter(
      (d) =>
        props.aftermath.helperIds?.includes(d.id) &&
        d.health > 0 &&
        d.room_id !== props.aftermath.roomId
    )
    .map((d) => d.first_name)
    .join(', ')
)

const lootItems = computed(() => props.aftermath.loot?.items ?? [])
const heldItems = computed(() => props.aftermath.unclaimed ?? [])

const act = async (index: number, action: 'take' | 'sell') => {
  if (!authStore.token || acting.value) return
  acting.value = { index, action }
  try {
    const { vaultId, aftermath } = props
    if (action === 'take') {
      await incidentStore.takeOverflow(vaultId, aftermath.incidentId, index)
    } else {
      await incidentStore.sellOverflow(vaultId, aftermath.incidentId, index)
    }
  } finally {
    acting.value = null
  }
}

const mainAction: RoomMainAction = {
  label: 'Dismiss',
  icon: 'mdi:check',
  disabled: false,
  run: () => incidentStore.clearAftermath(props.aftermath.roomId),
}
defineExpose({ mainAction })
</script>

<template>
  <section class="flex flex-col gap-4" aria-label="Incident aftermath">
    <header class="flex items-center gap-3">
      <Icon :icon="outcomeIcon" class="h-9 w-9 shrink-0" :class="outcomeClass" />
      <div class="min-w-0">
        <h3 class="text-base font-bold" :class="outcomeClass">{{ outcomeLabel }}</h3>
        <p class="flex items-center gap-1.5 text-xs text-terminal-green-dim">
          <Icon :icon="threatIcon" class="h-3.5 w-3.5 shrink-0" />
          <span class="truncate">
            {{ threatLabel
            }}<template v-if="aftermath.roomName"> · {{ aftermath.roomName }}</template>
          </span>
        </p>
      </div>
    </header>

    <div
      v-if="injuries.fallen || injuries.wounded || returned"
      class="flex flex-wrap items-center gap-3 rounded border border-theme-primary/30 bg-surface-sunken px-3 py-2 text-sm"
    >
      <template v-if="injuries.fallen || injuries.wounded">
        <span class="text-muted-foreground">Recent combat</span>
        <strong v-if="injuries.fallen" class="text-danger">{{ injuries.fallen }} fallen</strong>
        <strong v-if="injuries.wounded" class="text-warning">{{ injuries.wounded }} wounded</strong>
      </template>
      <span v-if="returned" class="text-theme-primary">Left the scene · {{ returned }}</span>
    </div>
    <div class="grid grid-cols-2 gap-2 sm:grid-cols-3">
      <RewardCard
        icon="mdi:star"
        label="Experience Gained"
        :value="`+${aftermath.experienceEarned} XP`"
        variant="experience"
      />
      <RewardCard
        icon="mdi:coins"
        label="Bottle Caps"
        :value="String(aftermath.capsEarned)"
        variant="caps"
      />
      <RewardCard
        v-if="aftermath.scene?.objective !== 'contain'"
        icon="mdi:skull"
        label="Threats Down"
        :value="String(aftermath.enemiesDefeated)"
        variant="enemies"
      />
      <RewardCard
        icon="mdi:heart-broken"
        label="Damage Taken"
        :value="String(aftermath.damageDealt)"
        variant="damage"
      />
      <RewardCard icon="mdi:counter" label="Rounds logged" :value="String(aftermath.rounds)" />
    </div>

    <div
      v-if="lootItems.length > 0"
      class="rounded-lg border-2 border-theme-primary/40 bg-surface-canvas p-3"
    >
      <h4
        class="mb-2 flex items-center text-xs font-bold uppercase tracking-wide text-terminal-green-dim"
      >
        <Icon icon="mdi:package-variant-closed-check" class="mr-1.5 h-4 w-4" />
        Recovered ({{ lootItems.length }})
      </h4>
      <ul class="flex flex-col gap-1.5">
        <li
          v-for="(item, index) in lootItems"
          :key="index"
          class="flex items-center justify-between rounded border-l-2 bg-surface-canvas p-2"
          :class="getRarityBorderClass(item.rarity)"
        >
          <span
            class="flex items-center gap-2 text-xs font-semibold"
            :class="getRarityTextClass(item.rarity)"
          >
            <Icon icon="mdi:treasure-chest" class="h-4 w-4" />
            {{ item.name }}
          </span>
          <span class="text-xs text-terminal-green-dim">x{{ item.quantity ?? 1 }}</span>
        </li>
      </ul>
    </div>

    <div
      v-if="heldItems.length > 0"
      class="rounded-lg border-2 border-warning/50 bg-surface-canvas p-3"
    >
      <h4 class="mb-1 flex items-center text-xs font-bold uppercase tracking-wide text-warning">
        <Icon icon="mdi:package-variant-closed-remove" class="mr-1.5 h-4 w-4" />
        Held — Storage Full ({{ heldItems.length }})
      </h4>
      <p class="mb-2 text-xs text-terminal-green-dim">
        Take them once you have room, or sell them for caps.
      </p>
      <ul class="flex flex-col gap-1.5">
        <li
          v-for="(item, index) in heldItems"
          :key="index"
          class="flex items-center justify-between gap-2 rounded border-l-2 bg-surface-canvas p-2"
          :class="getRarityBorderClass(item.rarity)"
        >
          <span
            class="flex min-w-0 items-center gap-2 text-xs font-semibold"
            :class="getRarityTextClass(item.rarity)"
          >
            <Icon icon="mdi:package-variant-closed" class="h-4 w-4 shrink-0" />
            <span class="truncate">{{ item.name }}</span>
            <span v-if="(item.quantity ?? 1) > 1" class="text-terminal-green-dim"
              >x{{ item.quantity }}</span
            >
          </span>
          <span class="flex shrink-0 gap-1">
            <Button variant="secondary" size="sm" :disabled="isActing" @click="act(index, 'take')">
              <Icon
                v-if="acting?.index === index && acting?.action === 'take'"
                icon="mdi:loading"
                class="mr-1 animate-spin"
              />
              Take
            </Button>
            <Button variant="secondary" size="sm" :disabled="isActing" @click="act(index, 'sell')">
              <Icon
                v-if="acting?.index === index && acting?.action === 'sell'"
                icon="mdi:loading"
                class="mr-1 animate-spin"
              />
              Sell
            </Button>
          </span>
        </li>
      </ul>
    </div>

    <p
      v-if="aftermath.outcome === 'unknown'"
      class="flex items-start gap-1.5 text-xs text-terminal-green-dim"
    >
      <Icon icon="mdi:help-circle-outline" class="mt-0.5 h-4 w-4 shrink-0" />
      The outcome was not reported — the vault was out of contact when this incident ended.
    </p>
  </section>
</template>
