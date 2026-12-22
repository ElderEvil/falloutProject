<script setup lang="ts">
import { computed, watch } from 'vue'
import { Badge } from '@/core/components/ui/badge'
import { ambientLine, bubbleLine, toneClass, type AmbientTone } from '../models/ambient'
import {
  PARTNER_LINKED_RELATIONSHIP_TYPES,
  RELATIONSHIP_TYPE_LABEL,
  TENSION_TIER_LABEL,
  type Relationship,
} from '../models/relationship'
import { useRelationshipStore } from '../stores/relationship'

/**
 * What the pairs in an opened room are to each other, and what that does to the room.
 * The room card stays clean; this is the closer look (the card's speech marks said
 * neither who nor why).
 */
const props = defineProps<{
  vaultId: string
  dwellers: ReadonlyArray<{ id: string; first_name: string }>
}>()

const relationshipStore = useRelationshipStore()
watch(
  () => props.vaultId,
  (id) => {
    if (id) void relationshipStore.ensureVaultRelationships(id)
  },
  { immediate: true }
)

interface PairRow {
  id: string
  names: string
  label: string
  line: string | null
  tone: AmbientTone
  effect: string | null
  harmful: boolean
}

// Only what the happiness and production rules act on gets an effect line.
function effectOf(relationship: Relationship): { text: string; harmful: boolean } | null {
  if (relationship.relationship_type === 'rival')
    return { text: 'Rivals here: the room works slower and both are unhappier.', harmful: true }
  if (PARTNER_LINKED_RELATIONSHIP_TYPES.includes(relationship.relationship_type))
    return { text: 'Partners together: both are happier.', harmful: false }
  return null
}

const pairs = computed<PairRow[]>(() => {
  const names = new Map(props.dwellers.map((dweller) => [dweller.id, dweller.first_name]))
  const rows = relationshipStore.relationships.flatMap((relationship) => {
    const first = names.get(relationship.dweller_1_id)
    const second = names.get(relationship.dweller_2_id)
    if (!first || !second) return []
    const effect = effectOf(relationship)
    const line = bubbleLine(relationship)
    if (!effect && !line && !relationship.tension_tier) return []
    return [
      {
        id: relationship.id,
        names: `${first} & ${second}`,
        label: relationship.tension_tier
          ? TENSION_TIER_LABEL[relationship.tension_tier]
          : RELATIONSHIP_TYPE_LABEL[relationship.relationship_type],
        line,
        tone: ambientLine(relationship)?.tone ?? 'positive',
        effect: effect?.text ?? null,
        harmful: Boolean(effect?.harmful || relationship.tension_tier),
      },
    ]
  })
  // What costs the room first, then what helps it, then plain company.
  const rank = (row: PairRow) => (row.harmful ? 0 : row.effect ? 1 : 2)
  return rows.sort((a, b) => rank(a) - rank(b) || a.names.localeCompare(b.names))
})
</script>

<template>
  <section v-if="pairs.length" class="space-y-2" aria-labelledby="room-relationships-heading">
    <h3
      id="room-relationships-heading"
      class="text-xs font-bold tracking-[0.12em] text-theme-primary/60"
    >
      BETWEEN DWELLERS
    </h3>
    <ul class="space-y-1.5">
      <li
        v-for="pair in pairs"
        :key="pair.id"
        class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded border px-3 py-2 text-sm"
        :class="pair.harmful ? 'border-danger/40' : 'border-theme-primary/15'"
      >
        <span class="font-bold text-theme-primary">{{ pair.names }}</span>
        <Badge variant="outline" class="text-xs">{{ pair.label }}</Badge>
        <span v-if="pair.line" class="italic" :class="toneClass(pair.tone)">{{ pair.line }}</span>
        <span
          v-if="pair.effect"
          class="basis-full text-xs"
          :class="pair.harmful ? 'text-danger' : 'text-theme-primary/70'"
          >{{ pair.effect }}</span
        >
      </li>
    </ul>
  </section>
</template>
