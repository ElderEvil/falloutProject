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
          @click="loadRelationships"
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

    <div v-else class="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
      <div
        v-for="entry in resolvedRelationships"
        :key="entry.relationship.id"
        class="relationship-entry"
      >
        <RelationshipCard
          :relationship="entry.relationship"
          :dweller1="entry.dweller1"
          :dweller2="entry.dweller2"
          :children="getChildren(entry.relationship)"
          :pregnancy="getPregnancy(entry.relationship)"
          :generation="getGeneration(entry.relationship)"
          @select-dweller="emit('select-dweller', $event)"
          @separate="emit('separate', $event)"
          @initiate-romance="initiateRomance(entry.relationship.id)"
          @make-partners="makePartners(entry.relationship.id)"
          @marry="marry(entry.relationship.id)"
          @break-up="breakUp(entry.relationship.id)"
        />
        <p
          v-if="entry.ambient"
          class="ambient-line mt-1 px-1 font-mono text-xs"
          :class="toneClass(entry.ambient.tone)"
          v-bind="{ 'data-tone': entry.ambient.tone }"
        >
          {{ entry.ambient.text }}
        </p>
        <p
          v-else-if="entry.lastSeen"
          class="ambient-last-seen mt-1 px-1 font-mono text-xs text-theme-primary/50"
        >
          {{ entry.lastSeen }}
        </p>
      </div>
    </div>
  </div>
  <TerminalConfirmation
    :open="showBreakupConfirmation"
    title="End relationship?"
    message="These dwellers will become ex-partners."
    confirm-label="End relationship"
    destructive
    @confirm="confirmBreakup()"
    @cancel="cancelBreakup()"
  />
</template>

<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref } from 'vue'
import { useConfirmDialog } from '@vueuse/core'
import TerminalConfirmation from '@/core/components/common/TerminalConfirmation.vue'
import { useRelationshipStore } from '../../stores/relationship'
import { usePregnancyStore } from '../../stores/pregnancy'
import {
  compareTensions,
  hasTension,
  isRelationshipType,
  PARTNER_LINKED_RELATIONSHIP_TYPES,
  type Relationship,
  type RelationshipType,
} from '../../models/relationship'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'
import RelationshipCard from './RelationshipCard.vue'
import { ambientLine, lastSeenLine, toneClass, type AmbientLine } from '../../models/ambient'
import { childrenOfCouple, generationOf } from '../../models/dwellerFamily'
import { pregnancyForCouple } from '../../models/pregnancy'
import type { Pregnancy } from '../../models/pregnancy'
import { Button } from '@/core/components/ui/button'
import { Card } from '@/core/components/ui/card'
import TerminalEmptyState from '@/core/components/common/TerminalEmptyState.vue'

interface Props {
  vaultId: string
  stageFilter?: 'forming' | 'partners' | 'tensions'
}

const props = defineProps<Props>()
const emit = defineEmits<{
  (e: 'select-dweller', dwellerId: string): void
  (e: 'separate', dwellerId: string): void
}>()

const relationshipStore = useRelationshipStore()
const pregnancyStore = usePregnancyStore()
const { filter: dwellerStore } = useDwellerStore()

const relationships = computed(() => relationshipStore.relationships)
const isLoading = computed(() => relationshipStore.isLoading)
const error = ref<string | null>(null)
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
 * Resolve a dweller by id from the roster, preferring the filtered list and
 * falling back to the full dweller list. Returns undefined when the dweller
 * has not been loaded yet.
 */
function getDweller(dwellerId: string): DwellerShort | undefined {
  return (
    dwellerStore.dwellers.find((d) => d.id === dwellerId) ??
    dwellerStore.allDwellers.find((d) => d.id === dwellerId)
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

/** Whether the relationship type counts as a committed partner link. */
function isPartnerLinked(relationship: Relationship): boolean {
  return isRelationshipType(relationship.relationship_type, PARTNER_LINKED_RELATIONSHIP_TYPES)
}

/** Load the vault's relationships, capturing any failure into `error`. */
async function loadRelationships() {
  error.value = null
  try {
    await relationshipStore.fetchVaultRelationships(props.vaultId)
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Failed to load relationships'
  }
}

/** Promote the relationship to a romantic one. */
async function initiateRomance(relationshipId: string) {
  await relationshipStore.initiateRomance(relationshipId)
}

/** Promote the relationship to a committed partner link. */
async function makePartners(relationshipId: string) {
  await relationshipStore.makePartners(relationshipId)
}

/** Marry the committed couple. */
async function marry(relationshipId: string) {
  await relationshipStore.marry(relationshipId)
}

/** End the relationship after a confirmation prompt. */
async function breakUp(relationshipId: string) {
  if (showBreakupConfirmation.value || isLoading.value) return
  if (!(await revealBreakup()).isCanceled) {
    await relationshipStore.breakUp(relationshipId)
  }
}

onMounted(() => {
  loadRelationships()
})
</script>
