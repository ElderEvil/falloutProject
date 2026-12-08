<script setup lang="ts">
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Badge } from '@/core/components/ui/badge'
import DwellerPortrait from '@/modules/dwellers/components/DwellerPortrait.vue'
import {
  ABILITY_CONFIG,
  getDwellerDisplayName,
  getHealthPercentage,
  getHighestSpecialKey,
  getStatusConfig,
  RARITY_CONFIG_MAP,
  type DwellerShort,
  type SpecialKey,
} from '@/modules/dwellers/models/dweller'
import type { BlockedDweller } from '@/modules/dwellers/models/eligibility'

interface Props {
  /** Candidate dwellers to render (already filtered/sorted by the caller). */
  dwellers: DwellerShort[]
  /** Dwellers the eligibility layer refused, each with the reason it gives. */
  blocked?: BlockedDweller[]
  /** Ids currently selected in the party. */
  selectedIds: string[]
  maxPartySize: number
  /** Shows the eligibility spinner in place of the list. */
  isLoading: boolean
  /** Quest mode with at least one eligible dweller: show the "Level Requirements Met" badge. */
  showEligibleBadge: boolean
  /** Eligibility-fetch failure message; renders in place of the generic empty state. */
  error: string | null
}

const props = defineProps<Props>()

const emit = defineEmits<{
  (e: 'toggle', dwellerId: string): void
}>()

const isSelected = (dwellerId: string) => props.selectedIds.includes(dwellerId)
const partyFull = computed(() => props.selectedIds.length >= props.maxPartySize)
const isUnavailable = (dwellerId: string) => partyFull.value && !isSelected(dwellerId)
const getDwellerName = (dweller: DwellerShort) => getDwellerDisplayName(dweller)
const getDwellerLevel = (dweller: DwellerShort) => dweller.level || 1
const getDwellerRarity = (dweller: DwellerShort) => RARITY_CONFIG_MAP[dweller.rarity]?.label ?? ''
// Every row is labelled, the same way the roster labels it: an idle dweller is a real status,
// not an absence one. Only a dweller who is busy elsewhere earns the warning tone.
const getDwellerStatus = (dweller: DwellerShort) => getStatusConfig(dweller.status).label
const BUSY_STATUSES = new Set(['working', 'training', 'resting'])
const isBusyElsewhere = (dweller: DwellerShort) => BUSY_STATUSES.has(dweller.status)
const SPECIAL_KEYS: SpecialKey[] = [
  'strength',
  'perception',
  'endurance',
  'charisma',
  'intelligence',
  'agility',
  'luck',
]
// A roster record can be partial — stats that never loaded must show nothing rather than
// "I undefined" / "HP 0%".
const hasSpecial = (dweller: DwellerShort) =>
  SPECIAL_KEYS.every((key) => typeof dweller[key] === 'number')
const hasHealth = (dweller: DwellerShort) =>
  typeof dweller.max_health === 'number' && dweller.max_health > 0
const getDwellerTopSpecial = (dweller: DwellerShort) => {
  const key = getHighestSpecialKey(dweller)
  return `${ABILITY_CONFIG[key].letter} ${dweller[key]}`
}
const getDwellerHealth = (dweller: DwellerShort) => Math.round(getHealthPercentage(dweller))
const HEALTH_TONE_CLASSES = {
  ok: 'text-theme-primary/60',
  warning: 'text-warning',
  critical: 'text-danger',
} as const
const getDwellerHealthTone = (dweller: DwellerShort) => {
  // Thresholds compare the unrounded percentage: 249/500 is still "low".
  const percent = getHealthPercentage(dweller)
  if (percent < 25) return 'critical'
  if (percent < 50) return 'warning'
  return 'ok'
}
/** Tone is exposed as a data attribute so tests can assert state without coupling to Tailwind. */
const healthToneAttrs = (dweller: DwellerShort) => {
  const tone = getDwellerHealthTone(dweller)
  return { class: HEALTH_TONE_CLASSES[tone], 'data-health-tone': tone }
}

function toggle(dwellerId: string) {
  if (!isUnavailable(dwellerId)) emit('toggle', dwellerId)
}
</script>

