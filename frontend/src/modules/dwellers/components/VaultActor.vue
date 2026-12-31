<script setup lang="ts">
import { computed, inject, onScopeDispose, ref, watch } from 'vue'
import { useElementVisibility, usePreferredReducedMotion } from '@vueuse/core'
import { isCreatureRigKey, isRaiderLook, type RaiderLook } from '@/core/utils/creatureAssets'
import { useVisualEffects } from '@/core/composables/useVisualEffects'
import { audioManager } from '@/core/audio/audioManager'
import { rigCueSound } from '@/core/audio/rigCues'
import type { SoundKey } from '@/core/audio/soundManifest'
import { combatBeat } from '@/modules/combat/models/playback'
import type { PlaybackState, RigCue } from '@fallout/rigby2d/renderer'
import type { RobotTools } from '@fallout/rigby2d/cast'
import { isSeverelyIrradiated } from '../models/dweller'
import type { RigAppearance } from '../models/dwellerRig'
import type { PetLook } from '@fallout/rigby2d/pets'
import { isMeleeWeapon, type StudyWeapon } from '@fallout/rigby2d/weapons'
import {
  companionClip,
  faceFor,
  locomotionClip,
  roomClip,
  WEAPON_TRANSITION_MS,
} from '../models/roomMotion'
import { travelRenderers, vaultMotion } from '../composables/useDwellerTravel'

const props = defineProps<{
  model?: string | PetLook | RaiderLook
  fighting?: boolean
  happiness?: number
  health?: number
  maxHealth?: number
  radiation?: number
  pregnant?: boolean
  outfit?: string | null
  roomName?: string
  roomTier?: number
  roomSize?: number
  roomSlot?: number
  portraitUrl?: string | null
  appearance?: RigAppearance | null
  weapon?: StudyWeapon
  clip?: string
  roomBeat?: PlaybackState['beat']
  speed?: number
  facing?: 'left' | 'right'
  variant?: 'vault' | 'fill' | 'arena'
  robotTools?: RobotTools
  label?: string
  /** Emit authored AnimationController work cues when this actor is focused. */
  soundCues?: boolean
}>()
const beat = inject(combatBeat, null)
const motion = inject(vaultMotion, null)
const visualEffects = motion ? null : useVisualEffects()
const enabled = computed(() =>
  motion ? motion.enabled.value : (visualEffects?.livingVault.value ?? false)
)
const canvas = ref<HTMLCanvasElement>()
const visible = useElementVisibility(canvas)
const reducedMotion = usePreferredReducedMotion()
const ready = ref(false)
const startedCues = new Set<SoundKey>()
function playRigCue(cue: RigCue) {
  if (!props.soundCues) return
  const sound = rigCueSound(cue.event)
  if (!sound) return
  startedCues.add(sound)
  audioManager.play(sound, 'sfx')
}
// Work cues run up to nine seconds, so they must not outlive the actor.
function stopRigCues() {
  for (const sound of startedCues) audioManager.stop(sound)
  startedCues.clear()
}
const isCreature = computed(() => typeof props.model === 'string' && isCreatureRigKey(props.model))
const effectiveWeapon = ref<StudyWeapon | undefined>(props.weapon)
const weaponTransition = ref<'incidentUnsheathe' | 'incidentSheathe' | null>(null)
let weaponTimer: ReturnType<typeof setTimeout> | undefined

function clearWeaponTransition() {
  if (weaponTimer !== undefined) clearTimeout(weaponTimer)
  weaponTimer = undefined
  weaponTransition.value = null
}

function criticalClip(clip?: string) {
  return (
    !!clip &&
    /^(attack|hit|kick|special|victory|defeat|cower|death|incidentPregnant|incidentChild)/.test(
      clip
    )
  )
}

const modelKey = (model: typeof props.model | undefined) =>
  !model
    ? ''
    : typeof model === 'string'
      ? isCreatureRigKey(model)
        ? `creature:${model}`
        : `body:${model}`
      : isRaiderLook(model)
        ? `raider:${model.variant}`
        : `pet:${model.species}:${model.coat}`

watch(
  () => modelKey(props.model),
  (key, previousKey) => {
    if (key === previousKey) return
    clearWeaponTransition()
    effectiveWeapon.value = props.weapon
  }
)

