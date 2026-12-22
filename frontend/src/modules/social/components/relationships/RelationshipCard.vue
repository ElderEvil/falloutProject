<template>
  <Card
    class="relationship-card relationship-record--grid @container min-w-0 gap-2 rounded-lg border border-theme-primary/30 bg-surface-sunken p-3 shadow-none ring-0"
  >
    <div class="flex flex-col gap-2">
      <div class="grid min-w-0 grid-cols-2 items-stretch gap-2">
        <RelationshipDweller
          :dweller="dweller1"
          :room-name="roomNames?.[0]"
          @select="emit('select-dweller', $event)"
        />
        <RelationshipDweller
          :dweller="dweller2"
          :room-name="roomNames?.[1]"
          @select="emit('select-dweller', $event)"
        />
      </div>
      <div
        v-if="tensionLabel"
        class="tension-notice flex flex-col gap-1 rounded border border-danger/40 bg-danger/10 p-2 text-xs"
      >
        <div class="flex flex-wrap items-center gap-2">
          <Badge variant="destructive" class="tension-chip text-[0.625rem]">
            <Icon icon="mdi:alert-outline" class="h-3.5 w-3.5" :ariaHidden="true" />
            {{ tensionLabel }}
          </Badge>
          <span v-if="tensionCost" class="text-danger">{{ tensionCost }}</span>
          <span v-else-if="relationship.shares_room === false" class="text-theme-primary/70">
            {{ FROZEN_COPY }}
          </span>
        </div>
        <p v-if="tensionNextLabel" class="text-theme-primary/70">{{ tensionNextLabel }}</p>
        <div
          v-if="relationship.shares_room === true"
          class="flex flex-wrap items-center gap-1.5 pt-0.5"
        >
          <span class="text-theme-primary/60">Separate them:</span>
          <Button
            variant="outline"
            size="sm"
            class="h-6 px-2 text-[0.65rem]"
            @click="emit('separate', dweller1.id)"
          >
            Move {{ dweller1.first_name }}
          </Button>
          <Button
            variant="outline"
            size="sm"
            class="h-6 px-2 text-[0.65rem]"
            @click="emit('separate', dweller2.id)"
          >
            Move {{ dweller2.first_name }}
          </Button>
        </div>
      </div>
      <div class="space-y-1">
        <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          <Badge
            :variant="badgeVariant"
            class="relationship-badge text-[0.625rem]"
            :class="badgeClass"
          >
            <Icon
              v-if="relationship.relationship_type === 'MARRIED'"
              icon="mdi:heart"
              class="h-3.5 w-3.5"
            />
            {{
              RELATIONSHIP_TYPE_LABEL[relationship.relationship_type] ??
              relationship.relationship_type
            }}
          </Badge>
          <span class="min-w-0 flex-1 text-center"><slot /></span>
          <span class="ml-auto font-bold tracking-[0.08em] text-theme-primary/60">{{
            affinityLabel
          }}</span>
          <span
            class="font-bold"
            :class="relationship.affinity < 0 ? 'text-danger' : 'text-theme-primary'"
            >{{ relationship.affinity }}/100</span
          >
        </div>
        <Progress
          :model-value="Math.abs(relationship.affinity)"
          :tone="relationship.affinity < 0 ? 'danger' : 'default'"
          :label="affinityLabel"
          :value-text="`${Math.abs(relationship.affinity)} of 100`"
          class="h-1.5"
        />
        <div
          v-if="relationship.bond_change_per_tick !== undefined"
          class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs"
        >
          <span
            v-if="relationship.bond_change_per_tick > 0"
            class="flex items-center gap-1 text-theme-primary/80"
          >
            <Icon icon="mdi:heart-pulse" class="h-3.5 w-3.5" :ariaHidden="true" />
            Growing closer
          </span>
          <span
            v-else-if="relationship.bond_change_per_tick < 0"
            class="flex items-center gap-1 text-warning"
          >
            <Icon icon="mdi:heart-broken" class="h-3.5 w-3.5" :ariaHidden="true" />
            {{ relationship.shares_room === false ? 'Apart · losing affinity' : 'Drifting apart' }}
          </span>
          <span v-else-if="relationship.affinity >= 100" class="text-theme-primary/70"
            >Bond at full strength</span
          >
          <span
            v-else-if="relationship.in_living_quarters || relationship.shares_room === false"
            class="text-theme-primary/70"
            >{{ relationship.shares_room ? 'Together · bond steady' : 'Apart · bond steady' }}</span
          >
          <span v-else class="text-theme-primary/60">Bond resting · meet in Living Quarters</span>
          <span
            v-if="bondChangeLabel"
            class="font-bold"
            :class="relationship.bond_change_per_tick < 0 ? 'text-warning' : 'text-theme-primary'"
          >
            {{ bondChangeLabel }}
          </span>
        </div>
        <p v-if="relationship.average_charisma != null" class="text-xs text-theme-primary/75">
          Pair Charisma {{ relationship.average_charisma }}
        </p>
      </div>
    </div>
    <div v-if="nextMilestone || canMove" class="flex flex-wrap items-center justify-end gap-2">
      <p
        v-if="nextMilestone"
        class="mr-auto min-w-28 flex-1 text-xs leading-4"
        :class="milestone.action && !milestone.ready ? 'text-warning' : 'text-theme-primary/90'"
      >
        {{ nextMilestone }}
      </p>
      <Button v-if="milestone.action" size="sm" :disabled="!milestone.ready" @click="advance">
        {{ milestone.action }}
      </Button>
      <Button v-if="canMove" size="sm" variant="outline" @click="emit('move-together')"
        >Move together</Button
      >
    </div>
    <div
      v-if="isPartnerLinked"
      class="mt-auto flex flex-wrap items-center gap-1.5 border-t border-theme-primary/15 pt-2"
    >
      <span
        class="flex items-center gap-1 text-[0.65rem] font-bold uppercase tracking-[0.1em] text-theme-primary/55"
      >
        <Icon icon="mdi:human-child" class="h-3.5 w-3.5" />
        Children<template v-if="children.length"> ({{ children.length }})</template>
      </span>
      <span
        v-if="pregnancy"
        class="flex items-center gap-1 rounded border px-1.5 py-0.5 text-[0.65rem] font-bold uppercase tracking-[0.1em]"
        :class="
          pregnancy.is_due
            ? 'animate-pulse motion-reduce:animate-none border-warning/50 text-warning'
            : 'border-theme-primary/30 text-theme-primary/70'
        "
      >
        <Icon icon="mdi:baby-carriage" class="h-3.5 w-3.5" />
        {{ pregnancy.is_due ? 'Due!' : 'Expecting' }}
      </span>
      <template v-if="children.length">
        <ChildChip
          v-for="child in visibleChildren"
          :key="child.id"
          :dweller="child"
          @select="emit('select-dweller', $event)"
        />
        <button
          v-if="hiddenChildCount"
          type="button"
          class="inline-flex items-center rounded-full border border-dashed border-theme-primary/30 px-2 py-1 text-xs text-theme-primary/70 transition-colors hover:border-theme-primary/60 hover:text-theme-primary focus:outline-none focus:ring-2 focus:ring-theme-primary/50"
          :aria-label="`Show ${children.length} children, starting with ${children[CHILD_PREVIEW_LIMIT].first_name}`"
          @click="emit('select-dweller', children[CHILD_PREVIEW_LIMIT].id)"
        >
          +{{ hiddenChildCount }} more
        </button>
      </template>
      <span v-else class="text-xs text-theme-primary/40">No children yet</span>
    </div>
    <details
      v-if="isCommitted || familyPotentialLabel || bondFactors.length"
      class="mt-auto border-t border-theme-primary/15 pt-1 text-xs text-theme-primary/75"
    >
      <summary class="cursor-pointer py-1 hover:text-theme-primary">Bond details</summary>
      <div class="flex flex-wrap items-center gap-2 py-1">
        <span v-if="bondFactors.length">{{ bondFactors.join(' · ') }}</span>
        <span
          v-if="isPartnerLinked"
          class="text-[0.65rem] font-bold uppercase tracking-[0.1em] text-theme-primary/55"
          >GEN {{ generation }}</span
        >

        <p v-if="familyPotentialLabel && !pregnancy" class="w-full">
          {{ familyPotentialLabel
          }}<template v-if="relationship.conception_potential === 'possible'">
            ·
            {{
              !isPartnerLinked
                ? 'Become partners first'
                : !relationship.in_living_quarters
                  ? 'Share Living Quarters'
                  : 'Requires spare vault capacity'
            }}. Conception is automatic but not guaranteed.</template
          >
        </p>
        <Button
          v-if="isCommitted"
          variant="destructive"
          size="sm"
          class="border-2 border-danger bg-transparent"
          @click="$emit('break-up')"
        >
          Break Up
        </Button>
      </div>
    </details>
  </Card>
