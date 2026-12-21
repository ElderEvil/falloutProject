<script setup lang="ts">
import { inject, ref, watch } from 'vue'
import { useElementVisibility } from '@vueuse/core'
import type { PetLook } from '../models/petRig'
import { travelRenderers } from '../models/previewTravel'
import { vaultMotion } from '../../composables/useDwellerTravel'

const props = defineProps<{ model?: string | PetLook; fighting: boolean }>()
const motion = inject(vaultMotion, null)
const canvas = ref<HTMLCanvasElement>()
const visible = useElementVisibility(canvas)
const ready = ref(false)

watch([canvas, visible, () => props.model], async ([target, shown, model], _, cleanup) => {
  ready.value = false
  if (!target || !shown || !model) return
  let cancelled = false
  let stop: (() => void) | undefined
  cleanup(() => {
    cancelled = true
    stop?.()
  })
  const owner = target.parentElement!
  const pet = typeof model !== 'string'
  const pace = () => (motion?.paused.value ? 0 : (motion?.speed.value ?? 1))
  function state() {
    const speed = pace()
    if (!speed && target?.dataset.clip) return { speed, clip: target.dataset.clip }
    if (props.fighting) return { speed, clip: pet ? 'Fight_Attack' : 'attack' }
    // Read the real CSS timeline, including stagger, pause and speed changes.
    const wander = owner.getAnimations()[0]
    const phase = wander?.effect?.getComputedTiming().progress ?? 0
    const walking =
      wander?.playState === 'running' &&
      ((phase >= 0.15 && phase < 0.45) || (phase >= 0.6 && phase < 0.9))
    const working = ['glint', 'bubble', 'rep'].includes(owner.dataset.activity ?? '')
    const clip = pet ? (walking ? 'Walk' : 'Idle01') : walking ? 'walk' : working ? 'work' : 'idle'
    return { speed, clip }
  }
  try {
    const { animateVaultActor } = await import('../models/vaultRenderer')
    if (cancelled) return
    travelRenderers.set(target, (copy) =>
      animateVaultActor(copy, model, () => ({
        clip: pet ? 'Walk' : 'walk',
        speed: pace(),
      }))
    )
    stop = animateVaultActor(target, model, state, (value) => {
      ready.value = value
    })
  } catch (error) {
    console.warn('Vault animation unavailable', error)
  }
})
</script>

<template>
  <slot v-if="!ready" />
  <canvas
    v-if="model"
    ref="canvas"
    width="160"
    height="160"
    aria-hidden="true"
    v-bind="typeof model === 'string' ? { 'data-body': model } : { 'data-pet': model.species }"
    class="pointer-events-none absolute bottom-0 max-w-none"
    :class="[
      typeof model === 'string' ? '-left-1/2 w-[200%]' : 'right-[62%] w-full',
      { invisible: !ready },
    ]"
  />
</template>
