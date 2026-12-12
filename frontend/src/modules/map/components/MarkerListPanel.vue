<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { Input } from '@/core/components/ui/input'
import { Button } from '@/core/components/ui/button'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/core/components/ui/tabs'
import { Icon } from '@iconify/vue/offline'
import type {
  ExpeditionSiteMarkerRead,
  MarkerClickPayload,
  PlaceGroup,
  PlayerVaultMarkerRead,
  WastelandLocationWithDwellers,
  VaultMarkerRead,
} from '../models/map'
import { MARKER_TYPES } from '../models/markerTypeMeta'
import { riskLabel } from '../utils/dangerStyle'
import { isKnownLocation } from '../utils/visibility'
import { matchesSiteTypeFilter } from '../utils/siteFilter'

interface Props {
  locations: WastelandLocationWithDwellers[]
  vaultMarkers: VaultMarkerRead[]
  playerVaults?: PlayerVaultMarkerRead[]
  expeditionSites?: ExpeditionSiteMarkerRead[]
  placeGroups?: PlaceGroup[]
  siteTypeFilter?: string | null
  selectedMarkerId?: string | null
  activeFilterCount?: number
  docked?: boolean
  /** Whether the parent supplies a sets slot; drives the tab and the fallback below. */
  hasSets?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  expeditionSites: () => [],
  placeGroups: () => [],
  siteTypeFilter: null,
  selectedMarkerId: null,
  activeFilterCount: 0,
  docked: false,
  hasSets: false,
})

const emit = defineEmits<{
  (e: 'vault-select', vault: PlayerVaultMarkerRead): void
  (e: 'marker-select', payload: MarkerClickPayload): void
}>()

// Panel open/close state
const isOpen = defineModel<boolean>('open', { default: false })
const panelId = useId()
const activePanel = ref('places')
const vaultSearch = ref('')
const raidableOnly = ref(false)
const matches = computed(() => {
  const query = vaultSearch.value.trim().toLowerCase()
  return (props.playerVaults ?? [])
    .filter(
      (v) =>
        (!raidableOnly.value || v.raidable) &&
        `vault ${v.number} ${v.owner_username}`.toLowerCase().includes(query)
    )
    .sort((a, b) => Number(b.raidable) - Number(a.raidable) || a.number - b.number)
})
const effectivePanel = computed(() => {
  if (activePanel.value === 'sets' && !props.hasSets) return 'places'
  if (activePanel.value === 'vaults' && !props.playerVaults) return 'places'
  return activePanel.value
})
const panelTitle = computed(() => {
  if (effectivePanel.value === 'vaults') return 'DISCOVERED VAULTS'
  if (effectivePanel.value === 'legend') return 'MAP LEGEND'
  if (effectivePanel.value === 'sets') return 'SETS'
  return 'PLACES AND SITES'
})

interface MarkerGroupItem {
  id: string
  name: string
  kind: 'location' | 'vault' | 'site'
  data: WastelandLocationWithDwellers | VaultMarkerRead | ExpeditionSiteMarkerRead
  group?: { icon: string; label: string; risk: string | null }
}

interface MarkerGroup {
  type: string
  label: string
  icon: string
  items: MarkerGroupItem[]
}

const groupByKey = computed(() => new Map(props.placeGroups.map((group) => [group.key, group])))

// P3 site-type filter: the index lists only locations of the selected archetype
// (plus the home vault, which is not a site type and mirrors the map); groups
// left without items disappear from `groups` below.
const filteredLocations = computed(() =>
  props.locations.filter((loc) => matchesSiteTypeFilter(loc, props.siteTypeFilter))
)

const groups = computed<MarkerGroup[]>(() => {
  const byType = new Map<string, MarkerGroupItem[]>()

  for (const loc of filteredLocations.value) {
    if (!byType.has(loc.type)) byType.set(loc.type, [])
    const meta = loc.group_key ? groupByKey.value.get(loc.group_key) : undefined
    byType.get(loc.type)!.push({
      id: `loc-${loc.id}`,
      name: loc.name,
      kind: 'location',
      data: loc,
      group: meta
        ? {
            icon: meta.icon,
            label: meta.label,
            risk: isKnownLocation(loc) ? riskLabel(meta.risk, meta.base_difficulty) : null,
          }
        : undefined,
    })
  }

  for (let i = 0; i < props.vaultMarkers.length; i++) {
    const vm = props.vaultMarkers[i]
    if (!byType.has(vm.type)) byType.set(vm.type, [])
    byType.get(vm.type)!.push({ id: `vault-${vm.name}`, name: vm.name, kind: 'vault', data: vm })
  }

  for (const site of props.expeditionSites) {
    if (!byType.has('expedition_site')) byType.set('expedition_site', [])
    byType.get('expedition_site')!.push({
      id: `site-${site.id}`,
      name: site.name,
      kind: 'site',
      data: site,
    })
  }

  return MARKER_TYPES.filter((t) => byType.has(t.type) && byType.get(t.type)!.length > 0).map(
    (t) => ({
      type: t.type,
      label: t.label,
      icon: t.icon,
      items: byType.get(t.type)!,
    })
  )
})

