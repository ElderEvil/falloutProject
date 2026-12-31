<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useElementSize, usePreferredReducedMotion } from '@vueuse/core'
import { Icon } from '@iconify/vue/offline'
import IncidentWeaponEffect from './IncidentWeaponEffect.vue'
import IncidentCare from './IncidentCare.vue'
import { Progress } from '@/core/components/ui/progress'
import DwellerNameBadge from '@/modules/dwellers/components/DwellerNameBadge.vue'
import DwellerPortrait from '@/modules/dwellers/components/DwellerPortrait.vue'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'
import {
  getDwellerDisplayName,
  getDwellerPortraitScale,
  getEffectiveMaxHealth,
  isMature,
} from '@/modules/dwellers/models/dweller'
import {
  getIncidentParticipants,
  getIncidentIcon,
  type Incident,
  type IncidentTeamMember,
  type IncidentParticipant,
} from '@/modules/combat/models/incident'
import {
  creatureSeed,
  getCreatureImagePath,
  getCreatureModelSizeClass,
  getCreatureRigKey,
  invaderLookFor,
  RAIDER_WEAPONS,
  raiderLookFor,
  raiderWeaponKind,
} from '@/core/utils/creatureAssets'
import { getStaticImageUrl } from '@/core/utils/image'
import { humanizePreserveCase } from '@/core/utils/format'
import { useCombatPulse } from '../composables/useCombatPulse'
import { useFallbackImage } from '../composables/useFallbackImage'
import { useCombatPlayback } from '@/modules/combat/composables/useCombatPlayback'
import { combatShifts, type Fighter } from '@/modules/combat/models/formation'
import CombatantMotion from '@/modules/combat/components/CombatantMotion.vue'
import CombatPet from '@/modules/combat/components/CombatPet.vue'
import { invaderKeys } from '@/modules/dwellers/models/roomIncident'
import { incidentPanicClip, isIncidentPanicClip } from '@/modules/dwellers/models/roomMotion'
import OpenDwellerButton from './OpenDwellerButton.vue'
import VaultActor from '@/modules/dwellers/components/VaultActor.vue'
import { dwellerRigModel } from '@/modules/dwellers/models/dwellerRig'
import {
  approachMs,
  combatActorClip,
  combatSex,
  combatSoundCues,
  creatureCombatClip,
  isMeleeEffect,
  type PlayingCombatAction,
  windupMs,
  impactMs,
  raiderCombatClip,
  roomWeapon,
} from '@/modules/combat/models/playback'
import type { StudyWeapon } from '@fallout/rigby2d/weapons'
import CombatDamageNumbers from '@/modules/combat/components/CombatDamageNumbers.vue'
import { useSound } from '@/core/composables/useSound'

const props = defineProps<{
  incident: Incident
  dwellers: DwellerShort[]
  roomImageUrl?: string | null
  fallbackImageUrl?: string | null
  team?: IncidentTeamMember[]
  careVaultId?: string
  showEnding?: boolean
  /** The wall the attackers came through. Everything below is laid out for the right and mirrored. */
  threatSide?: 'left' | 'right'
}>()
const emit = defineEmits<{ playbackComplete: [incidentId: string]; viewDweller: [id: string] }>()
const { playSound } = useSound()
const motion = usePreferredReducedMotion()
const mirrored = computed(() => props.threatSide === 'left')
const facing = computed(() =>
  mirrored.value
    ? ({ defender: 'left', threat: 'right' } as const)
    : ({ defender: 'right', threat: 'left' } as const)
)
const playback = useCombatPlayback(
  () => {
    return {
      key: `${props.incident.vault_id}:${props.incident.id}:${props.incident.room_id}`,
      health: Object.fromEntries(props.dwellers.map((dweller) => [dweller.id, dweller.health])),
      events: props.incident.events,
    }
  },
  undefined,
  (id) =>
    motion.value === 'reduce' || props.incident.type === 'fire'
      ? undefined
      : props.dwellers.find((d) => d.id === id)?.pet,
  {
    play: (sound) => playSound(sound, 'sfx'),
    cues: (event) => {
      const active = activeAction.value ?? event
      const action = active.action
      if (action.actor_id === 'threat') {
        if (armedRaid.value) {
          const weapon = raiderWeapon.value as StudyWeapon | undefined
          const clip = raiderWeapon.value
            ? raiderCombatClip(active, 'prepare', 'threat', raiderWeapon.value)
            : undefined
          return combatSoundCues(active, { weapon, clip })
        }
        return combatSoundCues(active, { creature: creatureRigKey.value })
      }
      const dweller = props.dwellers.find((entry) => entry.id === action.actor_id)
      return combatSoundCues(active, {
        weapon: dweller ? roomWeapon(dweller) : undefined,
        sex: combatSex(dweller?.gender),
      })
    },
  }
)
const structured = computed(() => props.incident.events.some((event) => event.action))
// Raider events use a shared "shot" even when only a melee raider remains.
const raiderWeapon = computed(() => {
  const raider = raiders.value[actingRaider.value]
  return armedRaid.value && raider ? RAIDER_WEAPONS[raider.look.variant] : undefined
})
const raiderEffects = {
  bat: 'strike',
  sword: 'sweep',
  cleaver: 'sweep',
  pipe: 'thrust',
  shotgun: 'burst',
  rifle: 'shot',
  institutePistol: 'pulse',
  laserRifle: 'beam',
} as const
const activeAction = computed<PlayingCombatAction | null>(() => {
  const event = playback.active.value
  if (event?.action.actor_id !== 'threat' || event.action.effect !== 'shot' || !raiderWeapon.value)
    return event
  return { ...event, action: { ...event.action, effect: raiderEffects[raiderWeapon.value] } }
})
const combatPhase = playback.phase
const damageNumbers = playback.damageNumbers
const isAttacking = (id: string) => activeAction.value?.action.actor_id === id
const lanes = ref<HTMLElement>()
const exchange = shallowRef<{ actor: HTMLElement; target: HTMLElement }>()
const firingWeapon = computed(() => {
  const id = activeAction.value?.action.actor_id
  if (id === 'threat') return raiderWeapon.value
  const dweller = props.dwellers.find((d) => d.id === id)
  return dweller && roomWeapon(dweller)
})
const threatNumbers = computed(() => damageNumbers.value.filter((n) => n.fighterId === 'threat'))

