<script setup lang="ts">
import { notifyErrorOnce } from '@/core/utils/errorHandler'
import { computed, ref, watch } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { Button } from '@/core/components/ui/button'
import RewardCard from '@/core/components/common/RewardCard.vue'
import TerminalModal from '@/core/components/common/TerminalModal.vue'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useToast } from '@/core/composables/useToast'
import { useExplorationStore, type RewardsSummary } from '@/modules/exploration/stores/exploration'
import ExplorationItemRow from '@/modules/exploration/components/ExplorationItemRow.vue'

interface Props {
  rewards: RewardsSummary | null
  dwellerName: string
  show: boolean
  explorationId?: string
  pendingOnly?: boolean
}

const props = withDefaults(defineProps<Props>(), { explorationId: '', pendingOnly: false })
const toast = useToast()
const authStore = useAuthStore()
const explorationStore = useExplorationStore()

// Guard against null rewards
const safeRewards = computed(
  () =>
    props.rewards || {
      caps: 0,
      items: [],
      overflow_items: [],
      experience: 0,
      distance: 0,
      enemies_defeated: 0,
      events_encountered: 0,
    }
)
const emit = defineEmits<{
  close: [hasUnresolvedOverflow: boolean]
  resolved: []
}>()

// Overflow items live here until each is Taken or Sold; the backend holds the
// source of truth and every action replaces this list from its response.
const unclaimed = ref([...(props.rewards?.overflow_items ?? [])])
watch(
  () => props.rewards,
  (rewards) => {
    unclaimed.value = [...(rewards?.overflow_items ?? [])]
    legacyOverflow.value = false
  }
)

const hasOverflow = computed(() => unclaimed.value.length > 0)
const capsCredited = computed(() => safeRewards.value.caps_credited ?? safeRewards.value.caps)
const capsCapped = computed(
  () =>
    safeRewards.value.caps_credited !== undefined &&
    safeRewards.value.caps_credited < safeRewards.value.caps
)
const resolvedExplorationId = computed(
  () => safeRewards.value.exploration_id || props.explorationId
)
const busyIndex = ref<number | null>(null)
const bulkBusy = ref(false)
const legacyOverflow = ref(false)
const requiresResolution = computed(() => hasOverflow.value && !legacyOverflow.value)
const overflowBusy = computed(() => busyIndex.value !== null || bulkBusy.value)

const statusOf = (error: unknown): number | undefined =>
  (error as { status?: number | null }).status ??
  (error as { response?: { status?: number } }).response?.status

/** Junk of any rarity, or common-rarity gear; rare and legendary gear stays for the player. */
const isBulkSellable = (entry: (typeof unclaimed.value)[number]): boolean => {
  const itemType = entry.item_type ?? 'junk'
  if (itemType === 'stimpak' || itemType === 'radaway') return false
  if (itemType === 'weapon' || itemType === 'outfit')
    return (entry.rarity ?? '').toLowerCase() === 'common'
  return true
}

const bulkSellCandidates = computed(() => unclaimed.value.filter(isBulkSellable))

// Only quote caps when every candidate carries its catalog price; otherwise the label stays honest.
const bulkEstimate = computed(() => {
  const candidates = bulkSellCandidates.value
  if (candidates.length === 0 || candidates.some((entry) => typeof entry.value !== 'number'))
    return null
  return candidates.reduce(
    (total, entry) => total + (entry.value as number) * (entry.quantity || 1),
    0
  )
})

const bulkSellLabel = computed(() =>
  bulkEstimate.value === null
    ? 'Sell junk & commons'
    : `Sell junk & commons (+${bulkEstimate.value} caps)`
)

const resolveOverflow = async (action: 'take' | 'sell', index: number, notify = true) => {
  if (!resolvedExplorationId.value || !authStore.token || overflowBusy.value) return undefined
  const explorationId = resolvedExplorationId.value
  const name = unclaimed.value[index]?.item_name ?? 'Item'
  busyIndex.value = index
  try {
    const result = await explorationStore.resolveOverflowItem(explorationId, action, index)
    // A newer report may have taken over the modal while the request was in flight; its list wins.
    if (resolvedExplorationId.value !== explorationId) return undefined
    unclaimed.value = result.unclaimed_loot
    emit('resolved')
    if (notify)
      toast.success(
        action === 'take' ? `Stored ${name}` : `Sold ${name} for +${result.caps_granted} caps`
      )
    return result
  } catch (error) {
    if (statusOf(error) === 404) {
      legacyOverflow.value = true
      toast.info('These items were left behind before overflow resolution was available')
      return undefined
    }
    notifyErrorOnce(error, action === 'take' ? 'Could not take item' : 'Could not sell item')
    return undefined
  } finally {
    busyIndex.value = null
  }
}

