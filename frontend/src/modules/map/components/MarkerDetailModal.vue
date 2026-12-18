<script setup lang="ts">
import { getClearanceOutlook, sumCombatPower } from '../utils/clearanceOutlook'
import { riskLabel } from '../utils/dangerStyle'
import { computed, nextTick, useId, watch } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { Icon } from '@iconify/vue/offline'
import { Badge } from '@/core/components/ui/badge'
import { Button } from '@/core/components/ui/button'
import TerminalModal from '@/core/components/common/TerminalModal.vue'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'
import { formatRemaining } from '@/core/utils/time'
import { useCountdown } from '@/core/composables/useCountdown'
import { usePartySelection } from '@/modules/progression/composables/usePartySelection'
import PartySlots from '@/modules/progression/components/party/PartySlots.vue'
import AvailableDwellers from '@/modules/progression/components/party/AvailableDwellers.vue'
import SupplySliders from '@/modules/progression/components/party/SupplySliders.vue'
import type {
  ExpeditionSiteMarkerRead,
  WastelandLocationWithDwellers,
  VaultMarkerRead,
} from '../models/map'
import { useMapStore } from '../stores/map'
import { isHintLocation, isKnownLocation } from '../utils/visibility'
import { markerTypeMeta } from '../models/markerTypeMeta'
import PartyOutlook from './PartyOutlook.vue'
import { groupColor } from '../models/groupColors'
import { useGroupColors } from '@/core/composables/useGroupColors'
import { placeGlyphKey, placeGlyphSrc } from '../models/placeGlyphs'
import { getRarityBorderClass, getRarityTextClass } from '@/core/models/items'

interface Props {
  modelValue: boolean
  location: WastelandLocationWithDwellers | null
  vaultMarker: VaultMarkerRead | null
  site?: ExpeditionSiteMarkerRead | null
  /** Already-filtered candidates for the in-modal Send-team section. */
  dwellers?: DwellerShort[]
  maxPartySize?: number
  /** Vault medical stock; the slider ceiling is min(stock, 15). */
  maxStimpaks?: number
  maxRadaways?: number
  /** True while the vault/dweller data feeding the Send-team section loads. */
  suppliesLoading?: boolean
  /** Explorers out on a free roam, who can be turned toward this point (issue 1840). */
  roamers?: { explorationId: string; name: string }[]
  /** How long a dispatch from the vault takes, and whether it follows a road; null while unknown. */
  travel?: { hours: number; on_road: boolean; tollbooths?: string[]; toll?: number } | null
}

const props = withDefaults(defineProps<Props>(), {
  site: null,
  dwellers: () => [],
  maxPartySize: 3,
  maxStimpaks: 0,
  maxRadaways: 0,
  suppliesLoading: false,
  roamers: () => [],
  travel: null,
})

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  /**
   * Confirmed team and supplies from the in-modal Send-team section. The map
   * routes this to the dispatch service; the detail modal itself never calls it.
   */
  (
    e: 'dispatch',
    payload: {
      dwellerIds: string[]
      supplies: { stimpaks: number; radaways: number }
      purpose: 'clear' | 'trade'
    }
  ): void
  /** Turn this roaming explorer toward the point; the map routes it to the redirect service. */
  (e: 'redirect', explorationId: string): void
}>()

const router = useRouter()
const route = useRoute()
const mapStore = useMapStore()

const vaultId = computed(() => route.params.id as string)

// The marker's site-type archetype, when the place maps to a catalog group.
const placeGroup = computed(() => {
  const key = props.location?.group_key
  return key ? (mapStore.placeGroupByKey.get(key) ?? null) : null
})

const isOpen = computed({
  get: () => props.modelValue,
  set: (val: boolean) => emit('update:modelValue', val),
})

const isVaultMarker = computed(() => props.vaultMarker !== null && props.location === null)

const isSite = computed(
  () => props.site != null && props.location === null && props.vaultMarker === null
)

const placeName = computed(() => {
  if (props.location) return props.location.name
  if (props.vaultMarker) return props.vaultMarker.name
  if (props.site) return props.site.name
  return ''
})

const placeType = computed(() => {
  if (props.location) return props.location.type
  if (props.vaultMarker) return 'vault'
  if (props.site) return 'expedition_site'
  return ''
})

// The badge used to print the raw enum; a label is what a player can read.
const placeTypeLabel = computed(() =>
  placeType.value ? markerTypeMeta(placeType.value).label : ''
)

