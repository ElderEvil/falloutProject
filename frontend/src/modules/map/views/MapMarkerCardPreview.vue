<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Button } from '@/core/components/ui/button'
import MarkerDetailModal from '../components/MarkerDetailModal.vue'
import { useMapStore } from '../stores/map'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'
import type { ExpeditionSiteMarkerRead, WastelandLocationWithDwellers } from '../models/map'

type ScenarioId = 'clear' | 'cleared' | 'site' | 'shopping' | 'locked'

const SCENARIOS: { id: ScenarioId; label: string }[] = [
  { id: 'clear', label: 'Clearable' },
  { id: 'cleared', label: 'Cleared / cooldown' },
  { id: 'site', label: 'Expedition site' },
  { id: 'shopping', label: 'Shopping trip' },
  { id: 'locked', label: 'Unknown' },
]

const route = useRoute()
const router = useRouter()
const mapStore = useMapStore()
const isOpen = ref(true)
const dispatchSummary = ref('')

const scenario = computed<ScenarioId>(() => {
  const requested = String(route.query.scenario ?? 'clear')
  return SCENARIOS.some((entry) => entry.id === requested) ? (requested as ScenarioId) : 'clear'
})

function dweller(
  id: string,
  first_name: string,
  level: number,
  combat_power: number,
  status: DwellerShort['status'] = 'idle'
): DwellerShort {
  return {
    id,
    first_name,
    last_name: null,
    thumbnail_url: null,
    level,
    health: 100,
    max_health: 100,
    radiation: 0,
    happiness: 82,
    status,
    age_group: 'adult',
    gender: 'female',
    rarity: 'common',
    strength: 5,
    perception: 5,
    endurance: 5,
    charisma: 5,
    intelligence: 5,
    agility: 5,
    luck: 5,
    combat_power,
    is_default_portrait: true,
    effective_max_health: 100,
  }
}

const CANDIDATES: DwellerShort[] = [
  dweller('d1', 'Ada', 6, 8.2),
  dweller('d2', 'Max', 4, 6.4),
  dweller('d3', 'Ruth', 5, 7.1, 'resting'),
  dweller('d4', 'Zed', 3, 4.8, 'working'),
]

const CLEAR_STATE = {
  clearable: true,
  cleared: false,
  clear_count: 0,
  tier: 2,
  time_remaining_seconds: 0,
  danger: 2,
  min_party: 2,
  required_power: 10,
  complete_power: 13,
  loot_table: 'settlement_loot',
  xp_per_survivor: 34,
  loot_preview: [
    {
      item_type: 'junk',
      rarity: 'common',
      junk_types: ['adhesive'],
      weapon_types: [],
      signature: true,
    },
    {
      item_type: 'junk',
      rarity: 'common',
      junk_types: ['steel', 'leather'],
      weapon_types: [],
      signature: false,
    },
  ],
}

const CLEAR_LOCATION: WastelandLocationWithDwellers = {
  id: 'loc-clear',
  name: 'Red Rocket Depot',
  normalized_name: 'red rocket depot',
  type: 'discovery',
  coord_x: 118,
  coord_y: 64,
  description:
    'A pre-war fuel stop with a working pump and a raider crew camping under the canopy. The service bay still has stock behind a jammed roller door.',
  group_key: 'settlement',
  vault_id: 'vault-1',
  exploration_id: null,
  created_at: '2026-11-20T12:00:00Z',
  clear_state: CLEAR_STATE,
  shopping: null,
  purpose: 'clear',
  action: 'clear',
  dwellers: [
    {
      dweller_id: 'd1',
      first_name: 'Ada',
      last_name: 'Lovelace',
      relation: 'origin',
      is_unlocked: true,
    },
    {
      dweller_id: 'd3',
      first_name: 'Ruth',
      last_name: null,
      relation: 'visited',
      is_unlocked: true,
    },
  ],
  is_unlocked: true,
  dispatch_in_progress: false,
  found_first: false,
}

const CLEARED_LOCATION: WastelandLocationWithDwellers = {
  ...CLEAR_LOCATION,
  id: 'loc-cleared',
  name: 'Corvega Assembly Plant',
  normalized_name: 'corvega assembly plant',
  clear_state: {
    ...CLEAR_STATE,
    cleared: true,
    clear_count: 3,
    time_remaining_seconds: 3600,
  },
}