const reportBulkSale = (sold: number, caps: number) => {
  if (sold) toast.success(`Sold ${sold} item${sold === 1 ? '' : 's'} for +${caps} caps`)
}

const sellJunkAndCommons = async () => {
  if (!resolvedExplorationId.value || !authStore.token || overflowBusy.value) return
  const explorationId = resolvedExplorationId.value
  const sold = bulkSellCandidates.value.length
  bulkBusy.value = true
  try {
    const result = await explorationStore.resolveOverflowBulk(explorationId)
    // A newer report may have taken over the modal while the sale was in flight; its list wins.
    if (resolvedExplorationId.value !== explorationId) return
    unclaimed.value = result.unclaimed_loot
    emit('resolved')
    reportBulkSale(sold, result.caps_granted)
  } catch (error) {
    if (statusOf(error) === 404) {
      legacyOverflow.value = true
      toast.info('These items were left behind before overflow resolution was available')
      return
    }
    notifyErrorOnce(error, 'Could not sell junk and common gear')
  } finally {
    bulkBusy.value = false
  }
}

const sellAll = async () => {
  let sold = 0
  let caps = 0
  while (unclaimed.value.length > 0) {
    const result = await resolveOverflow('sell', 0, false)
    if (!result) {
      reportBulkSale(sold, caps)
      return
    }
    sold++
    caps += result.caps_granted
  }
  reportBulkSale(sold, caps)
}

const returnedSupplies = computed(() =>
  [
    {
      key: 'stimpaks',
      icon: 'mdi:medical-bag',
      label: 'Stimpaks',
      carried: safeRewards.value.stimpaks ?? 0,
      stored: safeRewards.value.stimpaks_stored,
    },
    {
      key: 'radaways',
      icon: 'mdi:radioactive',
      label: 'Radaways',
      carried: safeRewards.value.radaways ?? 0,
      stored: safeRewards.value.radaways_stored,
    },
  ].filter((supply) => supply.carried > 0)
)

const supplyValue = (carried: number, stored?: number): string => {
  if (stored === undefined) return `${carried} carried back`
  const lost = carried - stored
  const base = `${stored} of ${carried} stored`
  return lost > 0 ? `${base} · ${lost} lost — medical storage full` : base
}

const tryClose = () => emit('close', requiresResolution.value)
</script>

