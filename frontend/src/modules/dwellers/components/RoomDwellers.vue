<script setup lang="ts">
import { computed, inject, onScopeDispose, reactive, ref, watch } from 'vue'
import { Icon } from '@iconify/vue/offline'
import { RouterLink } from 'vue-router'
import type { Room } from '@/modules/rooms/models/room'
import type { DwellerShort } from '../models/dweller'
import {
  canDepartToWasteland,
  getAbilityConfig,
  getDwellerDisplayName,
  getDwellerFigureScale,
  isApprentice,
  orderRoomDwellers,
} from '../models/dweller'
import RoomIncidentLife from './RoomIncidentLife.vue'
import { entrySide, type RoomAftermath, type RoomIncident } from '../models/roomIncident'
import VaultDoor from './VaultDoor.vue'
import DwellerPortrait from './DwellerPortrait.vue'
import VaultActor from './VaultActor.vue'
import { vaultPet } from '@/modules/pets/models/pet'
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
  incident?: RoomIncident | null
  aftermath?: RoomAftermath | null
  roomX?: number
  shaftX?: number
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
const scene = computed(() => (livingVault.value ? props.incident : null))
const side = computed(() => entrySide(props.roomX ?? 0, props.shaftX))
// Residents of the incident room drop their work and hold the line, facing the way the threat came in.
const fighting = computed(
  () =>
    scene.value?.room_id === props.roomId &&
    (scene.value.status === 'active' || scene.value.status === 'spreading')
)
const threatFace = computed(() => (side.value === 'left' ? -1 : 1))
// A finished incident gets a short beat, a cheer or a slump; its loot glints until collected.
const outcome = ref<'victory' | 'defeat' | null>(null)
let outcomeTimer: ReturnType<typeof setTimeout> | undefined
watch(
  () => (livingVault.value ? props.aftermath?.incidentId : undefined),
  (incidentId) => {
    const ended = props.aftermath?.outcome
    if (!incidentId || (ended !== 'victory' && ended !== 'defeat')) return
    clearTimeout(outcomeTimer)
    outcome.value = ended
    outcomeTimer = setTimeout(() => (outcome.value = null), 1600)
  }
)
onScopeDispose(() => clearTimeout(outcomeTimer))
const lootWaiting = computed(() => livingVault.value && !!props.aftermath?.unclaimed.length)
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