watch(
  () => props.weapon,
  (weapon, previousWeapon) => {
    if (weapon === previousWeapon) return
    const humanoid =
      typeof props.model === 'string'
        ? !isCreatureRigKey(props.model) && props.model.trim().toLowerCase() !== 'snip snip'
        : isRaiderLook(props.model)
    if (!humanoid || props.fighting || criticalClip(props.clip)) {
      clearWeaponTransition()
      effectiveWeapon.value = weapon
      return
    }
    const had = !!previousWeapon && previousWeapon !== 'none'
    const has = !!weapon && weapon !== 'none'
    clearWeaponTransition()
    if (had && !has) {
      // Keep the old weapon in hand through the sheathe beat before dropping it.
      weaponTransition.value = 'incidentSheathe'
      weaponTimer = setTimeout(() => {
        weaponTimer = undefined
        weaponTransition.value = null
        effectiveWeapon.value = weapon
      }, WEAPON_TRANSITION_MS.sheathe)
      return
    }
    effectiveWeapon.value = weapon
    if (has) {
      weaponTransition.value = 'incidentUnsheathe'
      weaponTimer = setTimeout(() => {
        weaponTimer = undefined
        weaponTransition.value = null
      }, WEAPON_TRANSITION_MS.unsheathe)
    }
  }
)

onScopeDispose(clearWeaponTransition)

watch(
  [
    canvas,
    visible,
    () => effectiveWeapon.value,
    () => modelKey(props.model),
    () => reducedMotion.value === 'reduce',
    enabled,
    () => props.portraitUrl,
    () => props.pregnant,
    () => props.outfit,
    () => props.appearance?.hair_color,
    () => props.appearance?.hair_style,
    () => props.appearance?.facial_hair,
    () => props.appearance?.headgear,
    () => props.appearance?.skin_tone,
    () => props.appearance?.expression,
    () => props.appearance?.build,
    () => props.appearance?.makeup,
    () => props.appearance?.distinguishing_features?.join('|'),
    () => props.appearance?.accessory,
    () => props.robotTools?.left,
    () => props.robotTools?.saw,
  ],
  async (
    [target, shown, weapon, key, reduced, active, portraitUrl, pregnant, outfit],
    previous,
    cleanup
  ) => {
    const { model, appearance } = props
    if (!target || !model || reduced || !active) {
      ready.value = false
      return
    }
    // The same canvas retains its last frame while equipment changes.
    if (previous[0] !== target || previous[3] !== key) ready.value = false
    let cancelled = false
    let stop: (() => void) | undefined
    cleanup(() => {
      cancelled = true
      stop?.()
      stopRigCues()
    })
    const owner =
      target.closest<HTMLElement>('.dweller-avatar, .scene-walker') ?? target.parentElement!
    const pet = typeof model !== 'string' && !isRaiderLook(model) ? model : undefined
    const creature = typeof model === 'string' && isCreatureRigKey(model) ? model : undefined
    const pace = () => (motion?.paused.value ? 0 : (motion?.speed.value ?? 1))
    let timeline: Animation | undefined
    function state() {
      const speed = props.speed ?? pace()
      const transition = criticalClip(props.clip) ? null : weaponTransition.value
      const activeClip = transition ?? props.clip
      if (activeClip) {
        const swing =
          !transition && effectiveWeapon.value && isMeleeWeapon(effectiveWeapon.value)
            ? props.roomBeat
            : undefined
        return { speed, clip: activeClip, beat: swing ?? beat?.() }
      }
      if (!speed && target?.dataset.clip) return { speed, clip: target.dataset.clip }
      if (props.fighting) return { speed, clip: pet ? 'Fight_Attack' : 'attack' }
      // getAnimations() forces style resolution. Keep the live CSS timeline through
      // hover pauses and speed changes, rediscovering it if CSS cancels the wander.
      let wander = timeline
      if (!wander || wander.playState === 'idle') {
        const animations = owner.getAnimations()
        timeline = animations.find(
          (animation) =>
            'animationName' in animation &&
            String(animation.animationName).includes('dweller-wander')
        )
        wander = timeline ?? animations[0]
      }
      if (wander?.playState === 'paused' && target?.dataset.clip) {
        return { speed: 0, clip: target.dataset.clip }
      }
      const timing = wander?.effect?.getComputedTiming()
      const phase = timing?.progress ?? 0
      const cycle = timing?.currentIteration ?? 0
      const rawStride = owner.style.getPropertyValue('--wander-stride')
      const stride = rawStride ? Number(rawStride) : 1
      const action = roomClip(
        owner.dataset.activity ?? '',
        phase,
        cycle,
        wander?.playState === 'running' && stride > 0,
        owner.dataset.ambient,
        props,
        props.roomName,
        { tier: props.roomTier, size: props.roomSize, slot: props.roomSlot }
      )
      const walking = action.startsWith('walk')
      const clip = pet ? companionClip(pet.species, action, phase, cycle) : action
      const frameSpeed = walking
        ? Math.min(1, speed * (pet ? Math.min(1, stride * 1.25) : stride))
        : speed
      return { speed: frameSpeed, clip }
    }
    try {
      const withExpression = (playback: PlaybackState, moodClip = playback.clip) =>
        typeof model === 'string'
          ? {
              ...playback,
              expression: faceFor(
                moodClip,
                props.happiness,
                props.fighting,
                props.appearance?.expression,
                // Radiation heals ghouls, so it never makes them look ill.
                !model.startsWith('ghoul') &&
                  isSeverelyIrradiated(props.radiation, props.maxHealth ?? 0)
              ),
            }
          : playback
      travelRenderers.set(target, (copy, { stride, running, evict }) => {
        // The exit dialog can close before the room has painted its first frame.
        let disposed = false
        let stopWalk: (() => void) | undefined
        const startWalk = async () => {
          const renderer = await import('../models/vaultRenderer')
          if (disposed) return
          const fallback = copy.parentElement?.querySelector(
            pet ? '.dweller-pet' : '.portrait-clip-all, .portrait-fallback'
          )
          const walk = locomotionClip(props)
          const transfer = pet
            ? renderer.petClipKey(pet.species, running ? 'Run' : 'Walk')
            : running || creature
              ? 'run'
              : evict
                ? 'walkEvict'
                : walk
          const clip = running || evict ? transfer : (props.clip ?? transfer)
          stopWalk = renderer.animateVaultActor(
            copy,
            model,
            () =>
              withExpression(
                { clip, speed: (props.speed ?? pace()) * stride },
                running ? walk : clip
              ),
            (painted) => {
              copy.classList.toggle('invisible', !painted)
              fallback?.classList.toggle('invisible', painted)
            },
            weapon,
            portraitUrl,
            props.variant === 'arena',
            pregnant,
            outfit,
            appearance,
            props.robotTools,
            playRigCue
          )
        }
        void startWalk().catch((error) => console.warn('Travel animation unavailable', error))
        return () => {
          disposed = true
          stopWalk?.()
        }
      })
      // Offscreen rooms can launch a visible traveller without rendering the room.
      if (!shown) {
        ready.value = false
        return
      }
      const { animateVaultActor } = await import('../models/vaultRenderer')
      if (cancelled) return
      stop = animateVaultActor(
        target,
        model,
        () => withExpression(state()),
        (value) => {
          if (!cancelled) ready.value = value
        },
        weapon,
        portraitUrl,
        props.variant === 'arena',
        pregnant,
        outfit,
        appearance,
        props.robotTools,
        playRigCue
      )
      if (!stop) ready.value = false
    } catch (error) {
      if (!cancelled) ready.value = false
      console.warn('Vault animation unavailable', error)
    }
  }
)

