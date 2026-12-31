<script setup lang="ts">
import { ref, computed, onMounted, onScopeDispose, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useStorageStore } from '../stores/storage'
import { useRoute } from 'vue-router'
import { useAuthStore } from '@/modules/auth/stores/auth'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { refreshNukaColaCount } from '@/modules/vault/composables/useNukaColaCount'
import { useToast } from '@/core/composables/useToast'
import { useSound } from '@/core/composables/useSound'
import { petCarrierSound } from '@/core/audio/soundManifest'
import { vaultPet } from '@/modules/pets/models/pet'
import { useAsyncAction } from '@/core/composables/useAsyncAction'
import { type StorageItemsResponse, type GearPlanRow } from '../services/storageService'
import type { components } from '@/core/types/api.generated'
import { notifyErrorOnce, handleStoreError } from '@/core/utils/errorHandler'
import { Icon } from '@iconify/vue/offline'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/core/components/ui/tabs'
import PageHeader from '@/core/components/common/PageHeader.vue'
import VaultPageShell from '@/core/components/common/VaultPageShell.vue'
import PageHeaderMetric from '@/core/components/common/PageHeaderMetric.vue'
import SellQuantityDialog from '../components/SellQuantityDialog.vue'
import StorageItemCard from '../components/StorageItemCard.vue'
import GearRecommendation from '../components/GearRecommendation.vue'
import LunchboxOpenModal from '../components/LunchboxOpenModal.vue'
import PetCarrierOpenModal from '../components/PetCarrierOpenModal.vue'
import TerminalEmptyState from '@/core/components/common/TerminalEmptyState.vue'
import { Input } from '@/core/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/core/components/ui/select'
import {
  filterStorageItems,
  type FilterableStorageItem,
  type StorageSortKey,
} from '@/modules/storage/utils/storageFilters'

const route = useRoute()
const authStore = useAuthStore()
const vaultStore = useVaultStore()
const toast = useToast()
const { playSound } = useSound()

const vaultId = computed(() => route.params.id as string)
const storageStore = useStorageStore()
onScopeDispose(storageStore.retain())
const {
  space: storageSpace,
  items: storageItems,
  isLoading,
  maintenance,
  maintenanceMode,
} = storeToRefs(storageStore)
const runFetchStorageData = (id: string) => storageStore.refresh(id)

const activeTab = ref<'weapons' | 'outfits' | 'junk' | 'supplies' | 'pets'>('weapons')
type StorageTab = typeof activeTab.value
type StorageItem =
  | StorageItemsResponse[Exclude<StorageTab, 'supplies'>][number]
  | StorageItemsResponse['items'][number]
interface DisplayStorageItem {
  id: string
  item: StorageItem
  count: number
  ids: string[]
}

const selectTab = (tab: string) => {
  if (
    tab === 'weapons' ||
    tab === 'outfits' ||
    tab === 'junk' ||
    tab === 'supplies' ||
    tab === 'pets'
  )
    activeTab.value = tab
}

const tabs = computed<Array<{ key: StorageTab; label: string }>>(() => [
  { key: 'weapons', label: `Weapons (${weapons.value.length})` },
  { key: 'outfits', label: `Outfits (${outfits.value.length})` },
  { key: 'junk', label: `Junk (${junk.value.length})` },
  { key: 'supplies', label: `Supplies (${supplies.value.length})` },
  { key: 'pets', label: `Pets (${pets.value.length})` },
])

// Fetch storage data
const fetchStorageData = async () => {
  if (!vaultId.value || !authStore.token) return

  await runFetchStorageData(vaultId.value)
}

onMounted(async () => {
  // Load vault if not already loaded (the shared action is idempotent)
  if (vaultId.value && authStore.token) {
    await vaultStore.ensureVaultLoaded(vaultId.value)
  }
  fetchStorageData()
})

watch(vaultId, () => {
  void fetchStorageData()
})

// Computed item lists
const weapons = computed(() => storageItems.value.weapons || [])
const outfits = computed(() => storageItems.value.outfits || [])
const junk = computed(() => storageItems.value.junk || [])
const supplies = computed(() => storageItems.value.items || [])
const pets = computed(() => storageItems.value.pets || [])

const totalItems = computed(
  () =>
    weapons.value.length +
    outfits.value.length +
    junk.value.length +
    supplies.value.length +
    pets.value.length
)