</template>

<script setup lang="ts">
import { isMature } from '@/modules/dwellers/models/dweller'
import { exclusionReason } from '@/modules/dwellers/models/eligibility'
import { computed } from 'vue'
import { Icon } from '@iconify/vue/offline'
import {
  COMMITTED_RELATIONSHIP_TYPES,
  isRelationshipType,
  PARTNER_LINKED_RELATIONSHIP_TYPES,
  RELATIONSHIP_TYPE_LABEL,
  RELATIONSHIP_TYPE_VARIANT,
  TENSION_TIER_LABEL,
  type Relationship,
} from '../../models/relationship'
import { useRelationshipMilestone } from '../../composables/useRelationshipMilestone'
import type { Pregnancy } from '../../models/pregnancy'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'
import RelationshipDweller from './RelationshipDweller.vue'
import ChildChip from './ChildChip.vue'
import { Badge } from '@/core/components/ui/badge'
import { Button } from '@/core/components/ui/button'
import { Card } from '@/core/components/ui/card'
import { Progress } from '@/core/components/ui/progress'

interface Props {
  relationship: Relationship
  dweller1: DwellerShort
  dweller2: DwellerShort
  roomNames?: [string, string]
  children?: DwellerShort[]
  pregnancy?: Pregnancy | null
  generation?: number
}