<template>
  <div class="available-dwellers rounded-lg border border-theme-primary/25 bg-surface p-3">
    <div
      class="dwellers-label mb-3 flex flex-wrap items-center gap-2 text-sm font-bold uppercase tracking-[0.08em] text-theme-primary/70"
    >
      <Icon icon="mdi:account-search" class="size-4" />
      Available Dwellers
      <span v-if="isLoading" class="loading-text normal-case tracking-normal text-theme-primary/60">
        (Loading...)
      </span>
      <span
        v-else-if="showEligibleBadge"
        class="eligible-badge normal-case tracking-normal text-theme-primary/80"
      >
        (Level Requirements Met)
      </span>
    </div>
    <div
      v-if="isLoading"
      class="loading-dwellers flex flex-col items-center gap-2 py-6 text-theme-primary/60"
    >
      <Icon icon="mdi:loading" class="loading-icon size-6 animate-spin" />
      <p class="text-sm">Checking dweller eligibility...</p>
    </div>
    <p class="text-xs text-warning" :class="partyFull ? 'mb-2' : 'sr-only'" role="status">
      {{ partyFull ? 'Party full. Remove a dweller to swap.' : '' }}
    </p>
    <div v-if="!isLoading" class="dwellers-list grid max-h-60 gap-2 overflow-y-auto sm:grid-cols-2">
      <div
        v-for="dweller in dwellers"
        :key="dweller.id"
        class="dweller-item flex min-w-0 items-center gap-2.5 rounded-md border border-transparent px-2.5 py-2 transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-theme-primary"
        :class="{
          selected: isSelected(dweller.id),
          'border-theme-primary/60 bg-theme-primary/10': isSelected(dweller.id),
          'cursor-not-allowed opacity-55': isUnavailable(dweller.id),
          'cursor-pointer hover:border-theme-primary/40 hover:bg-surface-hover': !isUnavailable(
            dweller.id
          ),
        }"
        role="checkbox"
        :aria-checked="isSelected(dweller.id)"
        :aria-disabled="isUnavailable(dweller.id) || undefined"
        :tabindex="isUnavailable(dweller.id) ? -1 : 0"
        @click="toggle(dweller.id)"
        @keydown.enter.prevent="toggle(dweller.id)"
        @keydown.space.prevent="toggle(dweller.id)"
      >
        <div class="dweller-checkbox shrink-0 text-theme-primary">
          <Icon
            :icon="isSelected(dweller.id) ? 'mdi:checkbox-marked' : 'mdi:checkbox-blank-outline'"
            class="size-4"
          />
        </div>
        <span
          class="dweller-portrait-frame flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-sm"
        >
          <DwellerPortrait
            :thumbnail-url="dweller.thumbnail_url"
            :alt="getDwellerName(dweller)"
            :zoom="false"
            image-class="size-full object-cover"
            fallback-class="size-5 text-theme-primary/50"
          />
        </span>
        <div class="dweller-info flex min-w-0 flex-1 flex-col">
          <span class="dweller-name wrap-anywhere text-sm font-bold text-theme-primary">{{
            getDwellerName(dweller)
          }}</span>
          <span class="dweller-stats flex flex-wrap items-center gap-x-1.5 text-xs">
            <span class="text-theme-primary/60">Lv {{ getDwellerLevel(dweller) }}</span>
            <span v-if="getDwellerRarity(dweller)" class="text-theme-primary/40" aria-hidden="true"
              >·</span
            >
            <span v-if="getDwellerRarity(dweller)" class="text-theme-primary/60">{{
              getDwellerRarity(dweller)
            }}</span>
            <template v-if="hasSpecial(dweller)">
              <span class="text-theme-primary/40" aria-hidden="true">·</span>
              <span class="text-theme-primary/60">{{ getDwellerTopSpecial(dweller) }}</span>
            </template>
            <template v-if="hasHealth(dweller)">
              <span class="text-theme-primary/40" aria-hidden="true">·</span>
              <span class="dweller-health font-bold" v-bind="healthToneAttrs(dweller)"
                >HP {{ getDwellerHealth(dweller) }}%</span
              >
            </template>
          </span>
        </div>
        <div class="dweller-status shrink-0">
          <Badge
            variant="outline"
            class="text-xs"
            :class="
              isBusyElsewhere(dweller)
                ? 'border-warning/60 text-warning'
                : 'border-theme-primary/25 text-theme-primary/65'
            "
          >
            {{ getDwellerStatus(dweller) }}
          </Badge>
        </div>
      </div>

      <div
        v-for="entry in blocked"
        :key="`blocked-${entry.dweller.id}`"
        class="dweller-blocked flex min-w-0 items-center gap-2.5 rounded-md border border-dashed border-theme-primary/20 px-2.5 py-2"
        aria-disabled="true"
      >
        <Icon icon="mdi:lock-outline" class="size-3.5 shrink-0 text-theme-primary/50" />
        <div class="dweller-info flex min-w-0 flex-1 flex-col">
          <span class="dweller-name wrap-anywhere text-sm text-theme-primary/75">{{
            getDwellerName(entry.dweller)
          }}</span>
          <span class="dweller-blocked-reason text-xs text-theme-primary/55">{{
            entry.reason
          }}</span>
        </div>
      </div>

      <div
        v-if="dwellers.length === 0 && !blocked?.length"
        class="no-dwellers col-span-full flex flex-col items-center gap-2 py-6 text-theme-primary/50"
      >
        <Icon icon="mdi:account-off" class="no-dwellers-icon size-7" />
        <p class="text-sm">{{ error || 'No available dwellers found' }}</p>
        <p v-if="!error" class="hint text-xs">Build more living quarters to get more dwellers</p>
      </div>
    </div>
  </div>
</template>