const totalCount = computed(
  () => filteredLocations.value.length + props.vaultMarkers.length + props.expeditionSites.length
)

// Per-group collapse state (expanded by default)
const collapsedGroups = ref(new Set<string>())

function toggleGroup(type: string) {
  if (collapsedGroups.value.has(type)) {
    collapsedGroups.value.delete(type)
  } else {
    collapsedGroups.value.add(type)
  }
}

function handleItemClick(item: MarkerGroup['items'][number]) {
  emit('marker-select', { kind: item.kind, data: item.data } as MarkerClickPayload)
}

const rowRefs = ref<Record<string, HTMLButtonElement | null>>({})
function rowRefFn(id: string) {
  return (el: unknown) => {
    rowRefs.value[id] = el as HTMLButtonElement | null
  }
}

function onListKeydown(event: KeyboardEvent) {
  const keyTarget = event.target
  if (
    (event.key === 'Enter' || event.key === ' ') &&
    keyTarget instanceof HTMLButtonElement &&
    keyTarget.classList.contains('marker-row')
  ) {
    event.preventDefault()
    keyTarget.click()
    return
  }
  if (
    event.key !== 'ArrowDown' &&
    event.key !== 'ArrowUp' &&
    event.key !== 'Home' &&
    event.key !== 'End'
  )
    return
  const visibleIds: string[] = []
  for (const group of groups.value) {
    if (collapsedGroups.value.has(group.type)) continue
    for (const item of group.items) visibleIds.push(item.id)
  }
  if (visibleIds.length === 0) return
  event.preventDefault()
  const activeId = visibleIds.find((id) => rowRefs.value[id] === document.activeElement) ?? ''
  const current = visibleIds.indexOf(activeId)
  let next: string
  if (event.key === 'ArrowDown') next = visibleIds[(current + 1) % visibleIds.length] as string
  else if (event.key === 'ArrowUp')
    next = visibleIds[(current - 1 + visibleIds.length) % visibleIds.length] as string
  else if (event.key === 'Home') next = visibleIds[0] as string
  else next = visibleIds[visibleIds.length - 1] as string
  rowRefs.value[next]?.focus()
}
</script>

