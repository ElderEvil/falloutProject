<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { RouterLink } from 'vue-router'
import type { DwellerShort } from '../models/dweller'
import {
  canDepartToWasteland,
  getAbilityConfig,
  getDwellerDisplayName,
  isApprentice,
  orderRoomDwellers,
} from '../models/dweller'
import DwellerPortrait from './DwellerPortrait.vue'
import { getStaticImageUrl } from '@/core/utils/image'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/core/components/ui/tooltip'
import { useVaultRoster } from '../composables/useVaultRoster'
import { hasTension } from '@/modules/social/models/relationship'
import SocialBubble from '@/modules/social/components/SocialBubble.vue'
import {
  BUBBLE_HOLD_MS,
  useSocialBubbles,
  type SocialBubbleEvent,
} from '@/modules/social/composables/useSocialBubbles'
import {
  ambientLine,
  bubbleLine,
  toneVar,
  type AmbientKind,
  type AmbientTone,
} from '@/modules/social/models/ambient'
import { useVoiceLines } from '@/modules/social/composables/useVoiceLines'
import { useRelationshipStore } from '@/modules/social/stores/relationship'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { isTapActivation, useDwellerTapMove } from '../composables/useDwellerTapMove'

interface Props {
  roomId: string
}

const props = defineProps<Props>()

const emit = defineEmits<{
  dragStart: [dweller: DwellerShort]
  dragEnd: []
}>()

const roster = useVaultRoster()

const roomDwellers = computed(() =>
  orderRoomDwellers(roster.value.filter((dweller) => dweller.room_id === props.roomId))
)

const { isSelected, select } = useDwellerTapMove()

// A touch tap picks the dweller up; the room card's click handler owns the
// actual assignment once another room is tapped.
const handleTapSelect = (
  event: MouseEvent | KeyboardEvent,
  dweller: DwellerShort,
  fromKeyboard = false
) => {
  if (!fromKeyboard && !isTapActivation(event)) return
  event.stopPropagation()
  select(dweller, props.roomId)
}

// The tile flags tension from the shared store; it loads the vault once, no polling.
const vaultStore = useVaultStore()
const relationshipStore = useRelationshipStore()
const vaultId = computed(() => vaultStore.activeVaultId ?? '')

// Live LLM voice lines: one shared subscription per vault. `lineFor` reads the module-wide
// map, so the setup call works even before the vault id lands (it returns null until then);
// the watch below opens the real stream the moment the id arrives.
const lines = useVoiceLines(vaultId.value ?? '')
watch(vaultId, (id) => {
  if (id) useVoiceLines(id)
})

const tensionCount = computed(() => {
  const residentIds = new Set(roomDwellers.value.map((dweller) => dweller.id))
  if (residentIds.size < 2) return 0
  return relationshipStore.relationships.filter(
    (relationship) =>
      hasTension(relationship) &&
      residentIds.has(relationship.dweller_1_id) &&
      residentIds.has(relationship.dweller_2_id)
  ).length
})

const tensionLink = computed(() => ({
  name: 'relationships',
  params: { id: vaultId.value },
  query: { tab: 'tensions' },
}))

interface AmbientChip {
  text: string
  tone: AmbientTone
}

/** Worst read wins, so the band names the pair the room should be read for. */
const AMBIENT_PRIORITY: Record<AmbientKind, number> = {
  feud: 6,
  rivalry: 5,
  friction: 4,
  awkward: 3,
  quiet_company: 2,
  romance: 1,
  bonding: 0,
}

/**
 * The one pair this room's band names. Same store as the tension count — one
 * load, no poll of its own — and the line is stable across polls because the
 * variant is hashed from both ids. A four-dweller room holds six pairs, so one
 * chip keeps the nowrap band for the avatars.
 */