// Every field StorageItemCard/ItemCard renders, in a fixed order. A stack may
// only merge instances the player cannot tell apart, because a sale can include
// the whole row: two pipe rifles with different damage must stay separate rows.
// Add any newly displayed field here.
const STACK_KEY_FIELDS = [
  'name',
  'rarity',
  'value',
  'description',
  'image_url',
  'weapon_type',
  'weapon_subtype',
  'outfit_type',
  'junk_type',
  'item_type',
  'stat',
  'damage_min',
  'damage_max',
  'gender',
  'strength',
  'perception',
  'endurance',
  'charisma',
  'intelligence',
  'agility',
  'luck',
  'fire_resist',
  'radiation_resist',
] as const

const stackKey = (entry: StorageItem): string =>
  JSON.stringify(STACK_KEY_FIELDS.map((field) => (entry as Record<string, unknown>)[field]))

const groupForStack = (items: StorageItem[]): DisplayStorageItem[] => {
  const grouped = new Map<string, DisplayStorageItem>()

  for (const entry of items) {
    const key = stackKey(entry)
    const group = grouped.get(key)
    if (group) {
      group.count++
      group.ids.push(entry.id)
      continue
    }
    grouped.set(key, { id: entry.id, item: entry, count: 1, ids: [entry.id] })
  }

  return Array.from(grouped.values())
}

const groupedJunk = computed(() => groupForStack(junk.value))
const groupedSupplies = computed(() => groupForStack(supplies.value))
const groupedWeapons = computed(() => groupForStack(weapons.value))
const groupedOutfits = computed(() => groupForStack(outfits.value))

// Card type for the item display: fixed per equipment tab, read off generic supplies
const cardItemType = (entry: DisplayStorageItem): string => {
  if (activeTab.value === 'weapons') return 'weapon'
  if (activeTab.value === 'outfits') return 'outfit'
  if (activeTab.value === 'junk') return 'junk'
  if (activeTab.value === 'pets') return 'pet'
  return 'item_type' in entry.item ? String(entry.item.item_type) : 'misc'
}

// Active items based on tab
const activeItems = computed<DisplayStorageItem[]>(() => {
  switch (activeTab.value) {
    case 'weapons':
      return groupedWeapons.value
    case 'outfits':
      return groupedOutfits.value
    case 'supplies':
      return groupedSupplies.value
    case 'junk':
      return groupedJunk.value
    case 'pets':
      return pets.value.map((item) => ({ id: item.id, item, count: 1, ids: [item.id] }))
    default:
      return []
  }
})

// A stack can contain several allocated copies. Preserve the plan order and exact IDs.
const recommendations = computed(() => {
  const tab = activeTab.value
  const byStack = new Map<string, GearPlanRow[]>()
  if (tab !== 'weapons' && tab !== 'outfits') return byStack
  const rows = storageStore.gearPlan?.[tab] ?? []
  const stackIds = new Map(
    activeItems.value.flatMap((stack) => stack.ids.map((id) => [id, stack.id] as const))
  )
  for (const row of rows) {
    const id = stackIds.get(row.item_id)
    if (id) byStack.set(id, [...(byStack.get(id) ?? []), row])
  }
  return byStack
})

const searchQuery = ref('')
const rarityFilter = ref('all')
const sortBy = ref<StorageSortKey | 'none'>('none')
const rarityOptions = [
  { value: 'all', label: 'All rarities' },
  { value: 'common', label: 'Common' },
  { value: 'rare', label: 'Rare' },
  { value: 'legendary', label: 'Legendary' },
]
const sortOptions = computed<Array<{ value: StorageSortKey | 'none'; label: string }>>(() => [
  { value: 'none', label: 'Default order' },
  { value: 'name', label: 'Name' },
  { value: 'value', label: 'Value' },
  ...(activeTab.value === 'weapons' ? [{ value: 'damage' as const, label: 'Damage' }] : []),
  { value: 'rarity', label: 'Rarity' },
])

/** The grid shows the filtered view; tab counts and stacks stay on the full list. */
const visibleItems = computed(() =>
  filterStorageItems(activeItems.value, {
    query: searchQuery.value,
    rarity: rarityFilter.value === 'all' ? '' : rarityFilter.value,
    sort: sortBy.value === 'none' ? '' : sortBy.value,
    getItem: (entry) => entry.item as unknown as FilterableStorageItem,
  })
)

const saleId = ref<string | null>(null)
const sale = computed(() => activeItems.value.find((row) => row.id === saleId.value))
function cancelSale(): void {
  playSound('inventoryCancel', 'ui')
  saleId.value = null
}
const selling = ref(false)
watch([vaultId, activeTab, () => authStore.sessionGeneration], () => {
  saleId.value = null
})
watch(sale, (row) => {
  if (!row || row.count < 2) saleId.value = null
})

