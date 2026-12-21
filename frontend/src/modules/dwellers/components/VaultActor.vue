<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue'
import { useElementVisibility, usePreferredReducedMotion } from '@vueuse/core'
import { isRaiderLook, type RaiderLook } from '@/core/utils/creatureAssets'
import type { PetLook } from '../dev/models/petRig'
import { travelRenderers, vaultMotion } from '../composables/useDwellerTravel'

const props = defineProps<{
  model?: string | PetLook | RaiderLook
  fighting?: boolean
  clip?: string
  speed?: number
  facing?: 'left' | 'right'
  variant?: 'vault' | 'fill'
  label?: string
}>()
const motion = inject(vaultMotion, null)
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
  [canvas, visible, () => modelKey(props.model), () => reducedMotion.value === 'reduce'],
  async ([target, shown, , reduced], _, cleanup) => {
    const model = props.model
    ready.value = false
    if (!target || !shown || !model || reduced) return
    let cancelled = false
    let stop: (() => void) | undefined
    cleanup(() => {
      cancelled = true
      stop?.()
    })
    const owner = target.parentElement!
    const pet = typeof model !== 'string' && !isRaiderLook(model)
    const pace = () => (motion?.paused.value ? 0 : (motion?.speed.value ?? 1))
    function state() {
      const speed = props.speed ?? pace()
      if (props.clip) return { speed, clip: props.clip }
      if (!speed && target?.dataset.clip) return { speed, clip: target.dataset.clip }
      if (props.fighting) return { speed, clip: pet ? 'Fight_Attack' : 'attack' }
      // Read the real CSS timeline, including stagger, pause and speed changes.
      const wander = owner.getAnimations()[0]
      const phase = wander?.effect?.getComputedTiming().progress ?? 0
      const walking =
        wander?.playState === 'running' &&
        ((phase >= 0.15 && phase < 0.45) || (phase >= 0.6 && phase < 0.9))
      const working = ['glint', 'bubble', 'rep'].includes(owner.dataset.activity ?? '')
      const clip = pet
        ? walking
          ? 'Walk'
          : 'Idle01'
        : walking
          ? 'walk'
          : working
            ? 'work'
            : 'idle'
      return { speed, clip }
    }
    try {
      const { animateVaultActor } = await import('../models/vaultRenderer')
      if (cancelled) return
      travelRenderers.set(target, (copy) =>
        animateVaultActor(copy, model, () => ({
          clip: props.clip ?? (pet ? 'Walk' : 'walk'),
          speed: props.speed ?? pace(),
        }))
      )
      stop = animateVaultActor(target, model, state, (value) => {
        ready.value = value
      })
    } catch (error) {
      console.warn('Vault animation unavailable', error)
    }
  }
)

const humanoid = computed(() => typeof props.model === 'string' || isRaiderLook(props.model))
const canvasClasses = computed(() =>
  props.variant === 'fill'
    ? ['pointer-events-none absolute inset-0 size-full object-contain']
    : [
        'pointer-events-none absolute bottom-0 max-w-none',
        humanoid.value ? '-left-1/2 w-[200%]' : 'right-[62%] w-full',
      ]
)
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