<template>
  <TerminalModal
    :open="show"
    title="Exploration Complete!"
    icon="mdi:treasure-chest"
    size="xl"
    max-height="75"
    @close="tryClose"
  >
    <div class="flex-1 overflow-y-auto px-5 pt-5 pb-5">
      <!-- Dweller Name -->
      <div
        class="mb-6 flex items-center gap-2 rounded border border-theme-primary/20 bg-theme-primary/5 p-4 text-lg font-semibold text-theme-primary"
      >
        <Icon icon="mdi:account-check" class="h-6 w-6 shrink-0" />
        {{ dwellerName }} has returned from the wasteland!
      </div>

      <p v-if="!pendingOnly" class="mb-6 text-sm text-theme-primary/70">
        Caps, XP and storable loot were credited when the crew arrived.
        <span v-if="capsCapped">The vault wallet cap limited the credited caps.</span>
      </p>

      <!-- Recalled Early Banner -->
      <div
        v-if="safeRewards.recalled_early"
        class="mb-6 flex items-center gap-2 rounded border border-warning/30 bg-warning/10 p-3 text-sm text-warning"
      >
        <Icon icon="mdi:information" class="h-6 w-6 shrink-0" />
        Recalled early ({{ Math.round(safeRewards.progress_percentage || 0) }}% complete) - Reduced
        rewards
      </div>

      <!-- Overflow Items (Storage Full) -->
      <div v-if="hasOverflow" class="mb-8">
        <h3 class="panel-header text-lg font-bold text-theme-primary">
          <span class="flex items-center gap-2">
            <Icon icon="mdi:package-variant-closed-remove" />
            {{
              legacyOverflow ? 'Storage Full — Items Left Behind' : 'Storage Full — Needs Decision'
            }}
          </span>
        </h3>
        <p v-if="legacyOverflow" class="text-sm text-theme-primary/70">
          This report predates overflow resolution. These items were left behind.
        </p>
        <div v-else class="flex flex-col gap-3">
          <p class="text-sm text-theme-primary/70">
            Storage is full, so these items are waiting outside it. Sell the junk and common gear to
            clear the clutter; rares and legendaries stay here until you decide.
          </p>
          <ExplorationItemRow
            v-for="(item, index) in unclaimed"
            :key="`${item.item_name}-${index}`"
            :item="item"
          >
            <div class="overflow-actions flex shrink-0 gap-2">
              <Button size="sm" :disabled="overflowBusy" @click="resolveOverflow('take', index)">
                <Icon v-if="busyIndex === index" icon="mdi:loading" class="animate-spin" />
                Take
              </Button>
              <Button
                size="sm"
                variant="secondary"
                :disabled="overflowBusy"
                @click="resolveOverflow('sell', index)"
              >
                Sell
              </Button>
            </div>
          </ExplorationItemRow>
          <div class="flex flex-wrap justify-end gap-2">
            <Button
              v-if="bulkSellCandidates.length > 0"
              size="sm"
              variant="outline"
              class="sell-junk-btn"
              :disabled="overflowBusy"
              @click="sellJunkAndCommons"
            >
              <Icon v-if="bulkBusy" icon="mdi:loading" class="animate-spin" />
              {{ bulkSellLabel }}
            </Button>
            <Button
              v-if="unclaimed.length > 1"
              size="sm"
              variant="secondary"
              class="sell-all-btn"
              :disabled="overflowBusy"
              @click="sellAll"
            >
              Sell all remaining
            </Button>
          </div>
        </div>
      </div>

      <!-- Rewards Grid -->
      <div
        v-if="!pendingOnly"
        class="mb-8 grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-4"
      >
        <RewardCard
          icon="mdi:star"
          label="Total party XP"
          :value="`+${safeRewards.experience} XP`"
          variant="experience"
          span
        />
        <RewardCard
          icon="mdi:coins"
          label="Bottle Caps"
          :value="String(capsCredited)"
          variant="caps"
          span
        />
        <RewardCard
          icon="mdi:map-marker-distance"
          label="Distance Traveled"
          :value="`${safeRewards.distance} miles`"
          variant="distance"
        />
        <RewardCard
          icon="mdi:skull"
          label="Enemies Defeated"
          :value="String(safeRewards.enemies_defeated)"
          variant="enemies"
        />
        <RewardCard
          icon="mdi:map-marker-alert"
          label="Events Encountered"
          :value="String(safeRewards.events_encountered)"
          variant="events"
        />
      </div>

      <!-- Items Found -->
      <div v-if="safeRewards.items && safeRewards.items.length > 0" class="mt-6">
        <h3 class="panel-header text-lg font-bold text-theme-primary">
          <span class="flex items-center gap-2">
            <Icon icon="mdi:package-variant" />
            Stored in Vault
          </span>
        </h3>
        <div class="flex flex-col gap-3">
          <ExplorationItemRow v-for="(item, index) in safeRewards.items" :key="index" :item="item">
            <Icon icon="mdi:check-circle" class="h-6 w-6 shrink-0 text-theme-primary" />
          </ExplorationItemRow>
        </div>
      </div>

      <div
        v-else-if="!hasOverflow"
        class="flex flex-col items-center justify-center gap-4 px-8 py-12 text-theme-primary/50"
      >
        <Icon icon="mdi:package-variant-closed" class="h-16 w-16" />
        <p>No items found during this exploration</p>
      </div>

      <!-- Returned Supplies -->
      <div v-if="returnedSupplies.length > 0" class="returned-supplies mt-6">
        <h3 class="panel-header text-lg font-bold text-theme-primary">
          <span class="flex items-center gap-2">
            <Icon icon="mdi:medical-bag" />
            Returned Supplies
          </span>
        </h3>
        <div class="grid grid-cols-[repeat(auto-fit,minmax(180px,1fr))] gap-4">
          <RewardCard
            v-for="supply in returnedSupplies"
            :key="supply.key"
            :icon="supply.icon"
            :label="supply.label"
            :value="supplyValue(supply.carried, supply.stored)"
          />
        </div>
      </div>
    </div>

    <template #footer>
      <Button variant="default" class="report-action-btn w-full" @click="tryClose">
        <Icon :icon="requiresResolution ? 'mdi:clock-outline' : 'mdi:check-bold'" />
        {{ requiresResolution ? 'Resolve Later' : 'Close Report' }}
      </Button>
    </template>
  </TerminalModal>
</template>
