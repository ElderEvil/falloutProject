<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref, watch } from 'vue'
import { useConfirmDialog } from '@vueuse/core'
import TerminalConfirmation from '@/core/components/common/TerminalConfirmation.vue'
import { Icon } from '@iconify/vue/offline'
import type { AcceptableValue } from 'reka-ui'
import { Button } from '@/core/components/ui/button'
import { Card } from '@/core/components/ui/card'
import { Input } from '@/core/components/ui/input'
import { Label } from '@/core/components/ui/label'
import { Progress } from '@/core/components/ui/progress'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/core/components/ui/select'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/core/components/ui/tooltip'
import { getItemIcon, getRarityTextClass } from '@/core/models/items'
import { useToast } from '@/core/composables/useToast'
import { useSound } from '@/core/composables/useSound'
import { craftStartSound } from '@/core/audio/soundManifest'
import { usePolling } from '@/core/composables/usePolling'
import { useNow } from '@/core/composables/useNow'
import { computeRemainingSeconds, formatDuration, parseUtcMs } from '@/core/utils/time'
import { notifyErrorOnce, getErrorMessage } from '@/core/utils/errorHandler'
import { craftingService } from '../services/craftingService'
import { invalidateVaultProjections } from '@/modules/vault/stores/vault'
import type { CraftableItemType, CraftingOrder, CraftingRecipe } from '../models/crafting'

interface Props {
  vaultId: string
  itemType: CraftableItemType
  crewKey?: string
}

const props = defineProps<Props>()

const emit = defineEmits<{
  crafted: []
}>()

const toast = useToast()
const { playSound } = useSound()

const recipes = ref<CraftingRecipe[]>([])
const orders = ref<CraftingOrder[]>([])
const isLoading = ref(false)
// A silent refresh re-reads the panel without hiding it: the schematics stay on screen while the
// fresh numbers arrive, so queueing an order no longer blanks the workshop for a round trip.
const isRefreshing = ref(false)
const busyKey = ref<string | null>(null)
const now = useNow(1000)
let loadSequence = 0
let lastRecheck = 0
const RECHECK_MS = 5000

const itemIcon = computed(() =>
  props.itemType === 'theme' ? 'mdi:palette-outline' : getItemIcon(props.itemType, {})
)
const startLabel = computed(() => (props.itemType === 'theme' ? 'Craft' : 'Start'))

const STAT_META: Record<string, { icon: string; label: string }> = {
  strength: { icon: 'mdi:arm-flex', label: 'STR' },
  perception: { icon: 'mdi:eye', label: 'PER' },
  endurance: { icon: 'mdi:heart', label: 'END' },
  charisma: { icon: 'mdi:account-voice', label: 'CHA' },
  intelligence: { icon: 'mdi:brain', label: 'INT' },
  agility: { icon: 'mdi:run-fast', label: 'AGI' },
  luck: { icon: 'mdi:clover', label: 'LUK' },
}

const statMeta = (stat: string) =>
  STAT_META[stat.toLowerCase()] ?? { icon: 'mdi:star', label: stat.toUpperCase() }

const JUNK_TYPE_META: Record<string, { icon: string; label: string }> = {
  circuitry: { icon: 'mdi:chip', label: 'Circuitry' },
  leather: { icon: 'mdi:bag-personal', label: 'Leather' },
  adhesive: { icon: 'mdi:tape', label: 'Adhesive' },
  cloth: { icon: 'mdi:tshirt-crew-outline', label: 'Cloth' },
  science: { icon: 'mdi:flask', label: 'Science' },
  steel: { icon: 'mdi:anvil', label: 'Steel' },
  valuables: { icon: 'mdi:diamond-stone', label: 'Valuables' },
}

const junkTypeMeta = (junkType: string) =>
  JUNK_TYPE_META[junkType.toLowerCase()] ?? { icon: 'mdi:wrench', label: junkType }

const RARITY_FILTERS = ['all', 'common', 'rare', 'legendary'] as const
const rarityFilter = ref<(typeof RARITY_FILTERS)[number]>('all')
// reka-ui's Select modelValue is AcceptableValue (nullable); the filter is a
// strict string-literal union, so bridge at the Select boundary.
const rarityFilterSelect = computed<AcceptableValue>({
  get: () => rarityFilter.value,
  set: (value: AcceptableValue) => {
    if (value !== null) rarityFilter.value = value as (typeof RARITY_FILTERS)[number]
  },
})
const onlyCraftable = ref(false)
const search = ref('')