function wanderStyle(dweller: DwellerShort): Record<string, string> {
  const { id } = dweller
  let seed = 0
  for (const char of id) seed = (seed * 31 + char.charCodeAt(0)) >>> 0
  const span = 0.75 + (seed % 5) / 10
  const out = seed % 2 === 0 ? 1 : -1
  return {
    '--occupants': String(roomDwellers.value.length),
    '--figure-scale': String(getDwellerFigureScale(dweller)),
    '--play': motion?.paused.value ? 'paused' : 'running',
    '--speed': String(motion?.speed.value ?? 1),
    '--wander-span': `calc(${out} * min(var(--wander-limit, 3cqw), ${span}rem))`,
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
  <component
    v-if="roomDwellers.length > 0 || showDoor || scene || lootWaiting"
    :is="showDoor ? VaultDoor : 'div'"
    v-bind="showDoor ? { explorers } : {}"
    class="room-dwellers"
    :class="{ 'room-dwellers--living': livingVault }"
    :data-scene="fighting ? 'fight' : (outcome ?? undefined)"
    :style="fighting ? { '--threat-face': threatFace } : undefined"
  >
    <span v-if="lootWaiting" class="loot-glint" aria-hidden="true">✦</span>
    <RoomIncidentLife
      v-if="scene"
      :key="scene.id"
      :incident="scene"
      :side="side"
      :nearby="scene.room_id !== roomId"
    />
    <Tooltip v-for="dweller in roomDwellers" :key="dweller.id">
      <TooltipTrigger as-child>
        <div
          class="dweller-avatar"
          role="group"
          :style="livingVault ? wanderStyle(dweller) : undefined"
          v-bind="{
            'data-dweller-id': dweller.id,
            'data-activity': livingVault && !fighting ? activity(dweller) : undefined,
            'data-onboarding': canDepartToWasteland(dweller) ? 'dweller-drag-source' : undefined,
          }"
          :class="{
            'dweller-avatar--figure': livingVault,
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
          <slot name="figure" :dweller="dweller" :fighting="fighting" :living="livingVault">
            <template
              v-if="
                livingVault &&
                dweller.rarity === 'legendary' &&
                ['adult', 'elder'].includes(dweller.age_group)
              "
            >
              <VaultActor
                :model="getDwellerDisplayName(dweller).trim().toLowerCase()"
                :fighting="fighting"
              >
                <DwellerPortrait
                  :thumbnail-url="dweller.thumbnail_url"
                  :alt="getDwellerDisplayName(dweller)"
                  :full-figure="livingVault"
                  image-class="size-full"
                  fallback-class="h-10 w-10 icon-primary"
                />
              </VaultActor>
            </template>
            <DwellerPortrait
              v-else
              :thumbnail-url="dweller.thumbnail_url"
              :alt="getDwellerDisplayName(dweller)"
              :full-figure="livingVault"
              :image-class="livingVault ? 'size-full' : 'avatar-image'"
              fallback-class="h-10 w-10 icon-primary"
            />
          </slot>
          <div class="dweller-level">{{ dweller.level }}</div>
          <span v-if="isApprentice(dweller)" class="apprentice-badge" aria-hidden="true">
            <Icon icon="mdi:school-outline" />
          </span>
          <slot
            v-if="dweller.pet"
            name="pet"
            :pet="dweller.pet"
            :fighting="fighting"
            :living="livingVault"
          >
            <template v-if="livingVault && vaultPet(dweller.pet)">
              <VaultActor :model="vaultPet(dweller.pet)" :fighting="fighting">
                <span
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
              </VaultActor>
            </template>
            <span
              v-else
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
          </slot>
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
  </component>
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

/* The grid and lab both position this band against the room interior.
   Leave space for the head tilt, focus ring and the floor shadow. */
.room-dwellers--living {
  position: absolute;
  inset: auto 0 0;
  z-index: 3;
  --adult-height: 65%;
  height: 100%;
  margin: 0;
  align-items: flex-end;
  padding: 0 4px;
  pointer-events: none;
  gap: 2px;
  scrollbar-width: none;
}

.room-dwellers--living .tension-chip {
  pointer-events: auto;
}
.dweller-avatar.dweller-avatar--figure {
  flex: none;
  /* Fit even a row of tall behemoths (1.3 × 1.04) at a 1:2 aspect ratio.
     Share one baseline height across all occupants to preserve proportions. */
  --fitted-height: min(var(--adult-height), calc((100cqw - 8px) * 1.45 / var(--occupants)));
  height: calc(var(--fitted-height) * var(--figure-scale));
  margin-bottom: 5px;
  pointer-events: auto;
  width: auto;
  min-width: 0;
  max-width: none;
  aspect-ratio: 1 / 2;
  border: 0;
  overflow: visible;
  transform-origin: center bottom;
}

.dweller-avatar--figure:not(:hover, :focus-visible, .dweller-avatar--selected) {
  box-shadow: none;
}

/* One place for every body and room width: centred on the feet, resting on the floor line. */
.dweller-avatar--figure .dweller-level {
  right: 50%;
  bottom: -5px;
  translate: 50% 0;
  padding: 1px 3px;
  border-radius: 3px;
}

.dweller-avatar--figure .apprentice-badge {
  right: -5px;
}
.dweller-avatar--figure .dweller-pet {
  left: -5px;
}
.dweller-avatar--figure > .portrait-fallback {
  height: 100%;
  align-items: flex-end;
}

@container (max-width: 190px) {
  .room-dwellers--living {
    gap: 0;
  }
  .dweller-avatar.dweller-avatar--figure {
    --wander-limit: 1.5px;
  }
  .dweller-avatar--figure .dweller-level {
    font-size: 9px;
    padding: 1px;
  }
}

/* Living vault: walk out, pause, walk back, facing the way of travel. Individual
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
  animation-timing-function: steps(1, end), linear, linear;
  animation-play-state: var(--play);
}

.room-dwellers--living .dweller-avatar:is(:hover, :focus-visible),
.room-dwellers--living .dweller-avatar:is(:hover, :focus-visible) > :first-child {
  animation-play-state: paused;
}

.room-dwellers--living .dweller-avatar.arriving {
  animation-play-state: paused;
}

/* Work between strides. Each avatar owns only one activity accent. */
.room-dwellers--living [data-activity]::after {
  position: absolute;
  top: 22%;
  right: -4px;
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
  animation-composition: replace, replace, add;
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

.room-dwellers--living:not([data-scene]) .dweller-avatar :deep(canvas),
.room-dwellers--living .dweller-avatar :deep(canvas[data-pet]) {
  animation: dweller-face calc(var(--wander-duration) / var(--speed)) steps(1, end)
    calc(var(--wander-delay) / var(--speed)) infinite var(--play);
}
.room-dwellers--living .dweller-avatar:is(:hover, :focus-visible) :deep(canvas) {
  animation-play-state: paused;
}
.room-dwellers[data-scene='fight'] .dweller-avatar :deep(canvas) {
  scale: var(--threat-face) 1;
  animation: none;
}

/* Incident: hold ground facing the threat, lean into the fight and take hits. */
.room-dwellers[data-scene='fight'] .dweller-avatar {
  z-index: 1;
  animation: none;
}
.room-dwellers[data-scene='fight'] .dweller-avatar > :first-child {
  scale: var(--threat-face) 1;
  animation: brace calc(1.1s / var(--speed)) ease-in-out calc(var(--wander-delay) / 9) infinite
    var(--play);
}
.room-dwellers[data-scene='victory'] .dweller-avatar > :first-child {
  animation: cheer calc(0.4s / var(--speed)) ease-out 3 var(--play);
}
.room-dwellers[data-scene='defeat'] .dweller-avatar > :first-child {
  animation: slump calc(1.6s / var(--speed)) ease-out both var(--play);
}
.loot-glint {
  position: absolute;
  right: 12%;
  bottom: 8px;
  z-index: 2;
  color: var(--color-caps);
  font: bold 16px/1 monospace;
  text-shadow: 0 0 6px currentColor;
  pointer-events: none;
  animation: glint calc(1.8s / var(--speed)) ease-in-out infinite var(--play);
}
@keyframes brace {
  0%,
  100% {
    rotate: 0deg;
    filter: none;
  }
  40% {
    rotate: calc(var(--threat-face) * 7deg);
  }
  70% {
    filter: brightness(1.8);
  }
  74% {
    filter: none;
  }
}
@keyframes cheer {
  50% {
    translate: 0 -10px;
  }
}
@keyframes slump {
  40%,
  80% {
    rotate: -6deg;
    translate: 0 3px;
    filter: grayscale(0.7);
  }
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
    scale: 1;
  }
  2.5%,
  7.5%,
  12.5%,
  47.5%,
  52.5%,
  57.5% {
    scale: 1.04 0.89;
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

.room-dwellers--living .dweller-avatar.landed::after {
  content: '';
  inset: auto auto 1px 42%;
  width: 6px;
  height: 5px;
  border: 0;
  border-radius: 50%;
  color: var(--color-theme-primary);
  background: currentColor;
  box-shadow:
    -6px -1px 2px currentColor,
    6px -2px 2px currentColor;
  animation: dust calc(0.36s / var(--speed)) ease-out both var(--play);
}
@keyframes dust {
  0% {
    opacity: 0;
    transform: scale(0.3);
  }
  25% {
    opacity: 0.8;
  }
  100% {
    opacity: 0;
    transform: translateY(-6px) scale(2.2, 1.4);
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
    transform: rotate(3deg) scaleY(1.02);
  }
  75% {
    transform: rotate(-3deg) scaleY(1.02);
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