const ambientChip = computed<AmbientChip | null>(() => {
  const residentIds = new Set(roomDwellers.value.map((dweller) => dweller.id))
  if (residentIds.size < 2) return null
  const pairs = relationshipStore.relationships.flatMap((relationship) => {
    if (
      !relationship.shares_room ||
      !residentIds.has(relationship.dweller_1_id) ||
      !residentIds.has(relationship.dweller_2_id)
    )
      return []
    const line = ambientLine(relationship)
    return line ? [{ relationship, line }] : []
  })
  pairs.sort(
    (a, b) =>
      AMBIENT_PRIORITY[b.line.kind] - AMBIENT_PRIORITY[a.line.kind] ||
      Math.abs(b.relationship.affinity) - Math.abs(a.relationship.affinity)
  )
  const best = pairs[0]
  if (!best) return null
  // Prefer a freshly voiced line, then the persisted ambient_line, then the catalog copy.
  const text =
    lines.lineFor(best.relationship.dweller_1_id, best.relationship.dweller_2_id) ??
    bubbleLine(best.relationship)
  return text ? { text, tone: best.line.tone } : null
})

// The vault is adopted asynchronously, so retry the one-time load when its id lands.
watch(
  vaultId,
  (id) => {
    if (id) void relationshipStore.ensureVaultRelationships(id)
  },
  { immediate: true }
)

// Socialization bubbles: claim the next queued moment whose pair sits in this
// room, show it for its hold, then free the band for the one behind it.
const { queue: bubbleQueue } = useSocialBubbles()
const shownBubble = ref<SocialBubbleEvent | null>(null)
const roomMemberIds = computed(() => new Set(roomDwellers.value.map((dweller) => dweller.id)))
let bubbleTimer: ReturnType<typeof setTimeout> | null = null

function clearBubbleTimer() {
  if (bubbleTimer) {
    clearTimeout(bubbleTimer)
    bubbleTimer = null
  }
}

function dismissBubble() {
  clearBubbleTimer()
  shownBubble.value = null
}

// When a voiced line arrives mid-hold, the bubble stays a moment longer so the reader catches it.
const VOICE_BUBBLE_EXTEND_MS = 2000

function claimBubble() {
  if (shownBubble.value) return
  const index = bubbleQueue.value.findIndex(
    (event) =>
      roomMemberIds.value.has(event.dweller1Id) && roomMemberIds.value.has(event.dweller2Id)
  )
  if (index === -1) return
  const popped = bubbleQueue.value.splice(index, 1)[0]
  // A line that landed while this moment waited gets applied the moment it pops.
  const line = lines.lineFor(popped.dweller1Id, popped.dweller2Id)
  shownBubble.value = line ? { ...popped, text: line } : popped
  // Drop any stale timer before arming a fresh one, or the old callback clears the new bubble early.
  clearBubbleTimer()
  bubbleTimer = setTimeout(dismissBubble, BUBBLE_HOLD_MS)
}

// A voiced line arriving mid-hold upgrades the visible bubble and buys it a little more air.
function upgradeShownBubble() {
  if (!shownBubble.value) return
  const line = lines.lineFor(shownBubble.value.dweller1Id, shownBubble.value.dweller2Id)
  if (line && shownBubble.value.text !== line) {
    shownBubble.value = { ...shownBubble.value, text: line }
    clearBubbleTimer()
    bubbleTimer = setTimeout(dismissBubble, BUBBLE_HOLD_MS + VOICE_BUBBLE_EXTEND_MS)
  }
}
watch([lines.version, shownBubble], upgradeShownBubble)

// Deep so queue.push()/splice() (same array ref) trigger a claim, and shownBubble so clearing
// the current bubble claims the next queued event without waiting for another store/roster event.
watch([bubbleQueue, roomMemberIds, shownBubble], claimBubble, { deep: true, immediate: true })

onBeforeUnmount(() => {
  clearBubbleTimer()
})

const failedPetImages = reactive(new Set<string>())
const petImageUrl = (pet: NonNullable<DwellerShort['pet']>): string | null =>
  getStaticImageUrl(pet.image_url)

const apprenticeLabel = (dweller: DwellerShort): string =>
  getAbilityConfig(dweller.apprentice_stat)?.label ?? dweller.apprentice_stat ?? ''