const filteredRecipes = computed(() =>
  recipes.value.filter((recipe) => {
    if (rarityFilter.value !== 'all' && recipe.rarity !== rarityFilter.value) return false
    if (onlyCraftable.value && !recipe.has_junk) return false
    const term = search.value.trim().toLowerCase()
    return term === '' || recipe.name.toLowerCase().includes(term)
  })
)

// A learned recipe can still require a workshop.
const isLocked = (recipe: CraftingRecipe) => recipe.unlocked === false || !!recipe.unlock_hint
const isOwned = (recipe: CraftingRecipe) => recipe.owned === true

/** "3 common · 3 rare" — what the recipe consumes, by material rarity. */
function materialsLabel(recipe: CraftingRecipe): string {
  return Object.entries(recipe.junk_materials)
    .map(([material, needed]) => `${needed} ${material}`)
    .join(' · ')
}

/** "DMG 8–18" for weapons, "+4 PER · +2 CHA" for outfits; null when the item grants nothing. */
function itemStatsLabel(recipe: CraftingRecipe): string | null {
  if (recipe.damage_min != null && recipe.damage_max != null) {
    return recipe.damage_min === recipe.damage_max
      ? `DMG ${recipe.damage_min}`
      : `DMG ${recipe.damage_min}–${recipe.damage_max}`
  }
  const bonuses = Object.entries(recipe.special ?? {})
  if (bonuses.length === 0) return null
  return bonuses.map(([stat, amount]) => `+${amount} ${statMeta(stat).label}`).join(' · ')
}
const craftableCount = computed(() => recipes.value.filter((recipe) => recipe.can_craft).length)
const queue = computed(() =>
  orders.value
    .filter(
      (order) =>
        order.status !== 'collected' &&
        order.status !== 'cancelled' &&
        order.item_type === props.itemType
    )
    // The bench works the queue in order, so the list reads oldest-first.
    .sort((left, right) => parseUtcMs(left.started_at) - parseUtcMs(right.started_at))
)

function remainingSeconds(order: CraftingOrder): number {
  if (order.status !== 'active') return 0
  return computeRemainingSeconds(order.estimated_completion_at, now.value)
}