const SHOPPING_LOCATION: WastelandLocationWithDwellers = {
  ...CLEAR_LOCATION,
  id: 'loc-shopping',
  name: 'Canterbury Commons',
  normalized_name: 'canterbury commons',
  description:
    "Crazy Wolfgang's brahmin are parked between two billboards. He will load scrap for a flat fee, no questions about where it came from.",
  clear_state: null,
  shopping: {
    material: 'scrap',
    band: [2, 3],
    caps_cost: 150,
    party_cap: 2,
    merchant_id: 'crazy_wolfgang',
    merchant_name: 'Crazy Wolfgang',
    merchant_title: 'junk',
    specialty: 'junk',
    stock: [{ item_name: 'Scrap metal', rarity: 'common', quantity: 3, unit_value: 4 }],
    cooldown_remaining_seconds: 0,
    cooldown_total_seconds: 86400,
    refusal_reason: null,
  },
  purpose: 'trade',
  action: 'trade',
}

const LOCKED_LOCATION: WastelandLocationWithDwellers = {
  ...CLEAR_LOCATION,
  id: 'loc-locked',
  name: 'Unknown Location',
  normalized_name: 'unknown location',
  description: null,
  clear_state: null,
  action: 'none',
  purpose: 'look',
  is_unlocked: false,
}

const SITE: ExpeditionSiteMarkerRead = {
  id: 'site-1',
  name: 'Collapsed Subway',
  flavor:
    'A raider is guarding the broken platform. Sealed supplies lie behind the counter, and the tunnel lights still flicker somewhere below.',
  coord_x: 92,
  coord_y: 131,
  min_dweller_level: 3,
  room_total: 3,
  cleared: false,
  cooldown_remaining_seconds: 0,
  block_reason: null,
}

const location = computed<WastelandLocationWithDwellers | null>(() => {
  switch (scenario.value) {
    case 'cleared':
      return CLEARED_LOCATION
    case 'shopping':
      return SHOPPING_LOCATION
    case 'locked':
      return LOCKED_LOCATION
    case 'site':
      return null
    default:
      return CLEAR_LOCATION
  }
})

const site = computed(() => (scenario.value === 'site' ? SITE : null))
const partyCap = computed(() => (scenario.value === 'shopping' ? 2 : 3))

function previewDispatch({ dwellerIds }: { dwellerIds: string[] }) {
  const count = dwellerIds.length
  dispatchSummary.value = `Simulated dispatch with ${count} dweller${count === 1 ? '' : 's'}.`
  isOpen.value = false
}

onMounted(() => {
  mapStore.placeGroups = [
    {
      key: 'settlement',
      label: 'Settlement',
      icon: 'mdi:home-group',
      risk: 'low',
      description: 'Trading posts and fortified hamlets that trade instead of fight.',
      clearable: false,
      reclear_hours: null,
      loot_table: null,
      base_difficulty: 2,
      xp_reward: null,
    },
  ]
})
</script>

<template>
  <div class="min-h-screen bg-terminal-background p-6 font-mono text-theme-primary">
    <header class="mb-4 flex flex-wrap items-center gap-3">
      <h1 class="text-lg font-bold">Map marker card preview</h1>
      <p class="text-xs text-theme-primary/55">
        Dev-only fixture; no backend or vault data is read.
      </p>
      <nav class="ml-auto flex flex-wrap gap-2" aria-label="Preview scenario">
        <Button
          v-for="entry in SCENARIOS"
          :key="entry.id"
          size="xs"
          :variant="entry.id === scenario ? 'default' : 'outline'"
          :aria-pressed="entry.id === scenario"
          @click="router.push({ query: { scenario: entry.id } })"
        >
          {{ entry.label }}
        </Button>
      </nav>
    </header>
    <div class="flex flex-wrap items-center gap-3">
      <Button v-if="!isOpen" @click="isOpen = true">Open Preview</Button>
      <p role="status" class="text-sm">{{ dispatchSummary }}</p>
    </div>

    <MarkerDetailModal
      v-model="isOpen"
      :location="location"
      :vault-marker="null"
      :site="site"
      :dwellers="CANDIDATES"
      :max-party-size="partyCap"
      :max-stimpaks="8"
      :max-radaways="4"
      @dispatch="previewDispatch"
    />
  </div>
</template>