const displayedHealth = (dweller: DwellerShort) =>
  playback.health.value[dweller.id] ?? dweller.health
const displayedProgress = shallowRef(props.incident.progress)
const lastStanding = ref(0)
watch(
  () => [props.incident.progress, playback.isPlaying.value] as const,
  ([progress, playing]) => {
    if (playing) return
    if (props.showEnding && props.incident.status === 'resolved')
      lastStanding.value = remainingEnemies.value
    displayedProgress.value = progress
  }
)
watch(
  () => [props.incident.status, playback.isPlaying.value, props.showEnding] as const,
  ([status, playing, showEnding], _, cleanup) => {
    if (playing || !['resolved', 'failed'].includes(status)) return
    const complete = () => emit('playbackComplete', props.incident.id)
    if (!showEnding) return complete()
    const timer = setTimeout(complete, 750)
    cleanup(() => clearTimeout(timer))
  },
  { immediate: true }
)

const { url: sceneImageUrl, onError: imageFailed } = useFallbackImage(() => [
  props.roomImageUrl,
  props.fallbackImageUrl,
])

const currentResponders = computed(() =>
  getIncidentParticipants(props.incident.room_id, props.dwellers, props.team)
)
const previousResponders = shallowRef<IncidentParticipant[]>([])
watch(
  () => props.incident.id,
  () => {
    previousResponders.value = []
  }
)
const responders = computed(() => {
  const current = currentResponders.value
  if (!playback.isPlaying.value) return current
  const currentIds = new Set(current.map((responder) => responder.id))
  const finishing = ['resolved', 'failed'].includes(props.incident.status)
  return [
    ...current,
    ...previousResponders.value.filter(
      (responder) =>
        !currentIds.has(responder.id) &&
        (finishing ||
          isAttacking(responder.id) ||
          activeAction.value?.action.targets.some((target) => target.target_id === responder.id))
    ),
  ]
})
watch(
  currentResponders,
  (current) => {
    const currentIds = new Set(current.map((responder) => responder.id))
    const retained = previousResponders.value.filter((responder) => !currentIds.has(responder.id))
    previousResponders.value = [...current, ...retained].map((responder) => ({
      ...responder,
      dweller: responder.dweller ? { ...responder.dweller } : undefined,
    }))
  },
  { immediate: true }
)
const healthCeiling = (dweller: DwellerShort) =>
  Math.max(
    1,
    dweller.effective_max_health ?? getEffectiveMaxHealth(dweller.radiation, dweller.max_health)
  )
const remainingEnemies = computed(() =>
  Math.max(0, displayedProgress.value.target - displayedProgress.value.current)
)
const progressPercent = computed(() =>
  displayedProgress.value.target > 0
    ? Math.min(
        100,
        Math.max(0, (displayedProgress.value.current / displayedProgress.value.target) * 100)
      )
    : 0
)
const creatureKey = computed(() => invaderKeys[props.incident.type])
// People with weapons attack as a line-up of rigs; creatures as one threat.
const armedRaid = computed(() => creatureKey.value === 'raider' || creatureKey.value === 'synth')
const creatureRigKey = computed(() =>
  creatureKey.value ? getCreatureRigKey(creatureKey.value) : undefined
)
const { url: creatureImage, onError: creatureFailed } = useFallbackImage(() => [
  getStaticImageUrl(getCreatureImagePath(creatureKey.value ?? '', creatureSeed(props.incident.id))),
])
const creatureName = computed(() =>
  humanizePreserveCase((creatureKey.value ?? 'Raider').replaceAll('-', '_'))
)
// Keep a stable front line as reserves run out. The journal has one shared
// threat, so only one raider plays each strike or reaction.
const raiderSlots = [0, 1, 2].map((offset) => {
  const seed = computed(() => creatureSeed(props.incident.id) + offset)
  const { url, onError } = useFallbackImage(() => [
    getStaticImageUrl(getCreatureImagePath(creatureKey.value ?? 'raider', seed.value)),
  ])
  return computed(() => {
    const look = invaderLookFor(creatureKey.value, seed.value) ?? raiderLookFor(seed.value)
    const ranged = raiderWeaponKind(look.variant) !== 'melee'
    return { slot: offset, look, ranged, image: url.value, onError }
  })
})
const raiders = computed(() => {
  const count = Math.min(raiderSlots.length, displayedProgress.value.target)
  return raiderSlots
    .slice(0, count)
    .map((slot) => slot.value)
    .sort((a, b) => Number(a.ranged) - Number(b.ranged))
    .slice(Math.max(0, count - (lastStanding.value || remainingEnemies.value)))
})
const actingRaider = computed(() => {
  const event = playback.active.value
  if (event?.action.actor_id !== 'threat') return 0
  const shooters = raiders.value.filter((member) => member.ranged)
  if (event.action.effect !== 'shot' || !shooters.length) return 0
  return (
    raiders.value.length - shooters.length + (Math.abs(creatureSeed(event.id)) % shooters.length)
  )
})
// A round is a `turn` line followed by one `hit` line per attack, so the scene
// sums the whole round instead of reading a single aggregate event.
const latestTurnIndex = computed(() => {
  const events = props.incident.events
  for (let index = events.length - 1; index >= 0; index -= 1) {
    if (events[index].kind === 'turn' || events[index].kind === 'round') return index
  }
  return -1
})
const roundEvents = computed(() => {
  if (latestTurnIndex.value >= 0) return props.incident.events.slice(latestTurnIndex.value)
  const latest = [...props.incident.events].reverse().find((event) => event.data !== null)
  return latest ? [latest] : []
})
const roundKey = computed(() => roundEvents.value[0]?.id ?? null)
const roundTotal = (key: string) =>
  roundEvents.value.reduce((total, event) => total + Number(event.data?.[key] ?? 0), 0)