async function handleSellItem(row: DisplayStorageItem | undefined, quantity = 1) {
  if (!row || isLoading.value || selling.value) return
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > row.count) return
  const tab = activeTab.value
  if (tab !== 'weapons' && tab !== 'outfits' && tab !== 'junk') return
  const sell = {
    weapons: storageStore.sellWeapon,
    outfits: storageStore.sellOutfit,
    junk: storageStore.sellJunk,
  }[tab]
  const session = authStore.sessionGeneration
  const vault = vaultId.value
  const current = () => vault === vaultId.value && session === authStore.sessionGeneration
  const itemIds = row.ids.slice(0, quantity)
  saleId.value = null
  selling.value = true
  let sold = 0
  try {
    for (const id of itemIds) {
      await sell(id)
      if (!current()) return
      sold += 1
    }

    playSound(itemIds.length > 1 ? 'inventorySellAll' : 'inventoryConfirm', 'ui')
    toast.success(
      itemIds.length > 1 ? `Sold ${itemIds.length} items successfully` : 'Item sold successfully'
    )
  } catch (error) {
    if (!current()) return
    notifyErrorOnce(error, 'Failed to sell item')
    if (sold > 0) {
      toast.warning(`Sold ${sold} of ${itemIds.length} items. Check your storage for the rest.`)
    }
  } finally {
    // A lost reply can hide a completed sale. Reload both balances and inventory.
    if (current()) await refreshAfterSale()
    selling.value = false
  }
}

const refreshAfterSale = async () => {
  try {
    await fetchStorageData()
    if (vaultId.value && authStore.token) await vaultStore.refreshVault(vaultId.value)
  } catch (error) {
    notifyErrorOnce(error, 'Storage could not refresh')
  }
}

// Scrap item handler
const handleScrapItem = async (
  itemId: string,
  itemType: 'weapon' | 'outfit' | 'weapons' | 'outfits'
) => {
  try {
    // Normalize type
    const normalizedType =
      itemType === 'weapons' ? 'weapon' : itemType === 'outfits' ? 'outfit' : itemType

    switch (normalizedType) {
      case 'weapon':
        await storageStore.scrapWeapon(itemId)
        break
      case 'outfit':
        await storageStore.scrapOutfit(itemId)
        break
    }

    toast.success('Item scrapped for materials')

    await fetchStorageData()
    if (vaultId.value && authStore.token) {
      await vaultStore.refreshVault(vaultId.value)
    }
  } catch (error) {
    notifyErrorOnce(error, 'Failed to scrap item')
  }
}

// Previewing a sealed lunchbox is free; only Reveal Contents consumes it.
const showLunchboxModal = ref(false)
const selectedLunchboxId = ref<string | null>(null)
const lunchboxResult = ref<components['schemas']['LunchboxOpened'] | null>(null)
const {
  run: revealLunchbox,
  isLoading: openingLunchbox,
  error: lunchboxError,
} = useAsyncAction(
  async () => {
    if (!vaultId.value || !selectedLunchboxId.value || lunchboxResult.value) return
    lunchboxResult.value = await storageStore.openLunchbox(vaultId.value, selectedLunchboxId.value)
    void refreshNukaColaCount(vaultId.value)
    playSound('lunchboxOpen', 'ui')
  },
  { context: 'Failed to open lunchbox', showToast: false }
)

const handleOpenLunchbox = (itemId: string) => {
  if (openingLunchbox.value) return
  selectedLunchboxId.value = itemId
  lunchboxResult.value = null
  lunchboxError.value = null
  showLunchboxModal.value = true
}

const closeLunchboxModal = async () => {
  if (openingLunchbox.value) return
  const opened = !!lunchboxResult.value
  showLunchboxModal.value = false
  selectedLunchboxId.value = null
  lunchboxResult.value = null
  if (!opened) return
  await fetchStorageData()
  if (vaultId.value && authStore.token) {
    await vaultStore.refreshVault(vaultId.value)
  }
}

const showPetCarrierModal = ref(false)
const selectedPetCarrierId = ref<string | null>(null)
const petCarrierResult = ref<components['schemas']['PetCarrierOpened'] | null>(null)
const {
  run: revealPetCarrier,
  isLoading: openingPetCarrier,
  error: petCarrierError,
} = useAsyncAction(
  async () => {
    if (!vaultId.value || !selectedPetCarrierId.value || petCarrierResult.value) return
    const opened = await storageStore.openPetCarrier(vaultId.value, selectedPetCarrierId.value)
    petCarrierResult.value = opened
    playSound(petCarrierSound(vaultPet(opened.pet)?.species), 'ui')
  },
  { context: 'Failed to open pet carrier', showToast: false }
)

