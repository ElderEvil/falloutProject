<script setup lang="ts">
import { computed, inject, reactive, watch } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { RouterLink } from 'vue-router'
import type { Room } from '@/modules/rooms/models/room'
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
import { useVisualEffects } from '@/core/composables/useVisualEffects'
import { hasTension } from '@/modules/social/models/relationship'
import { useRelationshipStore } from '@/modules/social/stores/relationship'
import { useVaultStore } from '@/modules/vault/stores/vault'
import { isTapActivation, useDwellerTapMove } from '../composables/useDwellerTapMove'

import { vaultMotion } from '../composables/useDwellerTravel'

interface Props {
  room?: Pick<Room, 'name' | 'category' | 'ability'>
  residents?: DwellerShort[]
  roomId: string
}

const props = defineProps<Props>()

const emit = defineEmits<{
  dragStart: [dweller: DwellerShort]
  dragEnd: []
}>()

const roster = useVaultRoster()

const roomDwellers = computed(() =>
  orderRoomDwellers(
    (props.residents ?? roster.value).filter((dweller) => dweller.room_id === props.roomId)
  )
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

// The vault is adopted asynchronously, so retry the one-time load when its id lands.
watch(
  vaultId,
  (id) => {
    if (id) void relationshipStore.ensureVaultRelationships(id)
  },
  { immediate: true }
)

// Living vault prototype: each dweller drifts on its own rhythm, seeded from its id so a
// re-render never restarts or reshuffles the walk.
const motion = inject(vaultMotion, null)
const livingVault = motion?.enabled ?? useVisualEffects().livingVault
const showDoor = computed(
  () => livingVault.value && props.room?.name.trim().toLowerCase() === 'vault door'
)
const explorers = computed(() =>
  (props.residents ?? roster.value).filter((d) => d.status === 'exploring')
)
function activity(dweller: DwellerShort) {
  const room = props.room
  if (!room || !dweller.room_id || dweller.status === 'idle') return 'look'
  if (room.category === 'production') return room.ability === 'intelligence' ? 'bubble' : 'glint'
  if (room.category === 'training') return 'rep'
  if (room.category === 'capacity' && room.ability === 'charisma') return 'rest'
  return 'look'
}

function wanderStyle(id: string): Record<string, string> {
  let seed = 0
  for (const char of id) seed = (seed * 31 + char.charCodeAt(0)) >>> 0
  const span = 0.75 + (seed % 5) / 10
  const out = seed % 2 === 0 ? 1 : -1
  return {
    '--play': motion?.paused.value ? 'paused' : 'running',
    '--speed': String(motion?.speed.value ?? 1),
    '--wander-span': `${out * span}rem`,
    '--wander-face': String(out),
    '--wander-duration': `${9 + (seed % 7)}s`,
    '--wander-delay': `-${seed % 9}s`,
  }
}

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
  <div
    v-if="roomDwellers.length > 0 || showDoor"
    class="room-dwellers"
    :class="{ 'room-dwellers--living': livingVault, 'relative min-h-14': showDoor }"
  >
    <template v-if="showDoor">
      <div
        v-bind="{ 'data-vault-door': '' }"
        class="pointer-events-none absolute bottom-2 left-0 size-10 rounded-full bg-surface-sunken"
        aria-hidden="true"
      >
        <svg
          viewBox="0 0 40 40"
          class="size-full text-theme-primary"
          fill="var(--color-surface-sunken)"
          stroke="currentColor"
        >
          <g transform="translate(20 20)">
            <rect
              v-for="n in 6"
              :key="n"
              x="-3"
              y="-19"
              width="6"
              height="38"
              :transform="`rotate(${n * 30})`"
            />
            <circle r="16" />
            <circle r="12" />
            <path d="M-12 0H12M0 -12V12" />
            <circle r="5" />
          </g>
        </svg>
      </div>
      <!-- Returning explorers can be idle with no room to supply their portrait. -->
      <div
        v-for="d in explorers"
        :key="d.id"
        v-bind="{ 'data-explorer': d.id }"
        class="invisible absolute bottom-2 left-0 size-10"
        aria-hidden="true"
      >
        <DwellerPortrait
          :thumbnail-url="d.thumbnail_url"
          alt=""
          image-class="avatar-image"
          fallback-class="size-10 icon-primary"
        />
      </div>
    </template>
    <Tooltip v-for="dweller in roomDwellers" :key="dweller.id">
      <TooltipTrigger as-child>
        <div
          class="dweller-avatar"
          role="group"
          :style="livingVault ? wanderStyle(dweller.id) : undefined"
          v-bind="{
            'data-dweller-id': dweller.id,
            'data-activity': livingVault ? activity(dweller) : undefined,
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

/* Living vault prototype: walk out, pause, walk back, facing the way of travel. Individual
   translate/scale properties so the hover and selection transforms still compose. */
.room-dwellers--living .dweller-avatar {
  animation: dweller-wander calc(var(--wander-duration) / var(--speed)) ease-in-out
    calc(var(--wander-delay) / var(--speed)) infinite var(--play);
}

.room-dwellers--living .dweller-avatar::before,
.dweller-avatar.walking::before {
  content: '';
  position: absolute;
  inset: auto 10% 0;
  height: 6px;
  background: radial-gradient(ellipse, var(--color-surface-sunken), transparent 70%);
  pointer-events: none;
}

.room-dwellers--living .dweller-avatar > :first-child,
.dweller-avatar.walking > :first-child {
  transform-origin: center bottom;
}

.room-dwellers--living .dweller-avatar > :first-child {
  animation: dweller-face, dweller-stride;
  animation-duration: calc(var(--wander-duration) / var(--speed));
  animation-delay: calc(var(--wander-delay) / var(--speed));
  animation-iteration-count: infinite;
  animation-timing-function: linear;
  animation-play-state: var(--play);
}

.room-dwellers--living .dweller-avatar:is(:hover, :focus-visible),
.room-dwellers--living .dweller-avatar:is(:hover, :focus-visible) > :first-child {
  animation-play-state: paused;
}

/* Work between strides. Each avatar owns only one activity accent. */
.room-dwellers--living [data-activity]::after {
  position: absolute;
  top: 2px;
  right: 3px;
  pointer-events: none;
  color: var(--color-theme-primary);
  font: bold 13px/1 monospace;
  text-shadow: 0 0 4px currentColor;
  animation: glint calc(3.7s / var(--speed)) ease-in-out calc(var(--wander-delay) / var(--speed))
    infinite var(--play);
}
.room-dwellers--living [data-activity='glint']::after {
  content: '✦';
  color: var(--color-warning);
}
.room-dwellers--living [data-activity='bubble']::after {
  content: '';
  width: 7px;
  height: 7px;
  border: 1px solid currentColor;
  border-radius: 50%;
  box-shadow: 0 0 4px currentColor;
  animation-name: drift;
}
.room-dwellers--living [data-activity='rest']::after {
  content: 'z';
  animation-name: drift;
  animation-duration: calc(7s / var(--speed));
}
.room-dwellers--living [data-activity='rep'] > :first-child {
  animation-name: dweller-face, dweller-stride, reps;
}
.room-dwellers--living [data-activity='rest'] > :first-child {
  animation-name: dweller-face, dweller-stride, breathe;
  animation-composition: replace, replace, add;
  animation-duration:
    calc(var(--wander-duration) / var(--speed)), calc(var(--wander-duration) / var(--speed)),
    calc(4s / var(--speed));
}
.room-dwellers--living [data-activity='look'] > :first-child {
  animation-name: look, dweller-stride;
}
@keyframes glint {
  0%,
  65%,
  100% {
    opacity: 0;
    transform: scale(0.2) rotate(-40deg);
  }
  80% {
    opacity: 1;
    transform: scale(1.2) rotate(40deg);
  }
}
@keyframes drift {
  0%,
  60% {
    opacity: 0;
    transform: translateY(16px) scale(0.45);
  }
  75% {
    opacity: 1;
  }
  100% {
    opacity: 0;
    transform: translateY(-2px) scale(1.1);
  }
}
@keyframes reps {
  0%,
  5%,
  10%,
  15%,
  45%,
  50%,
  55%,
  60%,
  100% {
    translate: 0;
  }
  2.5%,
  7.5%,
  12.5%,
  47.5%,
  52.5%,
  57.5% {
    translate: 0 -5px;
  }
}
@keyframes breathe {
  0%,
  100% {
    scale: 1 1;
  }
  50% {
    scale: 1 0.94;
  }
}
@keyframes look {
  0%,
  6%,
  14%,
  50%,
  56%,
  59.9%,
  95%,
  100% {
    scale: var(--wander-face) 1;
  }
  7%,
  13%,
  51%,
  55%,
  60%,
  94% {
    scale: calc(-1 * var(--wander-face)) 1;
  }
}

/* One short stride in each direction, planted throughout both pauses. */
@keyframes dweller-stride {
  0%,
  15%,
  45%,
  60%,
  90%,
  100% {
    transform: none;
  }
  30% {
    transform: translateY(-3px) rotate(3deg);
  }
  75% {
    transform: translateY(-3px) rotate(-3deg);
  }
  43%,
  88% {
    transform: scale(1.04, 0.94);
  }
}

@keyframes dweller-wander {
  0%,
  15% {
    translate: 0;
  }
  45%,
  60% {
    translate: var(--wander-span) 0;
  }
  90%,
  100% {
    translate: 0;
  }
}

@keyframes dweller-face {
  0%,
  59.9% {
    scale: var(--wander-face) 1;
  }
  60%,
  89.9% {
    scale: calc(var(--wander-face) * -1) 1;
  }
  90%,
  100% {
    scale: var(--wander-face) 1;
  }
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