const dwellerDamage = computed(() => roundTotal('damage_to_dwellers'))
const threatDamage = computed(() => roundTotal('damage_to_threat'))
const containmentGain = computed(() => Math.round(roundTotal('amount') * 100))

const combatPulse = useCombatPulse(computed(() => roundKey.value))
const responderMotion = computed(() => ({
  'combat-impact': !structured.value && combatPulse.value && dwellerDamage.value > 0,
  [`combat-lunge-${facing.value.defender}`]:
    !structured.value && combatPulse.value && dwellerDamage.value <= 0 && threatDamage.value > 0,
}))
const threatMotion = computed(() => ({
  'combat-impact':
    !structured.value && combatPulse.value && (threatDamage.value > 0 || containmentGain.value > 0),
  [`combat-lunge-${facing.value.threat}`]:
    !structured.value &&
    combatPulse.value &&
    threatDamage.value <= 0 &&
    containmentGain.value <= 0 &&
    dwellerDamage.value > 0,
}))
// Fire is environmental: it gets the flicker, never a fighter's lunge/shadow.
const isFire = computed(() => props.incident.type === 'fire')

const fireFlames = ['hazard-flame--side', 'hazard-flame--main', 'hazard-flame--tail'] as const
// Responders shrink to share the scene lane at any roster size; the lane never
// becomes a scroll container (a scrollbar beside the fighters read as a bug).
// Past this cap the row stops shrinking: the scene keeps readable sprites and
// the extra defenders stay in the fight (and the header count), shown as a
// compact +N chip instead of cards too small to read.
const MAX_VISIBLE_RESPONDERS = 6
type SceneResident = Pick<IncidentParticipant, 'id' | 'name' | 'dweller'> & { evacuee?: boolean }
const visibleResidents = computed(() => {
  // Reserve lanes for responders before showing anyone fleeing the room.
  const visible: SceneResident[] = responders.value.slice(0, MAX_VISIBLE_RESPONDERS)
  for (const dweller of props.dwellers) {
    if (visible.length === MAX_VISIBLE_RESPONDERS) break
    if (
      dweller.room_id === props.incident.room_id &&
      !isMature(dweller) &&
      dweller.health > 0 &&
      dweller.status !== 'dead'
    ) {
      visible.push({ id: dweller.id, name: getDwellerDisplayName(dweller), dweller, evacuee: true })
    }
  }
  return visible
})
// Remember reach rather than pixels. Rebuild from the untransformed slots
// when the room resizes, the front raider falls or a new turn starts.
const { width: laneWidth, height: laneHeight } = useElementSize(lanes)
const engaged = new Map<string, number>()
const assisting = new Set<string>()
const shifts = new Map<string, number>()
const petSpacing = (id: string, width: number) =>
  width * 0.46 + Math.max(0, [...assisting].indexOf(id)) * width * 0.55