const props = withDefaults(defineProps<Props>(), {
  children: () => [],
  pregnancy: null,
  generation: 1,
})

const emit = defineEmits<{
  'initiate-romance': []
  'make-partners': []
  marry: []
  'break-up': []
  'move-together': []
  'select-dweller': [dwellerId: string]
  separate: [dwellerId: string]
}>()

/** Preview a few children in the family strip, with access to the rest. */
const CHILD_PREVIEW_LIMIT = 3
const visibleChildren = computed(() => props.children.slice(0, CHILD_PREVIEW_LIMIT))
const hiddenChildCount = computed(() => Math.max(0, props.children.length - CHILD_PREVIEW_LIMIT))

/** shadcn Badge variant for the relationship type (previous badge names mapped). */
const badgeVariant = computed((): 'default' | 'secondary' | 'destructive' | 'outline' => {
  const map: Record<string, 'default' | 'secondary' | 'destructive' | 'outline'> = {
    success: 'default',
    warning: 'outline',
    danger: 'destructive',
    info: 'outline',
    default: 'secondary',
    primary: 'default',
    secondary: 'secondary',
    outline: 'outline',
  }
  return (
    map[RELATIONSHIP_TYPE_VARIANT[props.relationship.relationship_type] ?? 'success'] ?? 'secondary'
  )
})

// No shadcn amber equivalent for `warning`; preserve its colour explicitly.
const badgeClass = computed(() => {
  const v = RELATIONSHIP_TYPE_VARIANT[props.relationship.relationship_type] ?? 'success'
  return v === 'warning' ? 'bg-warning text-black border-warning' : ''
})