const handleDragStart = (event: DragEvent, dweller: DwellerShort) => {
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData(
      'application/json',
      JSON.stringify({
        dwellerId: dweller.id,
        firstName: dweller.first_name,
        lastName: dweller.last_name,
        currentRoomId: props.roomId,
      })
    )
  }
  emit('dragStart', dweller)
}

const handleDragEnd = () => {
  emit('dragEnd')
}
</script>

<template>
  <div v-if="roomDwellers.length > 0" class="room-dwellers">
    <Tooltip v-for="dweller in roomDwellers" :key="dweller.id">
      <TooltipTrigger as-child>
        <div
          class="dweller-avatar"
          role="group"
          v-bind="{
            'data-onboarding': canDepartToWasteland(dweller) ? 'dweller-drag-source' : undefined,
          }"
          :class="{
            'dweller-avatar--apprentice': isApprentice(dweller),
            'dweller-avatar--selected': isSelected(dweller.id),
          }"
          draggable="true"
          tabindex="0"
          @click="handleTapSelect($event, dweller)"
          @keydown.enter.prevent="handleTapSelect($event, dweller, true)"
          @keydown.space.prevent="handleTapSelect($event, dweller, true)"
          @dragstart="handleDragStart($event, dweller)"
          @dragend="handleDragEnd"
          :aria-label="`${getDwellerDisplayName(dweller)} (Lv${dweller.level})${
            isApprentice(dweller) ? `, apprentice in ${apprenticeLabel(dweller)}` : ''
          }${dweller.pet ? `, pet ${dweller.pet.name}` : ''}`"
        >
          <DwellerPortrait
            :thumbnail-url="dweller.thumbnail_url"
            :alt="getDwellerDisplayName(dweller)"
            image-class="avatar-image"
            fallback-class="h-10 w-10 icon-primary"
          />
          <div class="dweller-level">{{ dweller.level }}</div>
          <span v-if="isApprentice(dweller)" class="apprentice-badge" aria-hidden="true">
            <Icon icon="mdi:school-outline" />
          </span>
          <span
            v-if="dweller.pet"
            class="dweller-pet pointer-events-none absolute top-0 left-0 z-2 flex size-3.5 items-center justify-center overflow-hidden rounded-full border border-theme-glow bg-surface-sunken text-theme-primary"
            aria-hidden="true"
          >
            <img
              v-if="petImageUrl(dweller.pet) && !failedPetImages.has(dweller.pet.id)"
              :src="petImageUrl(dweller.pet) ?? undefined"
              class="size-full object-cover"
              alt=""
              @error="failedPetImages.add(dweller.pet.id)"
            />
            <Icon icon="lucide:paw-print" v-else class="dweller-pet-fallback size-3" />
          </span>
        </div>
      </TooltipTrigger>
      <TooltipContent>
        {{ getDwellerDisplayName(dweller) }} (Lv{{ dweller.level }})
        <template v-if="isApprentice(dweller)">
          · Apprentice {{ apprenticeLabel(dweller) }}
        </template>
        <template v-if="dweller.pet"> · Pet {{ dweller.pet.name }} </template>
      </TooltipContent>
    </Tooltip>
    <RouterLink
      v-if="tensionCount"
      :to="tensionLink"
      class="tension-chip"
      :aria-label="`${tensionCount} tension ${tensionCount === 1 ? 'pair' : 'pairs'} in this room. Open the Tensions board`"
      @click.stop
    >
      <Icon icon="mdi:alert-outline" class="tension-chip-icon" :ariaHidden="true" />
      TENSION
    </RouterLink>
    <SocialBubble
      v-if="shownBubble"
      :key="shownBubble.id"
      :text="shownBubble.text"
      :tone="shownBubble.tone"
      @dismiss="dismissBubble"
    />
    <span
      v-if="ambientChip"
      class="ambient-chip"
      :style="{ '--ambient-tone': toneVar(ambientChip.tone) }"
      v-bind="{ 'data-tone': ambientChip.tone }"
      :title="ambientChip.text"
    >
      {{ ambientChip.text }}
    </span>
  </div>
</template>

<style scoped>
.room-dwellers {
  display: flex;
  gap: 0.25rem;
  flex-wrap: nowrap;
  justify-content: space-evenly;
  align-items: center;
  margin-top: 0.5rem;
  padding: 0.5rem;
  width: 100%;
  overflow-x: auto;
}

/* Small triage marker; it sits in the dweller band, so it must not resize it. */
.tension-chip {
  flex: none;
  align-self: center;
  display: inline-flex;
  align-items: center;
  gap: 0.15rem;
  padding: 0 0.25rem;
  border: 1px solid color-mix(in srgb, var(--color-danger) 70%, transparent);
  border-radius: 3px;
  background: color-mix(in srgb, var(--color-danger) 18%, rgb(0 0 0 / 0.85));
  color: var(--color-danger);
  font-family: 'Courier New', monospace;
  font-size: 0.55rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  line-height: 1.4;
  text-decoration: none;
}

.tension-chip:hover,
.tension-chip:focus-visible {
  background: color-mix(in srgb, var(--color-danger) 32%, rgb(0 0 0 / 0.85));
  outline: 1px solid var(--color-danger);
  outline-offset: 1px;
}

.tension-chip-icon {
  width: 0.65rem;
  height: 0.65rem;
}

/* The same frame as the tension chip, tinted by what the pair is doing. It sits
   in the band (never absolute — .room-content clips overflow), so it stays one
   line and shrinks its copy rather than the dwellers. */
.ambient-chip {
  flex: none;
  align-self: center;
  max-width: 8.5rem;
  overflow: hidden;
  padding: 0 0.3rem;
  border: 1px solid color-mix(in srgb, var(--ambient-tone) 55%, transparent);
  border-radius: 3px;
  background: color-mix(in srgb, var(--ambient-tone) 14%, rgb(0 0 0 / 0.85));
  color: var(--ambient-tone);
  font-family: 'Courier New', monospace;
  font-size: 0.55rem;
  letter-spacing: 0.04em;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dweller-avatar {
  position: relative;
  flex: 0 1 40px;
  min-width: 28px;
  max-width: 40px;
  aspect-ratio: 1;
  cursor: grab;
  transition: transform 0.2s;
  border: 1px solid var(--color-theme-glow);
  border-radius: 4px;
  overflow: hidden;
}

.dweller-avatar--apprentice {
  border-color: var(--badge-age-teen);
  box-shadow:
    0 0 0 1px color-mix(in srgb, var(--badge-age-teen) 70%, transparent),
    0 0 8px color-mix(in srgb, var(--badge-age-teen) 35%, transparent);
}

.apprentice-badge {
  position: absolute;
  top: 0;
  right: 0;
  z-index: 2;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 1px;
  border-bottom-left-radius: 3px;
  background: var(--badge-age-teen);
  color: var(--color-surface-sunken);
  line-height: 0;
}

.apprentice-badge :deep(svg) {
  width: 0.6rem;
  height: 0.6rem;
}

.dweller-avatar:hover {
  transform: scale(1.1);
  border-color: var(--color-theme-primary);
  box-shadow: 0 0 8px var(--color-theme-glow);
}

.dweller-avatar--apprentice:hover {
  border-color: var(--badge-age-teen);
  box-shadow: 0 0 8px color-mix(in srgb, var(--badge-age-teen) 55%, transparent);
}

.dweller-avatar:active {
  cursor: grabbing;
  opacity: 0.7;
}

.avatar-image {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.dweller-level {
  position: absolute;
  bottom: 0;
  right: 0;
  background: rgba(0, 0, 0, 0.8);
  color: var(--color-theme-primary);
  font-size: 0.625rem;
  font-weight: bold;
  padding: 0 2px;
  line-height: 1;
  border-top-left-radius: 2px;
}

.icon-primary {
  color: var(--color-theme-primary);
}

.dweller-avatar--selected {
  outline: 2px solid var(--color-theme-primary);
  outline-offset: 2px;
  box-shadow: 0 0 12px var(--color-theme-glow);
}
</style>