const formation = computed(() => visibleResidents.value.map((r) => r.id).join(','))
const fightKey = computed(() => `${props.incident.id}:${props.incident.room_id}`)
const finished = computed(
  () => !playback.isPlaying.value && ['resolved', 'failed'].includes(props.incident.status)
)
const creatureThreatClip = computed(() =>
  creatureCombatClip(creatureRigKey.value, activeAction.value, combatPhase.value, 'threat', {
    dead: finished.value && props.incident.status === 'resolved',
    seed: creatureSeed(props.incident.id),
    facing: facing.value.threat,
  })
)
// A resize must not restart an incoming lunge after its impact timer is set.
// Read the new dimensions as soon as this turn ends.
const incomingMelee = computed(() => {
  const action = activeAction.value?.action
  return action?.actor_id === 'threat' && isMeleeEffect(action.effect)
})
watch(
  [
    playback.active,
    motion,
    fightKey,
    finished,
    () => (incomingMelee.value ? null : laneWidth.value),
    () => (incomingMelee.value ? null : laneHeight.value),
    remainingEnemies,
    formation,
    mirrored,
  ],
  ([, preference, key, done], previous, cleanup) => {
    const event = activeAction.value
    exchange.value = undefined
    const row = lanes.value
    if (preference === 'reduce' || done || key !== previous[2]) {
      engaged.clear()
      assisting.clear()
      shifts.clear()
    }
    if (!row || done) return
    const opponents = row.querySelectorAll<HTMLElement>('.threat-row > .combatant-motion')
    const front = opponents[0]
    if (!front) return
    const actors = new Map(
      Array.from(
        row.querySelectorAll<HTMLElement>('.incident-actor[data-defender]'),
        (el) => [el.dataset.defender!, el] as const
      )
    )
    for (const id of engaged.keys()) if (!actors.has(id)) engaged.delete(id)
    for (const id of assisting) if (!actors.has(id)) assisting.delete(id)
    for (const id of shifts.keys()) if (!actors.has(id)) shifts.delete(id)
    const held: Animation[] = []
    cleanup(() => held.forEach((animation) => animation.cancel()))
    // Distances grow toward the threat; `sign` turns them back into screen pixels.
    const sign = mirrored.value ? -1 : 1
    const center = (rect: DOMRect) => sign * (rect.left + rect.width / 2)
    const lane = row.getBoundingClientRect()
    const target = front.getBoundingClientRect()
    const enemy = event?.action.actor_id === 'threat'
    const id = (enemy ? event?.action.targets[0]?.target_id : event?.action.actor_id) ?? ''
    const effect = event?.action.effect
    const defender = actors.get(id)
    const opponent = opponents[actingRaider.value]
    const moving = !!event && !event.accelerated && preference !== 'reduce'
    const reach = effect === 'punch' ? 0.44 : 0.58
    const melee = !!effect && isMeleeEffect(effect)
    const joins = moving && !enemy && !!defender && melee && !engaged.has(id)
    if (joins) engaged.set(id, reach)
    // Measure everyone at home before moving anyone.
    const homes = new Map<string, DOMRect>()
    const petHomes = new Map<string, DOMRect>()
    for (const [key, el] of actors) {
      homes.set(key, el.getBoundingClientRect())
      const pet = el.querySelector('.combat-pet')
      if (pet) petHomes.set(key, pet.getBoundingClientRect())
    }
    const fighter = (key: string): Fighter => {
      const rect = homes.get(key)!
      return { id: key, home: center(rect), height: rect.height, reach: engaged.get(key) }
    }
    const next = combatShifts(
      [...engaged.keys()].map(fighter),
      [...actors.keys()].filter((key) => !engaged.has(key)).map(fighter),
      center(target),
      mirrored.value ? -lane.right : lane.left
    )
    const shiftOf = (key: string) => next.get(key) ?? 0
    const petHolds = new Map<string, number>()
    for (const key of assisting) {
      const home = petHomes.get(key)
      if (!home) continue
      const travel = center(target) - center(home) - shiftOf(key) - petSpacing(key, home.width)
      petHolds.set(key, travel)
      held.push(
        actors
          .get(key)!
          .querySelector<HTMLElement>('.combat-pet')!
          .animate([{ transform: `translateX(${sign * travel}px)` }], { duration: 0, fill: 'both' })
      )
    }
    const step = (key: string, duration: number, name = '') => {
      const from = shifts.get(key) ?? 0
      const to = shiftOf(key)
      shifts.set(key, to)
      if (!from && !to) return
      held.push(
        actors
          .get(key)!
          .parentElement!.animate(
            [{ translate: `${sign * from}px 0` }, { translate: `${sign * to}px 0` }],
            {
              id: name,
              duration: from === to || preference === 'reduce' ? 0 : duration,
              fill: 'both',
            }
          )
      )
    }
    for (const key of actors.keys()) if (!joins || key !== id) step(key, 200)
    if (!event || !defender || !opponent) return
    const actor = enemy ? opponent : defender
    exchange.value = { actor, target: enemy ? defender : opponent }
    if (!moving) return
    const a = homes.get(id)!
    const b = opponent.getBoundingClientRect()
    if (!a.height || !b.height) return
    const gap = center(b) - center(a) - shiftOf(id)
    const windup = windupMs(event)
    const duration = windup + impactMs(event)
    const contact = windup / duration
    const distance = joins
      ? shiftOf(id) - (shifts.get(id) ?? 0)
      : enemy && melee
        ? Math.max(0, gap - a.height * reach)
        : 0
    let run = approachMs(distance, a.height, windup)
    const pet = !enemy && defender.querySelector<HTMLElement>('.combat-pet[data-species]')
    if (pet && gap > 0 && event.action.targets[0]?.damage > 0) {
      const home = petHomes.get(id)!
      const drone = pet.dataset.species === 'drone'
      const strike = event.petAttack
      // A pet that already closed in only covers what is left of the way.
      const gapToPet = center(b) - center(home) - shiftOf(id) - (petHolds.get(id) ?? 0)
      const travel = drone
        ? a.height * 0.57
        : gapToPet - (strike ? home.width * strike.reach + b.height * 0.09 : home.width / 2)
      if (!drone) assisting.add(id)
      const settle = drone ? 0 : gapToPet - petSpacing(id, home.width)
      // Travel in world coordinates. The pet inherits the owner's advance.
      run = Math.max(run, approachMs(distance + settle, a.height, windup))
      const ready = `translateX(${sign * settle}px)`
      if (run && settle)
        held.push(
          pet.animate([{ transform: 'none' }, { transform: ready }], {
            id: 'combat-run',
            duration: run,
            fill: 'both',
            composite: 'add',
          })
        )
      // The strike is local once the approach has already moved the pet.
      const origin = run ? settle : 0
      const hit = `translate(${sign * (travel - origin)}px,${strike ? 0 : -a.height * 0.072}px)`
      held.push(
        pet.animate(
          [
            { transform: 'none' },
            { transform: hit, offset: contact },
            { transform: hit, offset: contact + 0.14, easing: 'ease-in-out' },
            { transform: run ? 'none' : ready },
          ],
          { duration, delay: run, fill: 'both', composite: 'add' }
        )
      )
    }
    if (run) event.startRun?.(run)
    const arrival = run || windup
    if (joins) return step(id, arrival, run ? 'combat-run' : 'combat-step')
    if (!distance) return
    const translate = `${-sign * distance}px 0`
    const total = arrival + (run ? windup : 0) + impactMs(event)
    held.push(
      actor.animate(
        [
          { translate: 'none' },
          { translate, offset: arrival / total },
          { translate, offset: 1 - (impactMs(event) * 0.65) / total },
          { translate: 'none' },
        ],
        { id: run ? 'combat-run' : 'combat-step', duration: total, fill: 'both' }
      )
    )
  },
  { flush: 'post' }
)

