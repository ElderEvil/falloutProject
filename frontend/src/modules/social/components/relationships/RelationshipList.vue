<template>
  <div class="relationship-list">
    <h2 v-if="!stageFilter" class="mb-4 text-xl font-mono text-theme-primary">Relationships</h2>

    <div v-if="isLoading" class="text-center py-8">
      <div class="text-4xl animate-pulse">💕</div>
      <p class="mt-2 text-theme-primary">Loading relationships...</p>
    </div>

    <div v-else-if="error" class="error-state text-center py-8">
      <Card
        class="gap-0 rounded-lg border-2 border-theme-primary/20 p-6 shadow-glow-md ring-0 crt-screen"
      >
        <p class="text-danger mb-4">{{ error }}</p>
        <Button
          variant="outline"
          class="border-2 border-theme-primary bg-transparent"
          @click="emit('retry')"
          >Retry</Button
        >
      </Card>
    </div>

    <TerminalEmptyState
      v-else-if="filteredRelationships.length === 0"
      icon="mdi:heart-outline"
      :title="emptyMessage"
      :description="emptyHint"
    />

    <template v-else>
      <div class="mb-3 flex items-center gap-2">
        <Input
          v-model="search"
          class="h-8 max-w-sm border-theme-primary/40 placeholder:text-theme-primary/60"
          type="search"
          aria-label="Search dwellers"
          placeholder="Find a dweller…"
        />
        <Button
          v-if="stageFilter !== 'tensions'"
          :variant="readyOnly ? 'default' : 'outline'"
          size="sm"
          :aria-pressed="readyOnly"
          @click="readyOnly = !readyOnly"
        >
          Ready now ({{ readyPairs.length }})
        </Button>
      </div>
      <div
        v-if="!visiblePairs.length && (search || readyOnly)"
        class="flex flex-wrap items-center gap-3 py-4 text-sm"
        role="status"
      >
        No matching pairs
        <Button
          variant="outline"
          size="sm"
          aria-label="Clear filters"
          @click="
            search = '';
            readyOnly = false
          "
          >Clear filters</Button
        >
      </div>
      <div v-else class="grid grid-cols-1 gap-3 md:grid-cols-2 2xl:grid-cols-3">
        <RelationshipCard
          v-for="entry in visiblePairs"
          :key="entry.relationship.id"
          :relationship="entry.relationship"
          :dweller1="entry.dweller1"
          :dweller2="entry.dweller2"
          :room-names="[location(entry.dweller1), location(entry.dweller2)]"
          :children="getChildren(entry.relationship)"
          :pregnancy="getPregnancy(entry.relationship)"
          :generation="getGeneration(entry.relationship)"
          @select-dweller="emit('select-dweller', $event)"
          @separate="emit('separate', $event)"
          @initiate-romance="advance('initiateRomance', entry.relationship.id)"
          @make-partners="advance('makePartners', entry.relationship.id)"
          @marry="advance('marry', entry.relationship.id)"
          @break-up="breakUp(entry)"
          @move-together="movingId = entry.relationship.id"
        >
          <span
            v-if="entry.ambient"
            class="ambient-line font-mono text-xs italic"
            :class="toneClass(entry.ambient.tone)"
            v-bind="{ 'data-tone': entry.ambient.tone }"
          >
            {{ entry.ambient.text }}
          </span>
          <span
            v-else-if="entry.lastSeen"
            class="ambient-last-seen font-mono text-xs italic text-theme-primary/50"
          >
            {{ entry.lastSeen }}
          </span>
        </RelationshipCard>
      </div>
    </template>
  </div>
  <MoveTogetherDialog
    v-if="moving"
    :key="moving.relationship.id"
    :vault-id="vaultId"
    :pair="moving.relationship"
    :first="moving.dweller1"
    :second="moving.dweller2"
    @close="movingId = null"
  />
  <TerminalConfirmation
    :open="showBreakupConfirmation"
    title="End relationship?"
    :message="breakupMessage"
    confirm-label="End relationship"
    destructive
    @confirm="confirmBreakup()"
    @cancel="cancelBreakup()"
  />
</template>