const description = computed(() => {
  if (props.location) return props.location.description ?? 'No description available.'
  if (props.vaultMarker) return props.vaultMarker.description
  if (props.site) return props.site.flavor
  return ''
})

// Shared-map credit (issue 1908): the earliest explorer discovery among live vaults.
const firstFind = computed(() => {
  if (props.location?.found_first) return 'You found it first'
  const number = props.location?.first_found_by
  return number == null ? null : `First found by Vault ${String(number).padStart(3, '0')}`
})

const recordStatus = computed(() => {
  if (isVaultMarker.value) return 'SIGNAL DETECTED'
  return props.location && isKnownLocation(props.location) ? 'SURVEYED' : 'UNVERIFIED'
})

const linkedDwellers = computed(() => {
  if (props.location && props.location.dwellers.length > 0) {
    return props.location.dwellers
  }
  return null
})

const badgeVariant = computed(() => {
  const map: Record<string, 'default' | 'secondary' | 'destructive' | 'outline'> = {
    home_vault: 'default',
    origin: 'outline',
    visited: 'secondary',
    discovery: 'outline',
    vault: 'destructive',
    expedition_site: 'outline',
  }
  return map[placeType.value] ?? 'secondary'
})

// `discovery` has no shadcn amber equivalent; preserve its warning colour explicitly.
const badgeClass = computed(() =>
  placeType.value === 'discovery' ? 'bg-warning text-black border-warning' : ''
)

// The clear state is the status a raider cares about; the survey record only
// earns the badge on points that cannot be cleared.
const identityStatus = computed(() => {
  if (!isClearable.value) return recordStatus.value
  return isCleared.value ? `CLEARED ×${clearState.value?.clear_count ?? 0}` : 'UNCLAIMED'
})
const identityStatusVariant = computed<'default' | 'secondary' | 'destructive' | 'outline'>(() => {
  if (isClearable.value) return isCleared.value ? 'default' : 'outline'
  return isVaultMarker.value ? 'destructive' : 'secondary'
})
const identityStatusClass = computed(() => {
  if (!isClearable.value) return ''
  return isCleared.value
    ? 'border-theme-primary bg-theme-primary/10 text-theme-primary'
    : 'border-warning/60 text-warning'
})

const isLocked = computed(() => props.location !== null && isHintLocation(props.location))

// Clear-state projection for clearable map points (issue 772).
const clearState = computed(() => props.location?.clear_state ?? null)
const dispatchInProgress = computed(() => props.location?.dispatch_in_progress ?? false)
const isClearable = computed(() => clearState.value?.clearable ?? false)
const isCleared = computed(() => clearState.value?.cleared ?? false)
// Local countdown seeded from the backend snapshot: the polled locations array
// is replaced, but the modal keeps its own selected object, so without this the
// displayed countdown (and the Dispatch button) would go stale while open.
const reclearSecondsSource = computed(() => clearState.value?.time_remaining_seconds ?? 0)
const { secondsLeft: reclearSeconds, isFinished: reclearFinished } =
  useCountdown(reclearSecondsSource)

const reclearReady = computed(() => isCleared.value && reclearFinished.value)
const reclearCountdown = computed(() =>
  reclearSeconds.value > 0 ? formatRemaining(reclearSeconds.value) : ''
)
// Clears escalate the defenders; the first clear is the baseline, so only a repeat earns a mention.
const reinforcement = computed(() => clearState.value?.tier ?? 0)
const missingPiece = computed(() => {
  const site = props.location
  if (!site || !isKnownLocation(site)) return null
  return mapStore.collectibleSets
    .flatMap((set) => set.items ?? [])
    .find((item) => !item.found && item.location_id === site.id)
})
const lootPreview = computed(() => clearState.value?.loot_preview ?? [])
const xpPerSurvivor = computed(() => clearState.value?.xp_per_survivor ?? 0)

// The place's inked pictogram, the same one printed on the map (placeGlyphs.ts), tinted as the map tints it.
const { groupColors } = useGroupColors()
const pictogram = computed(() => {
  const place = props.location
  if (!place || isHintLocation(place)) return null
  return placeGlyphSrc(
    placeGlyphKey(place.type, place.group_key, place.name),
    (groupColors.value && groupColor(place.group_key ?? 'wasteland_site')) ||
      'var(--color-terminal-green)'
  )
})