// Shots pass behind everyone they are not meant for, so a teammate never looks hit.
const isBystander = (id: string) => {
  const action = exchange.value && activeAction.value?.action
  return !!action && action.actor_id !== id && !action.targets.some((t) => t.target_id === id)
}
const hiddenResponders = computed(() => responders.value.slice(MAX_VISIBLE_RESPONDERS))
const hiddenNames = computed(() => hiddenResponders.value.map((responder) => responder.name))
const isCompact = computed(() => visibleResidents.value.length > 3)
const responderSizeClass = computed(() => {
  const count = visibleResidents.value.length
  if (count === 3) return 'responder-cell--3'
  return count > 3 ? 'responder-cell--4' : ''
})
// The portrait frame keeps the room's 2:3 body ratio and body-size scale, so a
// super mutant reads larger and a figure never floats above the lane floor when
// the cell gets narrow. The frame owns the geometry; the artwork fills it.
const actorStyle = (responder: SceneResident) => ({
  '--dweller-body-scale': String(
    responder.dweller ? getDwellerPortraitScale(responder.dweller) : 1
  ),
})
function responderClip(responder: SceneResident) {
  if (responder.dweller && displayedHealth(responder.dweller) <= 0) return 'deathWasteland'
  if (props.showEnding && finished.value && props.incident.status === 'failed') return 'defeat'
  const panic = incidentPanicClip(responder.dweller)
  if (isFire.value) return panic ?? 'incidentExtinguish'
  if (panic === 'incidentChildRun') return panic
  const clip = combatActorClip(
    activeAction.value,
    combatPhase.value,
    responder.id,
    false,
    responder.dweller ? roomWeapon(responder.dweller) : undefined
  )
  if (panic && clip === 'idle') return panic
  return clip
}
function responderWeapon(responder: SceneResident) {
  if (isFire.value || !responder.dweller || !dwellerRigModel(responder.dweller)) return undefined
  const clip = responderClip(responder)
  if (isIncidentPanicClip(clip) || clip === 'deathWasteland') return undefined
  return roomWeapon(responder.dweller)
}
</script>