const humanoid = computed(
  () => (typeof props.model === 'string' && !isCreature.value) || isRaiderLook(props.model)
)
const flipped = computed(
  () => !!props.facing && props.facing === (isCreature.value ? 'right' : 'left')
)
const canvasClasses = computed(() => {
  if (props.variant === 'fill' || props.variant === 'arena') {
    return humanoid.value
      ? ['pointer-events-none absolute bottom-0 left-1/2 h-full w-auto max-w-none -translate-x-1/2']
      : ['pointer-events-none absolute inset-0 size-full object-contain']
  }
  return [
    'pointer-events-none absolute bottom-0 max-w-none',
    humanoid.value ? '-left-1/2 w-[200%]' : 'right-[62%] w-[var(--pet-width,100%)]',
  ]
})
const modelAttrs = computed(() => {
  const model = props.model
  if (!model) return {}
  if (typeof model === 'string')
    return isCreatureRigKey(model) ? { 'data-creature': model } : { 'data-body': model }
  if (isRaiderLook(model)) return { 'data-raider': model.variant }
  return { 'data-pet': model.species }
})
</script>

<template>
  <slot v-if="!ready" />
  <canvas
    v-if="model"
    ref="canvas"
    width="160"
    height="160"
    :role="label ? 'img' : undefined"
    :aria-label="label"
    :aria-hidden="ready && label ? undefined : 'true'"
    v-bind="modelAttrs"
    :class="[canvasClasses, { invisible: !ready, '-scale-x-100': flipped }]"
  />
</template>

<style scoped>
/* Match the extra drawing space around a melee swing, anchored at the feet. */
canvas[data-body],
canvas[data-creature],
canvas[data-pet],
canvas[data-raider] {
  transform-origin: center bottom;
  transform: scale(var(--frame-scale, 1)) translateY(var(--frame-floor, 0%));
}
</style>