<script setup lang="ts">
import { computed, onScopeDispose, ref } from 'vue'
import { useConfirmDialog } from '@vueuse/core'
import TerminalConfirmation from '@/core/components/common/TerminalConfirmation.vue'
import { useRelationshipStore } from '../../stores/relationship'
import { usePregnancyStore } from '../../stores/pregnancy'
import {
  affinityAfterBreakup,
  compareTensions,
  hasTension,
  isRelationshipType,
  PARTNER_LINKED_RELATIONSHIP_TYPES,
  type Relationship,
  type RelationshipType,
} from '../../models/relationship'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'
import MoveTogetherDialog from './MoveTogetherDialog.vue'
import RelationshipCard from './RelationshipCard.vue'
import { ambientLine, lastSeenLine, toneClass, type AmbientLine } from '../../models/ambient'
import { childrenOfCouple, generationOf } from '../../models/dwellerFamily'
import { pregnancyForCouple } from '../../models/pregnancy'
import type { Pregnancy } from '../../models/pregnancy'
import { Input } from '@/core/components/ui/input'
import { relationshipMilestone } from '../../composables/useRelationshipMilestone'
import { Button } from '@/core/components/ui/button'
import { Card } from '@/core/components/ui/card'
import TerminalEmptyState from '@/core/components/common/TerminalEmptyState.vue'

interface Props {
  vaultId: string
  roomNames?: Map<string, string>
  error?: string
  stageFilter?: 'forming' | 'partners' | 'tensions'
}

const props = defineProps<Props>()
const emit = defineEmits<{
  (e: 'select-dweller', dwellerId: string): void
  (e: 'separate', dwellerId: string): void
  (e: 'retry'): void
}>()

const relationshipStore = useRelationshipStore()
const pregnancyStore = usePregnancyStore()
const { filter: dwellerStore } = useDwellerStore()

const relationships = computed(() => relationshipStore.relationships)
const isLoading = computed(() => relationshipStore.isLoading)
const {
  isRevealed: showBreakupConfirmation,
  reveal: revealBreakup,
  confirm: confirmBreakup,
  cancel: cancelBreakup,
} = useConfirmDialog()
onScopeDispose(cancelBreakup)

/** A relationship paired with its two resolved dweller records. */
interface ResolvedRelationship {
  relationship: Relationship
  dweller1: DwellerShort
  dweller2: DwellerShort
  /** What the pair is doing in its shared room; null when apart or idle. */
  ambient: AmbientLine | null
  /** The memory of their last interaction, for pairs with no live cue right now. */
  lastSeen: string | null
}

/**
 * Filtered relationships whose both dwellers are present in the roster.
 * Relationships whose dwellers have not loaded yet are omitted until the
 * roster arrives (the view fetches all dwellers on mount).
 */
const resolvedRelationships = computed<ResolvedRelationship[]>(() =>
  filteredRelationships.value.flatMap((relationship) => {
    const dweller1 = getDweller(relationship.dweller_1_id)
    const dweller2 = getDweller(relationship.dweller_2_id)
    if (!dweller1 || !dweller2) return []
    const ambient = relationship.shares_room ? ambientLine(relationship) : null
    // A live cue outranks the memory: a pair doing the thing now never also reads
    // "last seen". The memory only speaks when the room or the tick went quiet.
    const lastSeen = ambient
      ? null
      : lastSeenLine(relationship.ambient_last_kind, relationship.ambient_last_at)
    return [{ relationship, dweller1, dweller2, ambient, lastSeen }]
  })
)

const movingId = ref<string | null>(null)
const moving = computed(() =>
  resolvedRelationships.value.find((entry) => entry.relationship.id === movingId.value)
)
const breakupMessage = ref('')
function location(dweller: DwellerShort) {
  return dweller.room_id
    ? (props.roomNames?.get(dweller.room_id) ?? 'Assigned')
    : (dweller.status ?? 'Idle')
}

const search = ref('')
const readyOnly = ref(false)
const matches = computed(() => {
  const query = search.value.trim().toLowerCase()
  if (!query) return resolvedRelationships.value
  return resolvedRelationships.value.filter(({ dweller1, dweller2 }) =>
    [dweller1, dweller2].some((d) =>
      `${d.first_name} ${d.last_name ?? ''}`.toLowerCase().includes(query)
    )
  )
})
const readyPairs = computed(() =>
  matches.value.filter(({ relationship }) => relationshipMilestone(relationship).ready)
)
const visiblePairs = computed(() => (readyOnly.value ? readyPairs.value : matches.value))