<template>
  <section
    class="incident-scene relative isolate aspect-[5/2] min-h-80 w-full min-w-0 overflow-hidden rounded-lg border border-theme-primary/30 bg-surface-sunken"
    :class="{ 'is-compact': isCompact, 'is-raid': armedRaid, 'is-mirrored': mirrored }"
    v-bind="{ 'data-incident-scene-id': incident.id }"
    aria-label="Incident live status"
  >
    <img
      v-if="sceneImageUrl"
      :src="sceneImageUrl"
      class="scene-backdrop absolute inset-0 size-full object-cover"
      alt=""
      aria-hidden="true"
      @error="imageFailed"
    />
    <div
      class="pointer-events-none absolute inset-0 bg-linear-to-t from-black/70 via-transparent to-black/30"
      aria-hidden="true"
    />
    <div
      class="absolute inset-x-0 top-0 z-20 flex items-center justify-between gap-3 bg-black/75 px-3 py-2 text-xs font-semibold text-theme-primary"
      :class="{ 'flex-row-reverse': mirrored }"
    >
      <span class="shrink-0">RESPONDERS · {{ responders.length }}</span>
      <span v-if="incident.room_name" class="hidden truncate font-normal sm:block">{{
        incident.room_name
      }}</span>
      <span>{{ incident.objective === 'defeat' ? 'THREAT' : 'ROOM HAZARD' }}</span>
    </div>

    <div
      ref="lanes"
      class="scene-lanes absolute inset-x-0 top-12 bottom-16 grid items-end gap-5 overflow-x-clip px-3 sm:gap-10 sm:px-6"
      :class="{ 'lane-wide': isCompact, 'has-exchange': exchange }"
    >
      <IncidentWeaponEffect
        v-if="exchange && lanes && activeAction && combatPhase === 'impact'"
        :key="activeAction.id"
        :lanes="lanes"
        :actor="exchange.actor"
        :target="exchange.target"
        :effect="activeAction.action.effect"
        :weapon="firingWeapon"
        :assist="activeAction.action.targets[0]?.damage > 0"
        :still="activeAction.accelerated || motion === 'reduce'"
        :incoming="activeAction.action.actor_id === 'threat'"
        :mirrored="mirrored"
      />
      <div class="relative min-w-0" :class="responderMotion">
        <span
          v-if="dwellerDamage && !structured"
          :key="roundKey"
          class="floating-effect absolute -top-3 left-1/2 z-30 font-bold text-danger"
          aria-hidden="true"
          >-{{ Math.round(dwellerDamage) }}</span
        >
        <div
          class="responder-row flex w-full min-w-0 items-end justify-evenly gap-1 pt-6 pb-1 sm:gap-2"
          :class="{ 'flex-row-reverse': mirrored }"
        >
          <div
            v-for="responder in visibleResidents"
            :key="responder.id"
            class="incident-responder relative flex min-w-0 flex-col items-center gap-1"
            :class="[
              responderSizeClass,
              { 'order-first': responder.evacuee, 'in-front': isBystander(responder.id) },
              {
                'opacity-40 grayscale':
                  responder.dweller && displayedHealth(responder.dweller) <= 0,
              },
            ]"
            :aria-current="isAttacking(responder.id) ? 'true' : undefined"
          >
            <DwellerNameBadge
              :name="responder.dweller?.first_name ?? responder.name"
              :full-name="responder.name"
              :health="responder.dweller ? displayedHealth(responder.dweller) : undefined"
              :max-health="responder.dweller ? healthCeiling(responder.dweller) : null"
            />
            <IncidentCare
              v-if="
                !responder.evacuee &&
                careVaultId &&
                responder.dweller &&
                displayedHealth(responder.dweller) > 0
              "
              :vault-id="careVaultId"
              :room-id="incident.room_id"
              :target="responder.dweller"
              :ceiling="healthCeiling(responder.dweller)"
            />
            <span
              v-if="
                responder.dweller &&
                displayedHealth(responder.dweller) < healthCeiling(responder.dweller)
              "
              class="sr-only"
              >{{ responder.name }}: {{ displayedHealth(responder.dweller) }} of
              {{ healthCeiling(responder.dweller) }} HP</span
            >
            <div
              class="incident-actor relative flex items-end justify-center"
              :class="{ 'actor-ground-shadow': armedRaid }"
              v-bind="
                responder.evacuee
                  ? { 'data-evacuee': responder.id }
                  : { 'data-defender': responder.id }
              "
              :style="actorStyle(responder)"
            >
              <CombatantMotion
                :fighter-id="responder.id"
                :facing="facing.defender"
                :action="responder.evacuee ? null : activeAction"
                :phase="combatPhase"
              >
                <VaultActor
                  :model="dwellerRigModel(responder.dweller)"
                  :portrait-url="responder.dweller?.thumbnail_url"
                  :appearance="responder.dweller?.visual_attributes"
                  :pregnant="responder.dweller?.is_pregnant"
                  :outfit="responder.dweller?.outfit_name"
                  :weapon="responderWeapon(responder)"
                  :clip="responderClip(responder)"
                  :facing="responder.evacuee ? facing.threat : facing.defender"
                  :label="responder.name"
                  variant="fill"
                >
                  <DwellerPortrait
                    v-if="responder.dweller?.thumbnail_url"
                    :thumbnail-url="responder.dweller.thumbnail_url"
                    :alt="responder.name"
                    image-class="incident-dweller-portrait h-full w-full object-contain drop-shadow-lg"
                    object-position="center bottom"
                    fallback-class="size-10 text-theme-primary"
                    :zoom="false"
                    prefer-thumbnail
                  />
                  <Icon
                    icon="lucide:user-round"
                    v-else
                    class="h-full w-full max-w-16 text-theme-primary drop-shadow-lg"
                    v-bind="{ role: 'img', 'aria-label': responder.name }"
                  />
                </VaultActor>
              </CombatantMotion>
              <CombatDamageNumbers
                :numbers="damageNumbers.filter((n) => n.fighterId === responder.id)"
              />
              <CombatPet
                incident
                v-if="!responder.evacuee && responder.dweller?.pet"
                :pet="responder.dweller.pet"
                :owner-name="responder.name"
                :owner-id="responder.id"
                :owner-down="displayedHealth(responder.dweller) <= 0"
                :action="
                  !isFire && motion !== 'reduce' && !activeAction?.accelerated ? activeAction : null
                "
                :phase="combatPhase"
                :facing="facing.defender"
              />
              <OpenDwellerButton
                v-if="responder.dweller"
                :name="responder.name"
                @click="emit('viewDweller', responder.id)"
              />
            </div>
          </div>
          <span
            v-if="hiddenResponders.length"
            class="incident-overflow self-end rounded bg-black/85 px-1.5 py-0.5 text-[0.6rem] font-semibold text-theme-primary ring-1 ring-theme-primary/40"
            :title="`${hiddenResponders.length} more responders: ${hiddenNames.join(', ')}`"
            :aria-label="`${hiddenResponders.length} more responders: ${hiddenNames.join(', ')}`"
            >+{{ hiddenResponders.length }}</span
          >
          <span
            v-if="!responders.length"
            class="self-center rounded bg-black/80 p-2 text-center text-xs text-theme-primary"
            >No responders assigned</span
          >
        </div>
      </div>

      <div
        class="relative flex min-w-0 flex-col items-center justify-end gap-2 self-end"
        :class="[
          { 'order-first': mirrored },
          !isFire && threatMotion,
          { 'opacity-40 grayscale': incident.objective === 'defeat' && remainingEnemies === 0 },
        ]"
      >
        <span
          v-if="threatDamage && incident.objective === 'defeat' && !structured"
          :key="roundKey"
          class="floating-effect absolute -top-3 z-30 font-bold text-danger"
          aria-hidden="true"
          >-{{ Math.round(threatDamage) }}</span
        >
        <span
          v-if="containmentGain && incident.objective === 'contain'"
          :key="roundKey"
          class="floating-effect absolute -top-3 z-30 font-bold text-success"
          aria-hidden="true"
          >+{{ containmentGain }}%</span
        >
        <span
          v-if="incident.objective === 'defeat'"
          class="threat-remaining rounded bg-black/85 px-2 py-1 text-xs font-semibold text-theme-primary"
          >{{ remainingEnemies }} remaining</span
        >
        <div
          class="threat-row relative flex w-full max-w-full items-end justify-center"
          :class="{
            'flex-row-reverse': mirrored,
            'translate-y-3 opacity-0 transition duration-700':
              showEnding && finished && incident.status === 'resolved',
          }"
        >
          <div
            v-if="isFire"
            class="hazard-fire flex h-[var(--scene-actor-height)] w-full items-end justify-center"
            aria-hidden="true"
          >
            <svg
              v-for="(flame, index) in fireFlames"
              :key="index"
              class="hazard-flame -mx-2 w-auto drop-shadow-lg"
              :class="flame"
              viewBox="0 0 24 24"
            >
              <path
                class="flame-outer"
                d="M12 2.5c2.5 3.5 5.5 5.8 5.5 9.6a5.5 5.5 0 0 1-11 0c0-2 1-3.6 2.3-5.2.6 1 1.2 1.6 2 2 .3-2.3.7-4.2 1.2-6.4Z"
              />
              <path
                class="flame-inner"
                d="M12 9c1.2 1.6 2.3 2.8 2.3 4.5a2.3 2.3 0 0 1-4.6 0c0-1.7 1.1-2.9 2.3-4.5Z"
              />
            </svg>
          </div>
          <template v-else-if="armedRaid">
            <CombatantMotion
              v-for="({ slot, look, image, onError }, index) in raiders"
              :key="slot"
              class="raider-slot actor-ground-shadow"
              :class="{
                'z-10': index === actingRaider,
                'in-front': exchange && index !== actingRaider,
              }"
              fighter-id="threat"
              :facing="facing.threat"
              :action="index === actingRaider ? activeAction : null"
              :phase="combatPhase"
            >
              <template v-if="index === 0" #feedback>
                <CombatDamageNumbers :numbers="threatNumbers" />
              </template>
              <VaultActor
                :model="look"
                :weapon="RAIDER_WEAPONS[look.variant]"
                :clip="
                  showEnding && finished && incident.status === 'resolved'
                    ? 'deathWasteland'
                    : raiderCombatClip(
                        index === actingRaider ? activeAction : null,
                        combatPhase,
                        'threat',
                        RAIDER_WEAPONS[look.variant]
                      )
                "
                :facing="facing.threat"
                :label="creatureName"
                variant="fill"
              >
                <img
                  v-if="image"
                  :src="image"
                  :alt="creatureName"
                  class="size-full object-contain object-bottom drop-shadow-lg"
                  :class="{ '-scale-x-100': mirrored }"
                  @error="onError"
                />
                <Icon
                  v-else
                  icon="lucide:user-round"
                  class="size-full text-danger drop-shadow-lg"
                  v-bind="{ role: 'img', 'aria-label': creatureName }"
                />
              </VaultActor>
            </CombatantMotion>
          </template>
          <CombatantMotion
            v-else
            fighter-id="threat"
            :facing="facing.threat"
            :action="activeAction"
            :phase="combatPhase"
          >
            <template #feedback>
              <CombatDamageNumbers :numbers="threatNumbers" />
            </template>
            <div
              v-if="creatureRigKey || creatureImage"
              class="relative flex max-w-full origin-bottom items-end justify-center"
              :class="[
                creatureKey === 'feral-ghoul' ? undefined : 'sm:scale-125',
                getCreatureModelSizeClass(creatureKey ?? ''),
              ]"
            >
              <VaultActor
                v-if="creatureRigKey"
                :model="creatureRigKey"
                :clip="creatureThreatClip"
                :facing="facing.threat"
                :label="creatureName"
                variant="fill"
              >
                <img
                  v-if="creatureImage"
                  :src="creatureImage"
                  :alt="creatureName"
                  class="size-full object-contain drop-shadow-lg"
                  :class="{ '-scale-x-100': mirrored }"
                  @error="creatureFailed"
                />
                <Icon v-else icon="lucide:paw-print" class="size-full text-danger drop-shadow-lg" />
              </VaultActor>
              <img
                v-else-if="creatureImage"
                :src="creatureImage"
                :alt="creatureName"
                class="size-full object-contain drop-shadow-lg"
                :class="{ '-scale-x-100': mirrored }"
                @error="creatureFailed"
              />
            </div>
            <Icon
              v-else
              :icon="getIncidentIcon(incident.type)"
              class="hazard-icon size-full p-3 text-warning"
              :ariaHidden="true"
            />
          </CombatantMotion>
        </div>
      </div>
    </div>

    <div class="absolute inset-x-0 bottom-0 z-20 flex flex-col gap-1 bg-black/85 px-3 py-2">
      <div class="flex items-center justify-between gap-2 text-xs text-theme-primary">
        <span
          >{{ incident.progress.label }} · {{ displayedProgress.current }} /
          {{ displayedProgress.target }}</span
        >
        <span class="flex shrink-0 items-center gap-1 text-warning"
          ><Icon icon="lucide:shield-alert" class="size-3.5" :ariaHidden="true" />{{
            incident.risk.rooms_affected
          }}
          room{{ incident.risk.rooms_affected === 1 ? '' : 's' }} affected</span
        >
      </div>
      <Progress
        :model-value="progressPercent"
        :label="incident.progress.label"
        :tone="incident.objective === 'contain' ? 'warning' : 'default'"
        size="xs"
      />
    </div>
  </section>