const handleOpenContainer = (itemId: string, itemType: string) => {
  if (itemType !== 'pet_carrier') {
    handleOpenLunchbox(itemId)
    return
  }
  if (openingPetCarrier.value) return
  selectedPetCarrierId.value = itemId
  petCarrierResult.value = null
  petCarrierError.value = null
  showPetCarrierModal.value = true
}

const closePetCarrierModal = async () => {
  if (openingPetCarrier.value) return
  const opened = !!petCarrierResult.value
  showPetCarrierModal.value = false
  selectedPetCarrierId.value = null
  petCarrierResult.value = null
  if (!opened) return
  await fetchStorageData()
  if (vaultId.value && authStore.token) {
    await vaultStore.refreshVault(vaultId.value)
  }
}
</script>

<template>
  <VaultPageShell rail class="bg-terminal-background font-mono text-theme-primary">
    <PageHeader
      title="Vault Storage"
      icon="mdi:package-variant"
      subtitle="Organize equipment, supplies & recovered wasteland loot."
    >
      <template #help>
        <section>
          <h2 class="mb-1 flex items-center gap-2 font-semibold text-theme-primary">
            <Icon icon="mdi:package-variant" class="size-4 shrink-0" />
            Manage the stockpile
          </h2>
          <p>
            Equipment, supplies and recovered wasteland loot live here. Stimpaks heal dwellers,
            RadAway cures radiation, and the utilization bar tracks used slots against the vault
            total.
          </p>
        </section>
        <section>
          <h2 class="mb-1 flex items-center gap-2 font-semibold text-theme-primary">
            <Icon icon="mdi:tools" class="size-4 shrink-0" :ariaHidden="true" />
            Weapon maintenance
          </h2>
          <p>
            Storage workers pool
            <Icon
              icon="mdi:heart"
              class="inline size-4 align-text-bottom text-special-endurance"
              :ariaHidden="true"
            />
            END across the vault, including equipment bonuses. Below 20 risks degradation; near 20
            keeps weapons stable; above 20 allows upgrades.
          </p>
          <p class="mt-2">
            While online, eligible weapons have up to a 2% hourly chance to move one variant up or
            down, changing damage, value and sometimes rarity.
          </p>
        </section>
      </template>
      <template v-if="storageSpace" #actions>
        <PageHeaderMetric
          icon="mdi:package-variant"
          :value="`${storageSpace.used_space} / ${storageSpace.max_space}`"
          label="Slots used"
          tooltip="Storage slots occupied out of the vault total"
        />
        <PageHeaderMetric
          v-if="maintenance?.enabled"
          icon="mdi:shield-check"
          :value="maintenanceMode"
          :label="`${maintenance.worker_count} workers · ${(maintenance.hourly_chance * 100).toFixed(1)}% per trial`"
          :tooltip="`${maintenance.total_endurance} effective END across all storage rooms`"
        />
        <PageHeaderMetric
          icon="mdi:medical-bag"
          :value="storageSpace.stimpack"
          label="Stimpaks"
          tooltip="Heals dwellers in incidents and the wasteland"
        />
        <PageHeaderMetric
          icon="mdi:pill"
          :value="storageSpace.radaway"
          label="RadAway"
          tooltip="Cures radiation for dwellers and explorers"
        />
      </template>
    </PageHeader>

    <!-- Storage utilization -->
    <div v-if="storageSpace" class="mb-6">
      <div class="rounded-lg border border-theme-primary/30 bg-surface-sunken p-4">
        <div class="flex items-center gap-3 mb-2 font-mono">
          <Icon icon="mdi:package-variant" class="w-5 h-5 text-theme-primary" />
          <span class="text-theme-accent text-xs font-semibold uppercase tracking-wider">
            Storage utilization
          </span>
          <span
            class="ml-auto text-xs"
            :class="
              storageSpace.utilization_pct > 100 ? 'font-semibold text-danger' : 'text-theme-accent'
            "
          >
            {{ storageSpace.utilization_pct.toFixed(0) }}%<template
              v-if="storageSpace.utilization_pct > 100"
            >
              · OVER CAPACITY</template
            >
          </span>
        </div>
        <div class="h-4 bg-black/80 border border-theme-primary/50 rounded-sm overflow-hidden">
          <div
            class="h-full bg-theme-primary transition-[width] duration-300 shadow-[0_0_8px_var(--color-theme-glow)]"
            :style="{
              '--progress': `${Math.min(100, storageSpace.utilization_pct)}%`,
              width: 'var(--progress)',
            }"
          ></div>
        </div>
        <div class="text-theme-accent/60 text-xs text-right font-mono mt-1">
          {{ storageSpace.available_space }} free
        </div>
      </div>
    </div>

    <div class="mb-4 flex flex-wrap items-center gap-3 font-mono">
      <Input
        v-model="searchQuery"
        class="w-full max-w-xs"
        placeholder="Search by name..."
        aria-label="Search storage by name"
        :maxlength="64"
      />
      <Select
        :model-value="rarityFilter"
        @update:model-value="(value) => (rarityFilter = String(value))"
      >
        <SelectTrigger size="sm" class="min-w-[8rem]" aria-label="Filter by rarity">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem v-for="option in rarityOptions" :key="option.value" :value="option.value">
            {{ option.label }}
          </SelectItem>
        </SelectContent>
      </Select>
      <Select
        :model-value="sortBy"
        @update:model-value="(value) => (sortBy = String(value) as StorageSortKey | 'none')"
      >
        <SelectTrigger size="sm" class="min-w-[8rem]" aria-label="Sort storage">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem v-for="option in sortOptions" :key="option.value" :value="option.value">
            {{ option.label }}
          </SelectItem>
        </SelectContent>
      </Select>
    </div>

    <!-- Tabs -->
    <Tabs :model-value="activeTab" @update:model-value="(value) => selectTab(String(value))">
      <TabsList>
        <TabsTrigger v-for="tab in tabs" :key="tab.key" :value="tab.key">
          {{ tab.label }}
        </TabsTrigger>
      </TabsList>

      <TabsContent v-for="tab in tabs" :key="tab.key" :value="tab.key" class="py-2 text-base">
        <!-- Keep loaded cards mounted during background refreshes. -->
        <div
          v-if="isLoading && !storageSpace"
          class="flex flex-col items-center justify-center py-16 text-theme-primary font-mono"
        >
          <Icon icon="mdi:loading" class="w-12 h-12 mb-4 animate-spin" />
          <p>Loading storage...</p>
        </div>

        <!-- Empty State -->
        <TerminalEmptyState
          v-else-if="totalItems === 0"
          icon="mdi:package-variant-closed"
          title="Storage Empty"
          description="Your vault storage is empty. Send dwellers on explorations to find items!"
        />

        <!-- No Items in Category State -->
        <TerminalEmptyState
          v-else-if="activeItems.length === 0"
          icon="mdi:package-variant-closed"
          :title="`No ${activeTab} Found`"
          :description="`You don't have any ${activeTab} in storage.`"
        />

        <!-- Filters hide every row in a non-empty tab -->
        <TerminalEmptyState
          v-else-if="visibleItems.length === 0"
          icon="mdi:filter-remove-outline"
          title="No Matches"
          description="No items in this category match the current search or filter."
        />

        <div v-else class="grid grid-cols-1 gap-3 pb-8 md:grid-cols-2 xl:grid-cols-3">
          <StorageItemCard
            v-for="item in visibleItems"
            :key="item.id"
            :item="item.item"
            :item-type="cardItemType(item)"
            :count="item.count"
            :disabled="isLoading || selling"
            @sell="handleSellItem(item)"
            @sell-quantity="saleId = item.id"
            @scrap="handleScrapItem(item.id, activeTab as 'weapon' | 'outfit')"
            @open="handleOpenContainer(item.ids[0], cardItemType(item))"
          >
            <GearRecommendation
              v-if="recommendations.has(item.id)"
              :rows="recommendations.get(item.id)!"
              :weapon="activeTab === 'weapons'"
              :disabled="isLoading || selling"
              :vault-id="vaultId"
            />
          </StorageItemCard>
        </div>
      </TabsContent>
    </Tabs>
    <SellQuantityDialog
      v-if="sale && sale.count > 1"
      :name="sale.item.name"
      :count="sale.count"
      :price="sale.item.value"
      :disabled="isLoading || selling"
      @cancel="cancelSale()"
      @confirm="handleSellItem(sale, $event)"
    />
    <LunchboxOpenModal
      :show="showLunchboxModal"
      :result="lunchboxResult"
      :opening="openingLunchbox"
      :error="lunchboxError"
      @reveal="!openingLunchbox && revealLunchbox()"
      @close="closeLunchboxModal"
    />
    <PetCarrierOpenModal
      :show="showPetCarrierModal"
      :result="petCarrierResult"
      :opening="openingPetCarrier"
      :error="petCarrierError"
      @reveal="!openingPetCarrier && revealPetCarrier()"
      @close="closePetCarrierModal"
    />
  </VaultPageShell>
</template>