// Shopping-trip offer (issue 1493): the visiting Canterbury merchant, what the cart hauls, a flat
// fee, and the single reason it is refused.
const shopping = computed(() => props.location?.shopping ?? null)
const isTrade = computed(() => props.location?.action === 'trade')
const shoppingReady = computed(
  () => shopping.value !== null && shopping.value.refusal_reason === null
)
const shoppingMerchant = computed(() => shopping.value?.merchant_name ?? '')
const shoppingTrade = computed(() => shopping.value?.merchant_title ?? '')
const shoppingStock = computed(() =>
  (shopping.value?.stock ?? []).map((line) => `${line.quantity} × ${line.item_name}`).join(', ')
)
const shoppingBand = computed(() =>
  shopping.value ? `${shopping.value.band[0]}–${shopping.value.band[1]} per trip` : ''
)
const shoppingSecondsSource = computed(() => shopping.value?.cooldown_remaining_seconds ?? 0)
const { secondsLeft: shoppingSeconds } = useCountdown(shoppingSecondsSource)
const shoppingCountdown = computed(() =>
  shoppingSeconds.value > 0 ? formatRemaining(shoppingSeconds.value) : ''
)
const shoppingProgress = computed(() => {
  const total = shopping.value?.cooldown_total_seconds ?? 0
  if (total <= 0) return 0
  return Math.min(100, Math.max(0, Math.round(100 - (shoppingSeconds.value / total) * 100)))
})

function lootEntryLabel(entry: {
  item_type: string
  rarity: string
  junk_types: string[]
  weapon_types: string[]
}): string {
  const families = entry.junk_types.length ? entry.junk_types : entry.weapon_types
  const material = (families.length ? families.join(' / ') : entry.item_type).replace(
    /\b\w/g,
    (char) => char.toUpperCase()
  )
  if (entry.rarity === 'common') return material
  return `${entry.rarity.charAt(0).toUpperCase()}${entry.rarity.slice(1)} ${material}`
}

// Send-team state for the in-modal dispatch section. Dispatch mode passes the
// already-filtered candidates straight in (no eligibility fetch) and opens from
// an empty party each time the modal lands on a location.
// Suggested loadout: pre-fill 5/5 (clamped to vault stock) so sending a team is
// one click, not a slider chore.
const DISPATCH_SUPPLY_SUGGESTION = { stimpaks: 5, radaways: 5 }
const {
  selectedDwellerIds,
  selectedStimpaks,
  selectedRadaways,
  stimpakMax,
  radawayMax,
  selectedDwellers,
  canSubmit,
  toggleDweller,
  setStimpaks,
  setRadaways,
  resetOnOpen,
  suppliesPayload,
} = usePartySelection({
  dwellers: () => props.dwellers,
  maxPartySize: () => partyCap.value,
  maxStimpaks: () => props.maxStimpaks,
  maxRadaways: () => props.maxRadaways,
  supplySuggestion: () =>
    isSalvage.value ? { stimpaks: 0, radaways: 0 } : DISPATCH_SUPPLY_SUGGESTION,
})

// The section and its footer confirm appear exactly where the old Dispatch
// button did: a clearable point that is uncleared or re-clearable.
const isSalvage = computed(() => props.location?.action === 'salvage')
const partyCap = computed(() =>
  isSalvage.value
    ? 1
    : isTrade.value
      ? (shopping.value?.party_cap ?? props.maxPartySize)
      : props.maxPartySize
)
const actionable = computed(
  () =>
    !isLocked.value &&
    !dispatchInProgress.value &&
    ((isClearable.value && (!isCleared.value || reclearReady.value)) ||
      isSalvage.value ||
      shoppingReady.value)
)