</template>

<style scoped>
.incident-scene {
  --scene-actor-height: 7rem;
  max-height: 22.5rem;
}
.incident-scene.is-compact {
  --scene-actor-height: 5rem;
  --dweller-name-size: 0.5rem;
}
.raider-slot {
  min-width: 0;
  height: var(--scene-actor-height);
}
.scene-lanes {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.scene-lanes.lane-wide {
  grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.85fr);
}
/* Attackers from the left wall: the same scene, reflected. */
.is-mirrored .scene-lanes.lane-wide {
  grid-template-columns: minmax(0, 0.85fr) minmax(0, 1.15fr);
}
/* Reserve the leading companion's half-frame when the full squad fills the lane. */
.responder-row:has(.incident-responder:first-child .incident-actor > .combat-pet) {
  padding-inline-start: calc(var(--scene-actor-height) * 0.33);
}
.is-mirrored .responder-row:has(.incident-responder:first-child .incident-actor > .combat-pet) {
  padding-inline: 0 calc(var(--scene-actor-height) * 0.33);
}
/* The assist path already accounts for owner movement and recoil. */
.incident-actor :deep(.combat-pet .combat-body) {
  animation: none;
}
.incident-actor :deep(.combat-pet) {
  left: 0;
  translate: -50% 0;
  aspect-ratio: 1;
}
.is-mirrored .incident-actor :deep(.combat-pet) {
  left: 100%;
}
.incident-actor :deep(.combat-pet[data-species='macaw']),
.incident-actor :deep(.combat-pet[data-species='drone']) {
  bottom: 48%;
}
/* A room-style portrait frame: the height sets the body size (scaled by the
   dweller's small/medium/large body), the 2:3 ratio sets the width, and the
   cell width only clamps it. Anchoring the artwork to the bottom keeps every
   fighter on the same floor line when a crowded row narrows the frame. */
.incident-actor {
  height: calc(var(--scene-actor-height) * var(--dweller-body-scale, 1));
  width: calc(var(--scene-actor-height) * var(--dweller-body-scale, 1) * 2 / 3);
  max-width: 100%;
}
/* Cells keep their preferred width while the lane has room (justify-evenly
   spreads the spare space) and shrink below it when the roster grows, so the
   row never overflows. min-width: 0 lets the name badge truncate instead of
   propping the cell open. */