/** Relationships filtered by stage and sorted by relationship type priority. */
const filteredRelationships = computed(() => {
  let filtered = [...relationships.value]

  // Apply stage filter
  if (props.stageFilter === 'forming') {
    filtered = filtered.filter(
      (r) =>
        !isRelationshipType(r.relationship_type, PARTNER_LINKED_RELATIONSHIP_TYPES) &&
        r.relationship_type !== 'rival'
    )
  } else if (props.stageFilter === 'partners') {
    filtered = filtered.filter((r) =>
      isRelationshipType(r.relationship_type, PARTNER_LINKED_RELATIONSHIP_TYPES)
    )
  } else if (props.stageFilter === 'tensions') {
    return filtered.filter(hasTension).sort(compareTensions)
  }

  // Sort by relationship type priority
  return filtered.sort((a, b) => {
    const priority: Record<RelationshipType, number> = {
      partner: 0,
      MARRIED: 0,
      romantic: 1,
      friend: 2,
      acquaintance: 3,
      rival: 4,
      ex: 5,
    }
    return (priority[a.relationship_type] ?? 6) - (priority[b.relationship_type] ?? 6)
  })
})

/** Empty-state title for the current stage filter. */
const emptyMessage = computed(() => {
  if (props.stageFilter === 'forming') {
    return 'No developing relationships in this vault yet.'
  } else if (props.stageFilter === 'partners') {
    return 'No partner couples in this vault yet.'
  } else if (props.stageFilter === 'tensions') {
    return 'No active tensions in this vault.'
  }
  return 'No relationships in this vault yet.'
})

/** Empty-state hint for the current stage filter. */
const emptyHint = computed(() => {
  if (props.stageFilter === 'forming') {
    return 'Assign dwellers to the same room to start building relationships!'
  } else if (props.stageFilter === 'partners') {
    return 'Relationships need to reach romantic status (70+ affinity) before becoming partners.'
  } else if (props.stageFilter === 'tensions') {
    return 'Tensions form when dwellers share a room and the chemistry is poor — mixed races, low Charisma, an uncomfortable coworker. Pairs land here once affinity drops below zero; this tab is where they are triaged.'
  }
  return 'Assign dwellers to rooms together to start relationships!'
})

/**
 * Resolve a dweller by id from the roster, preferring the refreshed full roster and
 * falling back to the current page. Returns undefined when the dweller
 * has not been loaded yet.
 */
function getDweller(dwellerId: string): DwellerShort | undefined {
  return (
    dwellerStore.allDwellers.find((d) => d.id === dwellerId) ??
    dwellerStore.dwellers.find((d) => d.id === dwellerId)
  )
}

/** Children shared by both members of the relationship. */
function getChildren(relationship: Relationship): DwellerShort[] {
  return childrenOfCouple(
    dwellerStore.allDwellers,
    relationship.dweller_1_id,
    relationship.dweller_2_id
  )
}

/** Active pregnancy for the couple, or null when none is in progress. */
function getPregnancy(relationship: Relationship): Pregnancy | null {
  return pregnancyForCouple(
    pregnancyStore.pregnancies,
    relationship.dweller_1_id,
    relationship.dweller_2_id
  )
}

/** Highest in-vault generation among the two relationship members. */
function getGeneration(relationship: Relationship): number {
  return Math.max(
    generationOf(dwellerStore.allDwellers, relationship.dweller_1_id),
    generationOf(dwellerStore.allDwellers, relationship.dweller_2_id)
  )
}

// Commitment changes also affect other pairs involving either dweller.
async function advance(
  action: 'initiateRomance' | 'makePartners' | 'marry' | 'breakUp',
  id: string
) {
  const vault = props.vaultId
  if ((await relationshipStore[action](id)) && props.vaultId === vault) {
    await relationshipStore
      .fetchVaultRelationships(vault, { silent: true })
      .catch(() => emit('retry'))
  }
}

/** End the relationship after a confirmation prompt. */
async function breakUp({ dweller1, dweller2, relationship }: ResolvedRelationship) {
  if (showBreakupConfirmation.value || isLoading.value) return
  breakupMessage.value = `${dweller1.first_name} and ${dweller2.first_name} will become ex-partners. Affinity ${relationship.affinity} → ${affinityAfterBreakup(relationship.affinity)}.`
  if (!(await revealBreakup()).isCanceled) {
    await advance('breakUp', relationship.id)
  }
}
</script>