// Pre-dispatch clearance outlook (design §7). The hard count gate is derived
// from the selected ids independently of power, so missing power data can
// never let an undersized party through the confirm guard.
const clearanceAction = computed(() => isClearable.value && !isSalvage.value && !isTrade.value)
const partyCount = computed(() => selectedDwellerIds.value.length)
const partyPower = computed<number | null>(() => {
  if (selectedDwellers.value.length !== selectedDwellerIds.value.length) return null
  const powers: number[] = []
  for (const dweller of selectedDwellers.value) {
    const power = dweller.combat_power
    if (typeof power !== 'number' || !Number.isFinite(power)) return null
    powers.push(power)
  }
  return sumCombatPower(powers)
})
const minParty = computed(() => {
  const value = clearState.value?.min_party
  return typeof value === 'number' && Number.isFinite(value) && value >= 1 ? value : null
})
// A redirect sends one dweller, so only a soloable clear offers it.
const redirectable = computed(
  () =>
    actionable.value &&
    isClearable.value &&
    !isTrade.value &&
    !isSalvage.value &&
    (minParty.value ?? 1) <= 1 &&
    props.roamers.length > 0
)
const requiredPower = computed(() => {
  const value = clearState.value?.required_power
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
})
const completePower = computed(() => {
  const value = clearState.value?.complete_power
  const required = requiredPower.value
  return typeof value === 'number' &&
    required !== null &&
    Number.isFinite(value) &&
    value >= required
    ? value
    : null
})
const partyTooSmall = computed(
  () => clearanceAction.value && minParty.value !== null && partyCount.value < minParty.value
)
const outlook = computed(() => {
  if (
    !clearanceAction.value ||
    partyPower.value === null ||
    minParty.value === null ||
    requiredPower.value === null ||
    completePower.value === null
  ) {
    return null
  }
  return getClearanceOutlook({
    partyCount: partyCount.value,
    partyPower: partyPower.value,
    minParty: minParty.value,
    requiredPower: requiredPower.value,
    completePower: completePower.value,
  })
})
const showOutlook = computed(
  () =>
    clearanceAction.value &&
    clearState.value !== null &&
    (outlook.value !== null || partyTooSmall.value)
)
const outlookBand = computed(() => outlook.value?.band ?? (partyTooSmall.value ? 'blocked' : null))
const dispatchStatusId = useId()
const dispatchBlocker = computed(() => {
  if (props.suppliesLoading) return 'Loading available dwellers…'
  if (!props.dwellers.length) return 'No available dwellers.'
  if (partyTooSmall.value) {
    const shortfall = (minParty.value ?? 0) - partyCount.value
    return `Need ${shortfall} more dweller${shortfall === 1 ? '' : 's'} to dispatch.`
  }
  return canSubmit.value ? '' : 'Select a dweller to continue.'
})
const outlookMessage = computed(() => {
  switch (outlookBand.value) {
    case 'clean':
      return 'No casualties expected.'
    case 'costly':
      return 'Injuries expected; the site clears if the party survives.'
    case 'repelled':
      return 'Turned back; the party takes injuries and the site stays uncleared.'
    default:
      return ''
  }
})
watch(
  () => props.modelValue,
  (open) => {
    // Reset only on open: the polled locations array replaces the selected
    // object every tick (same id, new reference), so watching the location
    // itself would wipe an in-progress party mid-selection.
    if (open && props.location) resetOnOpen([])
  },
  { immediate: true }
)

function closeModal() {
  isOpen.value = false
}

function confirmDispatch() {
  if (!actionable.value || dispatchBlocker.value) return
  emit('dispatch', {
    dwellerIds: [...selectedDwellerIds.value],
    supplies: suppliesPayload(),
    purpose: isTrade.value ? 'trade' : 'clear',
  })
}

// Expedition-site status projection (mirrors the marker's block_reason).
const siteStatus = computed(() => {
  const site = props.site
  if (!site) return ''
  if (site.block_reason === 'open') return 'IN PROGRESS'
  if (site.cleared) return 'CLEARED'
  return 'READY'
})
const siteCleared = computed(() => siteStatus.value === 'CLEARED')
// Local countdown seeded from the backend snapshot (same staleness rationale
// as the location reclear timer above).
const siteCooldownSource = computed(() => props.site?.cooldown_remaining_seconds ?? 0)
const { secondsLeft: siteCooldownSeconds } = useCountdown(siteCooldownSource)

const siteCooldownCountdown = computed(() =>
  siteCooldownSeconds.value > 0 ? formatRemaining(siteCooldownSeconds.value) : ''
)

const modalTitle = computed(() => {
  if (isLocked.value) return 'Unknown Location'
  return placeName.value
})

async function goToDweller(dwellerId: string) {
  // Close, then let MapView's `?place=` cleanup (a router.replace triggered by the
  // close) run before navigating: issuing the push in the same tick lets that
  // replace cancel it, stranding the user on the map.
  isOpen.value = false
  await nextTick()
  await router.push(`/vault/${vaultId.value}/dwellers/${dwellerId}`)
}