.incident-responder {
  flex: 0 1 4.85rem;
  min-width: 0;
  max-width: 4.85rem;
}
.incident-responder.responder-cell--3 {
  flex-basis: 3.3rem;
  max-width: 3.3rem;
}
.incident-responder.responder-cell--4 {
  flex-basis: 2.4rem;
  max-width: 2.4rem;
}
@media (min-width: 768px) and (max-height: 620px) {
  .incident-scene {
    min-height: 14rem;
    max-height: 58dvh;
  }
}
.hazard-flame--side {
  height: 50%;
  opacity: 0.8;
}
.hazard-flame--main {
  height: 90%;
}
.hazard-flame--tail {
  height: 65%;
  opacity: 0.9;
}
@media (min-width: 768px) {
  .incident-scene.is-compact {
    --scene-actor-height: 7rem;
    --dweller-name-size: 0.625rem;
  }
  .scene-lanes.lane-wide {
    grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
  }
  .is-mirrored .scene-lanes.lane-wide {
    grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
  }
}
@media (min-width: 768px) and (max-height: 620px) {
  .incident-scene:not(.is-raid) {
    --scene-actor-height: 5rem;
  }
  .incident-scene:not(.is-raid) .scene-lanes {
    bottom: 3rem;
  }
  .incident-responder.responder-cell--3,
  .incident-responder.responder-cell--4 {
    flex-basis: 4.85rem;
    max-width: 4.85rem;
  }
}
/* A short window needs room for the helpers under the fight. */
@media (min-width: 768px) and (max-height: 760px) {
  .incident-scene {
    min-height: 15rem;
    max-height: 15rem;
  }
}
/* Keep the painted floor visible above the progress strip. Match the
   occupant band and foot line in RoomPreviewSection, even on a wide crop. */
.is-raid {
  container-type: size;
  --room-height: calc(100cqh - 2.5rem);
}
.is-raid .scene-backdrop {
  height: var(--room-height);
  object-position: center 92.75%;
}
.is-raid .scene-lanes {
  --scene-actor-height: calc(var(--room-height) * var(--resident-share));
  display: flex;
  justify-content: center;
  bottom: calc(2.5rem + var(--room-height) * 0.0725);
  gap: clamp(1rem, 9cqw, 7rem);
  padding-inline: 0.375rem;
}
.is-raid .responder-row {
  padding-bottom: 0;
  gap: clamp(0.25rem, 2.75cqw, 2rem);
}
.is-raid .threat-row {
  gap: clamp(0.25rem, 1.75cqw, 1.25rem);
}
.is-raid .incident-responder,
.raider-slot {
  flex: 0 1 auto;
  width: calc(var(--scene-actor-height) * 0.58);
  max-width: none;
}
/* Incident sprites are smaller than Arena's, so the shared 4deg/4px motion
   reads as a twitch. Amplify the lean and recoil here without retuning Arena. */
.incident-scene :deep(.combat-body.combat-body) {
  --lean: 7deg;
  --travel: 16px;
  --recoil: 8px;
}
/* A pet that closed in stands at the raider's feet, so keep it in front of them. */
.incident-responder[aria-current='true'],
.incident-responder:has(.combat-pet) {
  z-index: 11;
}
/* IncidentWeaponEffect draws at 20. */
.in-front {
  z-index: 21;
}
.incident-responder.in-front:has(.combat-pet) {
  z-index: 22;
}
.incident-scene :deep(.damage-number) {
  top: 0;
  font-size: 0.875rem;
  padding: 0 0.25rem;
  border-radius: 0.25rem;
  background: var(--color-surface-canvas);
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
}
.incident-scene :deep(.damage-number:not(:last-child)) {
  display: none;
}
.has-exchange :deep(.combat-effect) {
  display: none;
}
@media (prefers-reduced-motion: no-preference) {
  .incident-scene :deep(.damage-number) {
    animation: incident-number 700ms ease-out both;
  }
  .incident-scene :deep(.combat-body--damaged:not(.combat-body--stationary)) {
    filter: drop-shadow(0 0 3px var(--color-danger));
    animation: incident-impact 200ms ease-out both;
  }
}
@keyframes incident-number {
  0% {
    transform: translate(-50%, 4px) scale(0.85);
  }
  15%,
  65% {
    transform: translate(-50%, 0);
    opacity: 1;
  }
  100% {
    transform: translate(-50%, 0);
    opacity: 0;
  }
}
@keyframes incident-impact {
  0%,
  100% {
    transform: none;
  }
  22% {
    transform: translateX(calc(var(--direction) * var(--recoil) * -1))
      rotate(calc(var(--direction) * var(--lean) * -1));
  }
  72% {
    transform: rotate(calc(var(--direction) * 1deg));
  }
}
.floating-effect {
  animation: float-effect 0.9s ease-out both;
}
.flame-outer,
.flame-inner {
  transform-box: fill-box;
  transform-origin: 50% 100%;
}
.flame-outer {
  fill: var(--color-warning);
  animation: flame-flicker 1.4s ease-in-out infinite;
}
.flame-inner {
  fill: var(--color-danger);
  animation: flame-flicker 1.05s ease-in-out infinite reverse;
}
@keyframes flame-flicker {
  0%,
  100% {
    opacity: 0.92;
    transform: scale(1, 1);
  }
  35% {
    opacity: 1;
    transform: scale(0.97, 1.06);
  }
  70% {
    opacity: 0.86;
    transform: scale(1.03, 0.96);
  }
}
@keyframes float-effect {
  from {
    opacity: 1;
    transform: translateY(0);
  }
  to {
    opacity: 0;
    transform: translateY(-1.5rem);
  }
}
@media (prefers-reduced-motion: reduce) {
  .flame-outer,
  .flame-inner {
    animation: none;
  }
  .floating-effect {
    animation: none;
  }
}
</style>