/** Whether the relationship type counts as a committed partner link. */
const isPartnerLinked = computed(() =>
  isRelationshipType(props.relationship.relationship_type, PARTNER_LINKED_RELATIONSHIP_TYPES)
)

const canMove = computed(
  () =>
    props.relationship.in_living_quarters === false &&
    !['rival', 'ex'].includes(props.relationship.relationship_type) &&
    [props.dweller1, props.dweller2].every(
      (d) => isMature(d) && d.status !== 'fighting' && !exclusionReason(d, 'room-move')
    )
)

const isCommitted = computed(() =>
  isRelationshipType(props.relationship.relationship_type, COMMITTED_RELATIONSHIP_TYPES)
)

function advance() {
  switch (milestone.value.action) {
    case 'Romance':
      return emit('initiate-romance')
    case 'Partner':
      return emit('make-partners')
    case 'Marry':
      return emit('marry')
  }
}

const familyPotentialLabel = computed(() => {
  if (
    props.relationship.relationship_type === 'rival' ||
    props.relationship.relationship_type === 'ex'
  )
    return null
  switch (props.relationship.conception_potential) {
    case 'possible':
      return 'Could start a family'
    case 'race':
      return 'Only Human pairs can have children'
    case 'age':
      return 'Both need to be adults'
    case 'gender':
      return 'This pair cannot have children'
    default:
      return null
  }
})

const { milestone, nextMilestone } = useRelationshipMilestone(() => props.relationship)

const bondCadence = computed(() => {
  const seconds = props.relationship.bond_tick_seconds
  if (!seconds) return null
  if (seconds === 60) return 'minute'
  if (seconds % 60 === 0) return `${seconds / 60} minutes`
  return `${seconds} seconds`
})

const bondChangeLabel = computed(() => {
  const change = props.relationship.bond_change_per_tick
  if (!change || !bondCadence.value) return null
  const sign = change > 0 ? '+' : '−'
  return `${sign}${Math.abs(change)} heart${Math.abs(change) === 1 ? '' : 's'} every ${bondCadence.value}`
})

const affinityLabel = computed(() => (props.relationship.affinity < 0 ? 'HOSTILITY' : 'AFFINITY'))

/** Tier name for the danger chip; null when the pair is not in a band. */
const tensionLabel = computed(() =>
  props.relationship.tension_tier ? TENSION_TIER_LABEL[props.relationship.tension_tier] : null
)

/** Co-located rivals are the only pair that costs anything today: 10% room output, −10 contentment target. */
const tensionCost = computed(() =>
  props.relationship.relationship_type === 'rival' && props.relationship.shares_room === true
    ? 'Sharing a room: −10% room output and a −10 contentment target.'
    : null
)

/** Separated pairs keep the tier but pay nothing; the copy names the one-way door. */
const FROZEN_COPY =
  'Separated: the penalty is paused and affinity stays frozen until they share a room again.'

/** Ticks until the pair drops a tier while the bond is falling; both terms are negative. */
const tensionNextLabel = computed(() => {
  const change = props.relationship.bond_change_per_tick ?? 0
  const next = props.relationship.tension_next_at
  if (change >= 0 || next == null) return null
  const ticks = Math.ceil((next - props.relationship.affinity) / change)
  return ticks > 0 ? `Falls to the next tier in ~${ticks} ticks.` : null
})

const DISCOMFORT_LABEL = {
  feral: 'Feral ghoul unease',
  mutant: 'Super mutant unease',
  behemoth: 'Behemoth unease',
  synth_gen_1: 'Gen 1 synth unease',
  synth_gen_2: 'Gen 2 synth unease',
} as const

/** Why the bond is moving: race match, effective Charisma, and coworker unease. */
const bondFactors = computed(() => {
  const factors: string[] = []
  if (props.relationship.same_race === true) factors.push('Same race')
  else if (props.relationship.same_race === false) factors.push('Mixed races')
  const source = props.relationship.discomfort_source
  if (source) factors.push(DISCOMFORT_LABEL[source])
  return factors
})
</script>