async function goToDwellerChat(dwellerId: string) {
  // Chat opens as a global modal on the map route via `?chat=<id>`. The marker
  // modal closes first so the two dialogs do not stack and fight for focus; the
  // map view itself stays mounted underneath, so no marker state is lost.
  // Wait out the close-triggered `?place=` cleanup, then drop `place` explicitly:
  // a stale query would reopen the marker modal behind the chat dialog.
  isOpen.value = false
  await nextTick()
  const query = { ...route.query }
  delete query.place
  query.chat = dwellerId
  await router.push({ query })
}

function dwellerDisplayName(first: string, last: string | null) {
  return last ? `${first} ${last}` : first
}
</script>

<template>
  <TerminalModal
    :open="isOpen"
    :title="modalTitle"
    :size="actionable ? '3xl' : 'xl'"
    max-height="75"
    :show-footer="actionable"
    footer-class="flex shrink-0 flex-col items-stretch gap-2 border-t border-theme-primary/25 bg-surface-sunken/40 px-5 py-3 sm:flex-row sm:items-center"
    @update:open="isOpen = $event"
  >
    <div class="flex-1 overflow-y-auto overscroll-y-contain px-5 pt-5 pb-5">
      <div v-if="isLocked" class="flex flex-col items-center py-6 text-center">
        <Icon icon="mdi:lock-question" class="h-16 w-16 text-theme-primary/40" />
        <h3 class="mt-4 text-lg font-bold text-theme-primary">Unknown Location</h3>
        <p class="mt-2 max-w-sm text-sm leading-6 text-theme-primary/60">
          Chat with a dweller who has been here to uncover this place.
        </p>
        <div v-if="linkedDwellers" class="mt-4 w-full max-w-sm space-y-1.5 text-left">
          <p class="text-xs font-bold tracking-[0.12em] text-theme-primary/60">KNOWN CONTACTS</p>
          <button
            v-for="d in linkedDwellers"
            :key="d.dweller_id"
            type="button"
            class="dweller-contact flex w-full items-center justify-between gap-3 rounded border border-theme-primary/20 bg-surface px-3 py-2 text-left transition-colors hover:border-theme-primary/60 hover:bg-surface-hover focus:outline-none focus:ring-2 focus:ring-theme-primary/50"
            @click="goToDwellerChat(d.dweller_id)"
          >
            <span class="text-sm text-theme-primary underline underline-offset-2">{{
              dwellerDisplayName(d.first_name, d.last_name)
            }}</span>
            <Icon icon="mdi:message-text-outline" class="h-4 w-4 text-theme-primary/60" />
          </button>
        </div>
      </div>
      <div v-else-if="isSite" class="space-y-4">
        <section class="rounded border border-theme-primary/20 bg-surface-sunken p-4">
          <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
            <p class="text-xs font-bold tracking-[0.14em] text-theme-primary/60">EXPEDITION SITE</p>
            <Badge :variant="siteCleared ? 'default' : 'outline'" class="text-xs">{{
              siteStatus
            }}</Badge>
            <span
              class="ml-auto inline-flex items-center gap-1.5 whitespace-nowrap text-sm font-semibold text-theme-primary/85"
            >
              <Icon icon="mdi:shield-star" class="size-4" />
              Min Lv {{ props.site?.min_dweller_level ?? 0 }}+
            </span>
            <span
              class="inline-flex items-center gap-1.5 whitespace-nowrap text-sm font-semibold text-theme-primary/85"
            >
              <Icon icon="mdi:door" class="size-4" />
              {{ props.site?.room_total ?? 0 }} room{{ props.site?.room_total === 1 ? '' : 's' }}
            </span>
          </div>
        </section>

        <section class="border-l-2 border-theme-primary/50 bg-surface p-4">
          <p class="text-xs font-bold tracking-[0.12em] text-theme-primary/60">SITE NOTES</p>
          <p class="mt-2 text-sm leading-6 text-theme-primary/85">{{ description }}</p>
        </section>

        <section v-if="siteCleared" class="border-t border-theme-primary/20 pt-4">
          <div class="flex flex-wrap items-center gap-2">
            <p class="text-xs font-bold tracking-[0.12em] text-theme-primary/60">CLEAR STATUS</p>
            <Badge
              variant="default"
              class="border-theme-primary bg-theme-primary/10 text-theme-primary terminal-glow"
            >
              CLEARED
            </Badge>
            <span
              v-if="siteCooldownCountdown"
              class="flex items-center gap-2 text-sm text-theme-primary/75"
            >
              <Icon icon="mdi:clock-outline" class="size-4" />
              Cooldown: {{ siteCooldownCountdown }}
            </span>
          </div>
        </section>
      </div>
      <div v-else class="space-y-3">
        <!-- Identity: the place's own pictogram, archetype, state, then what is known of it. -->
        <section class="rounded border border-theme-primary/20 bg-surface-sunken p-3">
          <div class="flex items-start gap-3">
            <img
              v-if="pictogram"
              :src="pictogram"
              alt=""
              class="place-pictogram size-12 shrink-0"
            />
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-x-4 gap-y-2 sm:justify-between">
                <div class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
                  <Badge v-if="!placeGroup" :variant="badgeVariant" :class="badgeClass">{{
                    placeTypeLabel
                  }}</Badge>
                  <span
                    v-if="placeGroup"
                    class="flex items-center gap-1.5 text-sm font-semibold text-theme-primary/85"
                    :title="placeGroup.description"
                  >
                    <Icon :icon="placeGroup.icon" class="size-4 shrink-0" />
                    {{ placeGroup.label }}
                  </span>
                  <span
                    v-if="
                      !isLocked &&
                      placeGroup &&
                      riskLabel(placeGroup.risk, placeGroup.base_difficulty)
                    "
                    class="text-xs text-theme-primary/65"
                  >
                    · {{ riskLabel(placeGroup.risk, placeGroup.base_difficulty) }}
                  </span>
                </div>
                <div class="flex items-center gap-3">
                  <span
                    v-if="isClearable && reinforcement > 0"
                    class="inline-flex items-center gap-1 whitespace-nowrap text-sm font-semibold text-theme-primary/85"
                    title="Each clear brings tougher defenders next time"
                  >
                    <Icon icon="mdi:shield-alert" class="size-4" />
                    Reinforced +{{ reinforcement }}
                  </span>
                  <Badge
                    class="text-xs"
                    :variant="identityStatusVariant"
                    :class="identityStatusClass"
                  >
                    {{ identityStatus }}
                  </Badge>
                </div>
              </div>
              <p class="mt-2 text-sm leading-6 text-theme-primary/85">{{ description }}</p>
              <p
                v-if="firstFind"
                class="mt-1.5 flex items-center gap-1.5 text-xs text-theme-primary/70"
              >
                <Icon icon="mdi:flag-checkered" class="h-3.5 w-3.5" />
                {{ firstFind }}
              </p>
            </div>
          </div>
          <p
            v-if="isVaultMarker"
            class="mt-3 border-t border-theme-primary/20 pt-3 text-xs leading-5 text-theme-primary/60"
          >
            No overseer is recorded for this signal. It is not a travel destination — raids launch
            from another overseer's vault on the atlas.
          </p>
          <p
            v-if="missingPiece"
            class="mt-3 flex items-center gap-2 text-sm font-semibold text-theme-primary"
          >
            <Icon icon="mdi:map-marker" class="size-4" /> Missing collectible ·
            {{ missingPiece.name }}
          </p>
        </section>

        <!-- Shopping-trip offer (issue 1493): the settlement's own material for a flat fee. -->
        <section
          v-if="shopping"
          class="relative overflow-hidden rounded-lg border border-warning/40 bg-gradient-to-br from-warning/10 via-warning/5 to-transparent p-4"
        >
          <Icon
            icon="mdi:cart-outline"
            class="pointer-events-none absolute -right-4 -top-4 h-20 w-20 text-warning/10"
          />
          <div class="flex items-center justify-between gap-3">
            <p class="flex items-center gap-2 text-xs font-bold tracking-[0.12em] text-warning">
              <Icon
                icon="mdi:cart-outline"
                class="h-4 w-4"
                :class="dispatchInProgress && isTrade ? 'animate-pulse' : ''"
              />
              SHOPPING TRIP
            </p>
            <span
              class="rounded-full border border-warning/40 px-2 py-0.5 font-mono text-[10px] uppercase tracking-widest text-warning/90"
            >
              {{ shoppingBand }}
            </span>
          </div>
          <dl class="mt-3 grid grid-cols-2 gap-3 text-xs">
            <div>
              <dt class="text-theme-primary/50">Trader</dt>
              <dd class="font-semibold text-theme-primary">{{ shoppingMerchant }}</dd>
            </div>
            <div>
              <dt class="text-theme-primary/50">Trades in</dt>
              <dd class="font-semibold text-theme-primary">{{ shoppingTrade }}</dd>
            </div>
            <div class="col-span-2">
              <dt class="text-theme-primary/50">Hauling</dt>
              <dd class="font-semibold text-theme-primary">{{ shoppingStock }}</dd>
            </div>
            <div>
              <dt class="text-theme-primary/50">Fee</dt>
              <dd class="font-semibold text-theme-primary">{{ shopping.caps_cost }} caps</dd>
            </div>
          </dl>
          <div v-if="shoppingCountdown">
            <p class="mt-3 flex items-center justify-between text-[11px] text-theme-primary/70">
              <span class="flex items-center gap-1.5">
                <Icon icon="mdi:timer-sand" class="h-3.5 w-3.5" />
                Next trip
              </span>
              <span class="font-mono text-warning">{{ shoppingCountdown }}</span>
            </p>
            <div class="mt-1.5 h-1 overflow-hidden rounded-full bg-theme-primary/10">
              <div
                class="h-full rounded-full bg-warning/70 transition-[width] duration-700 ease-out"
                :style="{ width: `${shoppingProgress}%` }"
              />
            </div>
          </div>
          <p
            v-else-if="shoppingReady"
            class="mt-3 flex items-center gap-1.5 text-[11px] text-theme-primary/60"
          >
            <Icon icon="mdi:cart-check" class="h-3.5 w-3.5" />
            Ready to load — no XP, no combat
          </p>
          <p
            v-if="
              shopping.refusal_reason && shopping.refusal_reason !== 'No shopping trip ready yet'
            "
            class="mt-3 flex items-center gap-1.5 text-[11px] text-warning"
          >
            <Icon icon="mdi:alert-circle-outline" class="h-3.5 w-3.5" />
            {{ shopping.refusal_reason }}
          </p>
        </section>

        <!-- What a clear pays: each roll on its own, rarer ones in their colour. -->
        <section
          v-if="
            isClearable &&
            (lootPreview.length || xpPerSurvivor > 0 || (isCleared && reclearCountdown))
          "
          class="space-y-2"
        >
          <template v-if="lootPreview.length">
            <p class="text-xs font-bold tracking-[0.12em] text-theme-primary/60">POSSIBLE LOOT</p>
            <ul class="flex flex-wrap gap-1.5">
              <li
                v-for="(entry, i) in lootPreview"
                :key="i"
                class="loot-entry rounded border px-2 py-0.5 text-xs"
                :class="
                  entry.rarity === 'common'
                    ? 'border-theme-primary/30 text-theme-primary/85'
                    : [getRarityBorderClass(entry.rarity), getRarityTextClass(entry.rarity)]
                "
              >
                {{ lootEntryLabel(entry) }}
              </li>
            </ul>
          </template>
          <p
            v-if="xpPerSurvivor > 0"
            class="flex items-center gap-1.5 text-xs text-theme-primary/70"
          >
            <Icon icon="mdi:star-four-points" class="h-3.5 w-3.5 shrink-0" />
            {{ xpPerSurvivor }} XP per survivor
          </p>
          <p
            v-if="isCleared && reclearCountdown"
            class="flex items-center gap-1.5 text-xs text-theme-primary/75"
          >
            <Icon icon="mdi:clock-outline" class="h-3.5 w-3.5 shrink-0" />
            Re-clear available: {{ reclearCountdown }}
          </p>
        </section>

        <p
          v-if="dispatchInProgress"
          class="flex items-center gap-1.5 border-t border-theme-primary/20 pt-4 text-xs text-warning"
        >
          <Icon icon="mdi:walk" class="h-3.5 w-3.5" />
          Party en route — dispatch again when they return
        </p>

        <!-- Dispatch first: choosing the dwellers is the reason the card is open. -->
        <section v-if="actionable" class="space-y-3 border-t border-theme-primary/20 pt-4">
          <div class="flex flex-wrap items-center justify-between gap-2">
            <p class="text-xs font-bold tracking-[0.12em] text-theme-primary/60">
              {{ isSalvage ? 'SEND A SCAVENGER' : isTrade ? 'SEND A PARTY TO SHOP' : 'SEND TEAM' }}
            </p>
            <span
              v-if="clearanceAction && minParty !== null"
              class="text-sm font-semibold text-theme-primary/65"
            >
              {{ minParty }} required
            </span>
          </div>
          <p v-if="travel" class="flex items-center gap-1.5 text-xs text-theme-primary/65">
            <Icon :icon="travel.on_road ? 'mdi:road-variant' : 'mdi:walk'" class="h-3.5 w-3.5" />
            {{ travel.hours }} h to get there{{ travel.on_road ? ', by road' : '' }}
          </p>
          <p
            v-if="travel?.tollbooths?.length"
            class="flex items-center gap-1.5 text-xs text-warning"
          >
            <Icon icon="mdi:boom-gate" class="h-3.5 w-3.5" />
            {{
              travel.tollbooths.length === 1
                ? 'A raider tollbooth'
                : `${travel.tollbooths.length} raider tollbooths`
            }}
            on the way: {{ travel.toll }} caps, or fight or go around
          </p>
          <PartySlots
            :selected-dwellers="selectedDwellers"
            :selected-count="selectedDwellerIds.length"
            :max-party-size="partyCap"
            @remove="toggleDweller"
          />
          <PartyOutlook
            v-if="showOutlook"
            title="CLEARANCE OUTLOOK"
            :band="outlookBand"
            :message="outlookMessage"
            :party-power="partyPower"
            :required-power="requiredPower"
            :complete-power="completePower"
          />
          <AvailableDwellers
            :dwellers="dwellers"
            :selected-ids="selectedDwellerIds"
            :max-party-size="partyCap"
            :is-loading="suppliesLoading"
            :show-eligible-badge="false"
            :error="null"
            @toggle="toggleDweller"
          />
          <SupplySliders
            v-if="!isSalvage && !isTrade"
            :selected-stimpaks="selectedStimpaks"
            :selected-radaways="selectedRadaways"
            :max-stimpaks="maxStimpaks"
            :max-radaways="maxRadaways"
            :stimpak-max="stimpakMax"
            :radaway-max="radawayMax"
            @update:stimpaks="setStimpaks"
            @update:radaways="setRadaways"
          />
        </section>

        <section v-if="redirectable" class="space-y-2 border-t border-theme-primary/20 pt-4">
          <p class="text-xs font-bold tracking-[0.12em] text-theme-primary/60">
            REDIRECT AN EXPLORER
          </p>
          <div class="flex flex-wrap gap-2">
            <Button
              v-for="roamer in roamers"
              :key="roamer.explorationId"
              variant="secondary"
              size="sm"
              @click="emit('redirect', roamer.explorationId)"
            >
              <Icon icon="mdi:directions-fork" class="h-4 w-4" />
              Send {{ roamer.name }} here
            </Button>
          </div>
        </section>

        <section v-if="linkedDwellers" class="border-t border-theme-primary/20 pt-3">
          <p class="text-xs font-bold tracking-[0.12em] text-theme-primary/60">KNOWN DWELLERS</p>
          <ul
            class="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-theme-primary/85"
          >
            <li v-for="d in linkedDwellers" :key="d.dweller_id">
              <button
                type="button"
                class="dweller-entry rounded px-1 py-1 text-left transition-colors hover:text-theme-primary focus-visible:outline-2 focus-visible:outline-theme-primary"
                @click="goToDweller(d.dweller_id)"
              >
                <span class="underline underline-offset-2">
                  {{ dwellerDisplayName(d.first_name, d.last_name) }}
                </span>
                <span class="ml-1 text-xs text-theme-primary/65">
                  {{ d.relation === 'origin' ? 'Origin' : 'Visited' }}
                </span>
              </button>
            </li>
          </ul>
        </section>
      </div>
    </div>

    <template #footer>
      <p
        :id="dispatchStatusId"
        role="status"
        class="text-xs text-theme-primary/80 sm:mr-auto"
        :class="{ 'sr-only': !dispatchBlocker }"
      >
        {{ dispatchBlocker }}
      </p>
      <div class="flex shrink-0 justify-end gap-3">
        <Button variant="secondary" size="sm" @click="closeModal">Cancel</Button>
        <Button
          size="sm"
          :disabled="!!dispatchBlocker"
          :aria-describedby="dispatchBlocker ? dispatchStatusId : undefined"
          @click="confirmDispatch"
        >
          <Icon
            :icon="isSalvage ? 'mdi:magnify' : isTrade ? 'mdi:cart-outline' : 'mdi:send'"
            class="h-4 w-4"
          />
          {{ isSalvage ? 'Search' : isTrade ? 'Send party' : 'Dispatch' }}
        </Button>
      </div>
    </template>
  </TerminalModal>
</template>
