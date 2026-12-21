<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue'
import { useElementVisibility, usePreferredReducedMotion } from '@vueuse/core'
import { isRaiderLook, type RaiderLook } from '@/core/utils/creatureAssets'
import { useVisualEffects } from '@/core/composables/useVisualEffects'
import { combatBeat } from '@/modules/combat/models/playback'
import type { PetLook } from '@fallout/rigby2d/pets'
import type { StudyWeapon } from '@fallout/rigby2d/weapons'
import { travelRenderers, vaultMotion } from '../composables/useDwellerTravel'

const props = defineProps<{
  model?: string | PetLook | RaiderLook
  fighting?: boolean
  weapon?: StudyWeapon
  clip?: string
  speed?: number
  facing?: 'left' | 'right'
  variant?: 'vault' | 'fill'
  label?: string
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
const modelKey = (model: typeof props.model | undefined) =>
  !model
    ? ''
    : typeof model === 'string'
      ? `body:${model}`
      : isRaiderLook(model)
        ? `raider:${model.variant}`
        : `pet:${model.species}:${model.coat}`

watch(
  [
    canvas,
    visible,
    () => props.weapon,
    () => modelKey(props.model),
    () => reducedMotion.value === 'reduce',
    enabled,
  ],
  async ([target, shown, weapon, , reduced, active], _, cleanup) => {
    const model = props.model
    ready.value = false
    if (!target || !shown || !model || reduced || !active) return
    let cancelled = false
    let stop: (() => void) | undefined
    cleanup(() => {
      cancelled = true
      stop?.()
    })
    const owner = target.closest<HTMLElement>('.dweller-avatar') ?? target.parentElement!
    const pet = typeof model !== 'string' && !isRaiderLook(model)
    const pace = () => (motion?.paused.value ? 0 : (motion?.speed.value ?? 1))
    function state() {
      const speed = props.speed ?? pace()
      if (props.clip) return { speed, clip: props.clip, beat: beat?.() }
      if (!speed && target?.dataset.clip) return { speed, clip: target.dataset.clip }
      if (props.fighting) return { speed, clip: pet ? 'Fight_Attack' : 'attack' }
      // Read the real CSS timeline, including stagger, pause and speed changes.
      const animations = owner.getAnimations()
      const wander =
        animations.find(
          (animation) =>
            'animationName' in animation &&
            String(animation.animationName).includes('dweller-wander')
        ) ?? animations[0]
      if (wander?.playState === 'paused' && target?.dataset.clip) {
        return { speed: 0, clip: target.dataset.clip }
      }
      const phase = wander?.effect?.getComputedTiming().progress ?? 0
      const rawStride = owner.style.getPropertyValue('--wander-stride')
      const stride = rawStride ? Number(rawStride) : 1
      const walking =
        wander?.playState === 'running' &&
        stride > 0 &&
        ((phase >= 0.15 && phase < 0.45) || (phase >= 0.6 && phase < 0.9))
      const activity = owner.dataset.activity ?? ''
      const working = ['glint', 'bubble', 'rep'].includes(activity)
      const clip = pet
        ? walking
          ? 'Walk'
          : 'Idle01'
        : walking
          ? 'walk'
          : activity === 'rest'
            ? 'sit'
            : working
              ? 'work'
              : 'idle'
      const frameSpeed = walking
        ? Math.min(1, speed * (pet ? Math.min(1, stride * 1.25) : stride))
        : speed
      return { speed: frameSpeed, clip }
    }
    try {
      const { animateVaultActor } = await import('../models/vaultRenderer')
      if (cancelled) return
      travelRenderers.set(target, (copy, options) =>
        animateVaultActor(copy, model, () => ({
          clip: props.clip ?? (pet ? 'Walk' : 'walk'),
          speed: (props.speed ?? pace()) * (options?.stride ?? 1),
        }))
      )
      stop = animateVaultActor(
        target,
        model,
        state,
        (value) => {
          ready.value = value
        },
        weapon
      )
    } catch (error) {
      console.warn('Vault animation unavailable', error)
    }
  }
)

const humanoid = computed(() => typeof props.model === 'string' || isRaiderLook(props.model))
const canvasClasses = computed(() => {
  if (props.variant === 'fill') {
    return humanoid.value
      ? ['pointer-events-none absolute bottom-0 left-1/2 h-full w-auto max-w-none -translate-x-1/2']
      : ['pointer-events-none absolute inset-0 size-full object-contain']
  }
  return [
    'pointer-events-none absolute bottom-0 max-w-none',
    humanoid.value ? '-left-1/2 w-[200%]' : 'right-[62%] w-full',
  ]
})
const modelAttrs = computed(() => {
  const model = props.model
  if (!model) return {}
  if (typeof model === 'string') return { 'data-body': model }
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
    :aria-hidden="label ? undefined : 'true'"
    v-bind="modelAttrs"
    :class="[canvasClasses, { invisible: !ready, '-scale-x-100': facing === 'left' }]"
  />
</template>