<template>
  <div class="marker-list-wrapper" :class="{ docked: props.docked }" @touchstart.stop @wheel.stop>
    <!-- Toggle button; Button forwards aria-controls through its native attrs. -->
    <!-- @vue-ignore -->
    <Button
      v-if="!props.docked"
      variant="outline"
      size="sm"
      class="marker-list-toggle"
      :aria-label="isOpen ? 'Close marker list' : 'Open marker list'"
      :aria-expanded="isOpen"
      :aria-controls="panelId"
      :title="isOpen ? 'Close marker list' : 'Open marker list'"
      @click="isOpen = !isOpen"
    >
      <Icon :icon="isOpen ? 'mdi:chevron-down' : 'mdi:format-list-bulleted'" class="toggle-icon" />
      <slot name="toggle-label" :count="totalCount" />
      <span v-if="activeFilterCount" class="text-xs">· {{ activeFilterCount }} filter</span>
    </Button>

    <!-- Panel -->
    <aside
      :id="panelId"
      v-show="props.docked || isOpen"
      class="marker-list-panel"
      role="complementary"
      aria-label="Marker list"
    >
      <div class="panel-header">
        <span class="panel-title">{{ panelTitle }}</span>
        <span v-if="effectivePanel === 'places'" class="panel-count">{{ totalCount }}</span>
      </div>

      <Tabs
        :model-value="effectivePanel"
        @update:model-value="activePanel = String($event)"
        class="flex min-h-0 flex-1 flex-col gap-0 overflow-hidden"
      >
        <TabsList
          v-if="$slots.legend || hasSets || playerVaults"
          class="mx-1 mt-1 w-auto [&_button]:px-1 [&_button]:text-xs"
        >
          <TabsTrigger value="places">Places</TabsTrigger>
          <TabsTrigger v-if="playerVaults" value="vaults">Vaults</TabsTrigger>
          <TabsTrigger v-if="$slots.legend" value="legend">Legend</TabsTrigger>
          <TabsTrigger v-if="hasSets" value="sets">Sets</TabsTrigger>
        </TabsList>
        <TabsContent v-if="playerVaults" value="vaults" class="min-h-0 flex-1 overflow-y-auto p-2">
          <p v-if="!playerVaults.length" class="p-2 text-xs leading-5">
            Explore the wasteland to find other overseers.
          </p>
          <template v-else>
            <label
              ><span class="sr-only">Search discovered vaults</span
              ><Input v-model="vaultSearch" type="search" placeholder="Number or overseer"
            /></label>
            <div class="flex items-center gap-2 py-2 text-xs">
              <Button
                size="xs"
                :variant="raidableOnly ? 'default' : 'outline'"
                :aria-pressed="raidableOnly"
                @click="raidableOnly = !raidableOnly"
                >Raidable only</Button
              >
              <span class="ml-auto tabular-nums"
                >{{ matches.length }} / {{ playerVaults.length }}</span
              >
            </div>
            <p v-if="!matches.length" class="py-2 text-xs">No matching vaults.</p>
            <Button
              variant="ghost"
              v-for="vault in matches"
              :key="vault.vault_id"
              type="button"
              class="grid h-auto w-full justify-stretch gap-1 whitespace-normal border-0 border-t border-theme-primary/20 p-2 text-left text-xs hover:bg-theme-primary/10 focus-visible:outline"
              :class="{ 'bg-theme-primary/10': selectedMarkerId === `pv-${vault.vault_id}` }"
              @click="emit('vault-select', vault)"
            >
              <span class="flex items-center justify-between gap-2">
                <strong class="text-sm">Vault {{ vault.number }}</strong>
                <span class="uppercase tracking-wider">{{ vault.vault_mode }}</span>
              </span>
              <span class="truncate">{{ vault.owner_username }}</span>
              <span
                class="flex items-center gap-1"
                :class="{ 'text-theme-primary/75': !vault.raidable }"
              >
                <Icon
                  :icon="vault.raidable ? 'mdi:sword-cross' : 'mdi:shield-check'"
                  class="size-4 shrink-0"
                />
                {{ vault.raidable ? 'Raid available' : vault.raid_blocked_reason }}
              </span>
            </Button>
          </template>
        </TabsContent>
        <div
          v-show="effectivePanel === 'places'"
          class="flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <TabsContent
            value="places"
            force-mount
            class="flex min-h-0 flex-1 flex-col overflow-hidden"
          >
            <slot name="filters" />
            <div class="panel-body" @keydown="onListKeydown">
              <div
                v-for="group in groups"
                :key="group.type"
                class="marker-group"
                :class="{ 'marker-group-vault': group.type === 'vault' }"
              >
                <button
                  type="button"
                  class="group-header"
                  :aria-expanded="!collapsedGroups.has(group.type)"
                  :aria-label="`${group.label}, ${group.items.length} markers`"
                  @click="toggleGroup(group.type)"
                >
                  <Icon
                    :icon="
                      collapsedGroups.has(group.type) ? 'mdi:chevron-right' : 'mdi:chevron-down'
                    "
                    class="group-chevron"
                  />
                  <Icon :icon="group.icon" class="group-icon" />
                  <span class="group-label">{{ group.label }}</span>
                  <span class="group-count">{{ group.items.length }}</span>
                </button>

                <div v-show="!collapsedGroups.has(group.type)">
                  <button
                    v-for="item in group.items"
                    :key="item.id"
                    :ref="rowRefFn(item.id)"
                    class="marker-row"
                    :class="{ selected: selectedMarkerId === item.id }"
                    @click="handleItemClick(item)"
                  >
                    <span class="marker-name">{{ item.name }}</span>
                    <span v-if="item.group" class="marker-group-chip">
                      <Icon :icon="item.group.icon" class="marker-group-icon" />
                      {{ item.group.label
                      }}<span v-if="item.group.risk"> · {{ item.group.risk }}</span>
                    </span>
                  </button>
                </div>
              </div>

              <div v-if="groups.length === 0" class="empty-state">
                {{ activeFilterCount ? 'No markers match these filters' : 'No markers yet' }}
              </div>
            </div>
          </TabsContent>
        </div>
        <TabsContent v-if="$slots.legend" value="legend" class="min-h-0 flex-1 overflow-y-auto">
          <slot name="legend" />
        </TabsContent>
        <TabsContent v-if="hasSets" value="sets" class="min-h-0 flex-1 overflow-y-auto">
          <slot name="sets" />
        </TabsContent>
      </Tabs>
    </aside>
  </div>