function remainingLabel(order: CraftingOrder): string {
  if (order.status === 'completed') return 'Ready to collect'
  const wait = benchWaitSeconds(order)
  if (wait > 0) return `Queued · starts in ${wait >= 60 ? `${Math.round(wait / 60)}m` : `${wait}s`}`
  const seconds = remainingSeconds(order)
  if (seconds <= 0) return 'Waiting for the vault clock…'
  if (seconds >= 60) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`
  return `${seconds}s`
}

/** Seconds until this order's turn on the bench; zero once it is the one being worked on. */
function benchWaitSeconds(order: CraftingOrder): number {
  if (order.status !== 'active') return 0
  return Math.max(0, Math.ceil((parseUtcMs(order.started_at) - now.value) / 1000))
}

// Live bar so the queue visibly fills between ticks, matching the training cards.
function progressPercent(order: CraftingOrder): number {
  const started = parseUtcMs(order.started_at)
  const endsAt = parseUtcMs(order.estimated_completion_at)
  const total = endsAt - started
  const live = total > 0 ? ((now.value - started) / total) * 100 : 0
  return Math.min(100, Math.max(order.progress * 100, live))
}

async function loadAll({ silent = false }: { silent?: boolean } = {}) {
  if (!props.vaultId) return
  const sequence = ++loadSequence
  if (silent) isRefreshing.value = true
  else isLoading.value = true
  try {
    const [loadedRecipes, loadedOrders] = await Promise.all([
      craftingService.listRecipes(props.vaultId, props.itemType),
      craftingService.listOrders(props.vaultId),
    ])
    if (sequence !== loadSequence) return
    recipes.value = loadedRecipes
    orders.value = loadedOrders
  } catch (error) {
    if (sequence !== loadSequence) return
    notifyErrorOnce(error, getErrorMessage(error) || 'Failed to load the workshop')
    recipes.value = []
    orders.value = []
  } finally {
    if (sequence === loadSequence) {
      isLoading.value = false
      isRefreshing.value = false
    }
  }
}

async function handleStart(recipe: CraftingRecipe) {
  if (!props.vaultId || busyKey.value) return
  const vaultId = props.vaultId
  busyKey.value = recipe.name
  try {
    const order = await craftingService.startOrder(vaultId, recipe.name, props.itemType)
    playSound(craftStartSound(props.itemType), 'sfx')
    toast.success(
      `Queued ${order.item_name} (${order.junk_spent} materials, ${order.caps_spent} caps)`
    )
    // Show the order at once; the refresh only reconciles materials and the queue behind it.
    orders.value = [...orders.value, order]
    void loadAll({ silent: true })
    // Junk, caps and the materials summary moved; the panel may have no listener.
    void invalidateVaultProjections(vaultId)
    emit('crafted')
  } catch (error) {
    notifyErrorOnce(error, getErrorMessage(error) || `Failed to queue ${recipe.name}`)
  } finally {
    busyKey.value = null
  }
}

const cancelTitle = ref('')
const {
  isRevealed: showCancelConfirmation,
  reveal: revealCancel,
  confirm: confirmCancel,
  cancel: cancelCancellation,
} = useConfirmDialog()
onScopeDispose(cancelCancellation)
watch(
  () => [props.vaultId, props.itemType],
  () => cancelCancellation()
)

async function handleCancel(order: CraftingOrder) {
  if (!props.vaultId || busyKey.value || showCancelConfirmation.value) return
  const vaultId = props.vaultId
  cancelTitle.value = `Cancel ${order.item_name}?`
  const { isCanceled } = await revealCancel()
  if (isCanceled || props.vaultId !== vaultId || busyKey.value) return
  busyKey.value = order.id
  try {
    await craftingService.cancelOrder(vaultId, order.id)
    playSound('craftCancel', 'ui')
    toast.success(`Cancelled ${order.item_name}; materials refunded.`)
    orders.value = orders.value.filter((entry) => entry.id !== order.id)
    void loadAll({ silent: true })
    // Cancelling emits nothing to a parent, so the refund is re-read here.
    void invalidateVaultProjections(vaultId)
  } catch (error) {
    notifyErrorOnce(error, getErrorMessage(error) || `Failed to cancel ${order.item_name}`)
  } finally {
    busyKey.value = null
  }
}

async function handleCollect(order: CraftingOrder) {
  if (!props.vaultId || busyKey.value) return
  const vaultId = props.vaultId
  busyKey.value = order.id
  try {
    const result = await craftingService.collectOrder(vaultId, order.id)
    playSound('success', 'ui')
    toast.success(`Crafted ${result.name}`)
    orders.value = orders.value.filter((entry) => entry.id !== order.id)
    void loadAll({ silent: true })
    // The finished item landed in storage; used space and the item list changed.
    void invalidateVaultProjections(vaultId)
    emit('crafted')
  } catch (error) {
    notifyErrorOnce(error, getErrorMessage(error) || `Failed to collect ${order.item_name}`)
  } finally {
    busyKey.value = null
  }
}

onMounted(loadAll)
// The server tick completes orders; refresh due orders without polling hidden tabs.
usePolling(
  () => {
    if (
      Date.now() - lastRecheck > RECHECK_MS &&
      queue.value.some((order) => remainingSeconds(order) === 0 && order.status === 'active')
    ) {
      lastRecheck = Date.now()
      return loadAll({ silent: true })
    }
  },
  { interval: 1000, immediate: false }
)

watch(
  () => [props.vaultId, props.itemType, props.crewKey],
  () => {
    // A different workshop must not keep the previous type's schematics on screen while it loads.
    recipes.value = []
    void loadAll()
  }
)
</script>

<template>
  <Card class="crafting-panel font-mono gap-0 overflow-visible p-3 rounded-lg ring-0 shadow-none">
    <div class="mb-2 flex items-start gap-3 border-b border-theme-primary/30 pb-2">
      <Icon :icon="itemIcon" class="h-5 w-5 shrink-0 text-theme-primary" />
      <details class="text-xs text-theme-primary">
        <summary class="cursor-pointer">How crafting works</summary>
        <p class="mt-1 text-muted-foreground">
          Materials come from scrapping gear and wasteland salvage; higher-rarity junk also fills a
          cheaper slot. Dwellers working the workshop finish orders faster. Legendary schematics are
          learned by scrapping the matching item.
        </p>
      </details>
      <span class="ml-auto flex shrink-0 items-center gap-1.5 text-xs text-theme-accent/80">
        <span v-if="isRefreshing" role="status" class="flex items-center">
          <Icon icon="mdi:loading" class="h-3.5 w-3.5 animate-spin" />
          <span class="sr-only">Refreshing schematics</span>
        </span>
        {{ craftableCount }}/{{ recipes.length }} craftable
      </span>
    </div>

    <p v-if="isLoading" class="py-6 text-center text-sm text-theme-primary/70">
      Loading schematics…
    </p>

    <template v-else>
      <section v-if="queue.length > 0" class="mb-3">
        <h4 class="mb-2 text-[0.7rem] font-bold uppercase tracking-widest text-theme-primary/70">
          Queue
        </h4>
        <ul class="space-y-2">
          <li
            v-for="order in queue"
            :key="order.id"
            class="rounded-sm border border-theme-primary/20 bg-surface-sunken/60 px-3 py-2"
            :class="{ 'queue-ready': order.status === 'completed' }"
          >
            <div class="flex items-center gap-2">
              <span class="truncate text-sm font-bold" :class="getRarityTextClass(order.rarity)">
                {{ order.item_name }}
              </span>
              <span class="flex shrink-0 items-center gap-1 text-xs text-theme-accent/80">
                <Icon :icon="statMeta(order.required_stat).icon" class="h-3.5 w-3.5" />
                {{ statMeta(order.required_stat).label }} {{ order.ability_sum_at_start }}
              </span>
              <span class="ml-auto shrink-0 text-xs text-theme-primary/70">{{
                remainingLabel(order)
              }}</span>
            </div>
            <div class="mt-1.5 flex items-center gap-2">
              <!--
                No radiation segment here (the bar carries no `radiation` value);
                shadcn Progress's h-1.5 base matches the previous height=6 and it
                has no glow by default, so the old glow=false is kept implicitly.
              -->
              <Progress :model-value="progressPercent(order)" />
              <span class="w-9 shrink-0 text-right text-xs text-theme-primary">
                {{ progressPercent(order).toFixed(0) }}%
              </span>
              <Button
                v-if="order.status === 'active'"
                variant="destructive"
                size="sm"
                class="shrink-0 border-2 font-mono"
                :disabled="busyKey !== null"
                @click="handleCancel(order)"
              >
                <Icon
                  :icon="busyKey === order.id ? 'mdi:loading' : 'mdi:close'"
                  class="h-4 w-4"
                  :class="{ 'animate-spin': busyKey === order.id }"
                />
                Cancel
              </Button>
              <Button
                v-if="order.status === 'completed'"
                variant="default"
                size="sm"
                class="shrink-0 border-2 border-theme-primary font-mono"
                :disabled="busyKey !== null"
                @click="handleCollect(order)"
              >
                <Icon
                  :icon="busyKey === order.id ? 'mdi:loading' : 'mdi:package-down'"
                  class="h-4 w-4"
                  :class="{ 'animate-spin': busyKey === order.id }"
                />
                Collect
              </Button>
            </div>
          </li>
        </ul>
      </section>

      <p v-if="recipes.length === 0" class="py-6 text-center text-sm text-theme-primary/70">
        No craftable {{ itemType }}s are catalogued.
      </p>

      <div
        v-else
        class="sticky top-0 z-10 mb-2 flex flex-wrap items-center gap-2 bg-card py-1 text-xs"
      >
        <Input
          v-model="search"
          type="search"
          placeholder="Search schematics…"
          class="min-w-32 h-auto flex-1 rounded-sm border-theme-primary/30 bg-surface-sunken/60 px-2 py-1 text-xs text-theme-primary placeholder:text-theme-primary/40"
        />
        <Select v-model="rarityFilterSelect">
          <SelectTrigger size="sm" class="text-xs">
            <SelectValue placeholder="All rarities" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem v-for="rarity in RARITY_FILTERS" :key="rarity" :value="rarity">
              {{ rarity === 'all' ? 'All rarities' : rarity }}
            </SelectItem>
          </SelectContent>
        </Select>
        <!--
          The checkbox stays a raw input: shadcn's Input is a text-field primitive
          (string modelValue) and the kit has no checkbox primitive, so a boolean
          toggle would type-error and mis-style. The Label wraps it, which is the
          a11y-correct association.
        -->
        <Label class="gap-1.5 text-xs text-theme-primary/80">
          <input v-model="onlyCraftable" type="checkbox" class="craftable-checkbox" />
          Have materials
        </Label>
      </div>

      <ul v-if="filteredRecipes.length > 0" class="space-y-2">
        <li
          v-for="recipe in filteredRecipes"
          :key="recipe.name"
          class="recipe-row rounded-sm border border-theme-primary/20 bg-surface-sunken/60 px-3 py-2"
          :class="{ 'locked-recipe': isLocked(recipe) }"
        >
          <!--
            TooltipProvider delayDuration (200ms) preserves the previous tooltip
            hover delay; reka-ui opens instantly on keyboard focus, which is the
            stronger a11y contract (same pattern as StorageItemCard.vue).
          -->
          <TooltipProvider :delay-duration="200">
            <span :class="['recipe-icon', `recipe-icon-${recipe.item_type}`]">
              <Icon :icon="itemIcon" class="h-6 w-6" :class="getRarityTextClass(recipe.rarity)" />
            </span>
            <div class="flex min-w-0 flex-1 items-center gap-2">
              <span
                v-if="isLocked(recipe)"
                class="flex shrink-0 items-center text-warning"
                :title="recipe.unlock_hint ?? 'Recipe locked'"
              >
                <Icon icon="mdi:lock" class="h-3.5 w-3.5" />
              </span>
              <span class="truncate text-sm font-bold" :class="getRarityTextClass(recipe.rarity)">
                {{ recipe.name }}
              </span>
              <span class="recipe-meta">{{ recipe.rarity }}</span>
              <!-- The crafted stats, not just the recipe price: damage for gear, SPECIAL bonuses for outfits. -->
              <span
                v-if="itemStatsLabel(recipe)"
                class="recipe-meta text-theme-accent/90"
                :title="recipe.value != null ? `Value ${recipe.value} caps` : undefined"
              >
                {{ itemStatsLabel(recipe) }}
              </span>
              <span v-if="isOwned(recipe)" class="recipe-meta text-theme-accent">Crafted</span>
            </div>
            <div class="recipe-details">
              <span class="recipe-materials">
                <span class="flex shrink-0 items-center gap-1 opacity-80">
                  <Tooltip v-for="junkType in recipe.junk_types" :key="junkType">
                    <TooltipTrigger as-child>
                      <Icon :icon="junkTypeMeta(junkType).icon" class="h-4 w-4" />
                    </TooltipTrigger>
                    <TooltipContent>{{ junkTypeMeta(junkType).label }}</TooltipContent>
                  </Tooltip>
                </span>
                <Tooltip v-for="(needed, material) in recipe.junk_materials" :key="material">
                  <TooltipTrigger as-child>
                    <span
                      class="flex shrink-0 items-center gap-1"
                      :class="{
                        'text-danger/80': (recipe.available_junk[material] ?? 0) < needed,
                      }"
                    >
                      <Icon icon="mdi:wrench" class="h-4 w-4" />
                      {{ recipe.available_junk[material] ?? 0 }}/{{ needed }} {{ material }}
                    </span>
                  </TooltipTrigger>
                  <TooltipContent>
                    {{ needed }} {{ material }} needed — higher-rarity junk counts too
                  </TooltipContent>
                </Tooltip>
              </span>
              <span class="recipe-speed">
                <span class="flex shrink-0 items-center gap-1 text-theme-accent/80">
                  <Icon :icon="statMeta(recipe.stat).icon" class="h-4 w-4" />
                  {{ statMeta(recipe.stat).label }} {{ recipe.ability_sum }}
                </span>
                <span class="flex shrink-0 items-center gap-1">
                  <Icon icon="mdi:clock-outline" class="h-4 w-4" />
                  {{ formatDuration(recipe.duration_seconds, { rounding: 'round' }) }}
                </span>
              </span>
            </div>
            <Tooltip>
              <TooltipTrigger as-child>
                <Button
                  variant="default"
                  size="sm"
                  class="shrink-0 border-2 border-theme-primary font-mono"
                  :disabled="
                    isLocked(recipe) || isOwned(recipe) || !recipe.can_craft || busyKey !== null
                  "
                  @click="handleStart(recipe)"
                >
                  <Icon
                    :icon="
                      busyKey === recipe.name
                        ? 'mdi:loading'
                        : isOwned(recipe)
                          ? 'mdi:check'
                          : 'mdi:hammer'
                    "
                    class="h-4 w-4"
                    :class="{ 'animate-spin': busyKey === recipe.name }"
                  />
                  {{ isOwned(recipe) ? 'Crafted' : startLabel }}
                </Button>
              </TooltipTrigger>
              <TooltipContent>{{
                isOwned(recipe)
                  ? 'Already crafted'
                  : isLocked(recipe)
                    ? (recipe.unlock_hint ?? 'Recipe locked')
                    : recipe.can_craft
                      ? `Queue ${recipe.name}`
                      : materialsLabel(recipe)
              }}</TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </li>
      </ul>

      <p v-else class="py-4 text-center text-sm text-theme-primary/70">
        No schematics match those filters.
      </p>
    </template>
  </Card>
  <TerminalConfirmation
    :open="showCancelConfirmation"
    :title="cancelTitle"
    message="Spent materials will be refunded."
    confirm-label="Cancel crafting"
    @confirm="confirmCancel()"
    @cancel="cancelCancellation()"
  />
</template>

<style scoped>
.crafting-panel {
  border: 1px solid color-mix(in srgb, var(--color-theme-primary) 30%, transparent);
}

.recipe-row {
  display: flex;
  align-items: center;
  gap: 0.75rem;
}

.recipe-icon {
  display: inline-flex;
  flex-shrink: 0;
}

.recipe-details {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 0.75rem;
  color: color-mix(in srgb, var(--color-theme-primary) 70%, transparent);
  font-size: 0.75rem;
}

.recipe-materials,
.recipe-speed {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.recipe-speed {
  padding-left: 0.75rem;
  border-left: 1px solid color-mix(in srgb, var(--color-theme-primary) 25%, transparent);
}

.recipe-meta {
  flex-shrink: 0;
  color: color-mix(in srgb, var(--color-theme-primary) 50%, transparent);
  font-size: 0.65rem;
  letter-spacing: 0.05em;
  text-transform: uppercase;
}

.queue-ready {
  border-color: color-mix(in srgb, var(--color-theme-accent) 60%, transparent);
}

@media (max-width: 720px) {
  .recipe-row {
    flex-wrap: wrap;
  }

  .recipe-details {
    order: 3;
    width: 100%;
    flex-wrap: wrap;
  }
}

.locked-recipe {
  opacity: 0.65;
  border-style: dashed;
}

.craftable-checkbox {
  appearance: none;
  width: 0.875rem;
  height: 0.875rem;
  flex-shrink: 0;
  border: 1px solid color-mix(in srgb, var(--color-theme-primary) 60%, transparent);
  border-radius: 2px;
  background: var(--color-surface-sunken);
  cursor: pointer;
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease,
    box-shadow 0.15s ease;
}

.craftable-checkbox:hover {
  border-color: var(--color-theme-primary);
}

.craftable-checkbox:checked {
  background-color: var(--color-theme-primary);
  border-color: var(--color-theme-primary);
  box-shadow: 0 0 8px var(--color-theme-glow);
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' fill='none' stroke='%23000' stroke-width='3' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='M3.5 8.5l3 3 6-7'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: center;
  background-size: 0.7rem;
}

.craftable-checkbox:focus-visible {
  outline: 2px solid var(--color-theme-primary);
  outline-offset: 2px;
}
</style>