</template>

<style scoped>
.marker-list-wrapper {
  position: absolute;
  top: 8px;
  right: 8px;
  bottom: 8px;
  z-index: 10;
  display: flex;
  flex-direction: row-reverse;
  align-items: flex-start;
  gap: 4px;
}

.marker-list-wrapper.docked {
  position: sticky;
  top: 1rem;
  display: block;
  min-width: 0;
}

.marker-list-wrapper.docked .marker-list-panel {
  width: 100%;
  max-height: var(--map-pane-size);
  background: var(--color-surface);
}

.marker-list-toggle {
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: color-mix(in srgb, var(--color-surface) 90%, transparent);
  border: 1px solid var(--color-theme-primary);
  border-radius: 2px;
  color: var(--color-theme-primary);
  cursor: pointer;
  transition: all var(--transition-fast);
  flex-shrink: 0;
}

.marker-list-toggle:hover {
  background: var(--color-theme-glow);
  box-shadow: 0 0 8px var(--color-theme-glow);
}

.toggle-icon {
  width: 16px;
  height: 16px;
}

.marker-list-panel {
  width: 220px;
  max-height: calc(100% - 16px);
  background: color-mix(in srgb, var(--color-surface) 92%, transparent);
  border: 1px solid var(--color-theme-primary);
  border-radius: 2px;
  box-shadow: 0 0 10px var(--color-theme-glow);
  font-family: var(--font-family-mono);
  font-size: 14px;
  color: var(--color-theme-primary);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  /* Overlaid on the touch-action:none map pane; keep the list scrollable by touch. */
  touch-action: pan-y;
}

.panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 8px;
  border-bottom: 1px solid var(--color-theme-primary);
  opacity: 0.7;
  flex-shrink: 0;
}

.panel-title {
  font-size: 12px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
}

.panel-count {
  font-size: 12px;
  opacity: 0.6;
}

.panel-body {
  overflow-y: auto;
  flex: 1;
  padding: 4px 0;
}

.marker-group {
  margin-bottom: 2px;
}

.group-header {
  display: flex;
  align-items: center;
  gap: 4px;
  width: 100%;
  padding: 4px 8px;
  opacity: 0.75;
  font-size: 12px;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  background: transparent;
  border: none;
  color: inherit;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
}

.group-header:hover {
  opacity: 1;
}

.group-chevron {
  width: 12px;
  height: 12px;
  flex-shrink: 0;
}

.group-icon {
  width: 10px;
  height: 10px;
  flex-shrink: 0;
}

.group-label {
  flex: 1;
}

.group-count {
  opacity: 0.5;
}

.marker-row {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  width: 100%;
  padding: 3px 8px 3px 22px;
  text-align: left;
  background: transparent;
  border: none;
  color: var(--color-theme-primary);
  cursor: pointer;
  font-family: var(--font-family-mono);
  font-size: 12px;
  transition: background var(--transition-fast);
  white-space: nowrap;
}

.marker-group-chip {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  margin-top: 1px;
  font-size: 10px;
  opacity: 0.55;
  pointer-events: none;
}

.marker-group-icon {
  width: 11px;
  height: 11px;
  flex-shrink: 0;
}

.marker-row:hover {
  background: var(--color-theme-glow);
}

.marker-row.selected {
  background: var(--color-theme-glow);
  box-shadow: inset 2px 0 0 var(--color-theme-primary);
}

.marker-name {
  pointer-events: none;
}

.empty-state {
  padding: 12px 8px;
  text-align: center;
  opacity: 0.4;
  font-size: 10px;
}

/* Vault type styling */
.marker-group-vault .group-icon {
  color: var(--color-theme-primary);
}

/* Scrollbar styling */
.panel-body::-webkit-scrollbar {
  width: 4px;
}

.panel-body::-webkit-scrollbar-track {
  background: transparent;
}

.panel-body::-webkit-scrollbar-thumb {
  background: var(--color-theme-primary);
  opacity: 0.3;
  border-radius: 2px;
}
</style>
