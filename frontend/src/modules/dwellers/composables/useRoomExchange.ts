import { flightMs, roomStrike } from '../utils/roomEffects'
import { exchangeStepMs } from '../models/roomIncident'
import { inject, ref, watch, type Ref } from 'vue'
import { useRafFn } from '@vueuse/core'
import { vaultMotion } from './useDwellerTravel'

// Keep both sides on one clock, without re-rendering the room on every frame.
export function useRoomExchange(
  exchange: () => string | undefined,
  effects?: Ref<HTMLCanvasElement | null>
) {
  const motion = inject(vaultMotion, null)
  const step = ref(-1)
  let elapsed = 0
  let impact = -1
  let draw: ReturnType<typeof roomStrike>
  const clock = useRafFn(
    ({ delta }) => {
      elapsed += Math.min(delta, 100) * (motion?.speed.value ?? 1)
      step.value = Math.floor(elapsed / exchangeStepMs)
      const tick = Math.floor((elapsed + flightMs) / exchangeStepMs)
      if (effects?.value && tick !== impact) {
        draw?.(exchangeStepMs)
        impact = tick
        draw = roomStrike(effects.value, tick)
      }
      draw?.(elapsed - impact * exchangeStepMs)
    },
    { immediate: false }
  )
  watch(
    exchange,
    (id) => {
      draw?.(exchangeStepMs)
      elapsed = 0
      impact = -1
      draw = undefined
      step.value = id ? 0 : -1
    },
    { immediate: true }
  )
  watch(
    () => !!exchange() && !motion?.paused.value,
    (running) => {
      if (running) clock.resume()
      else clock.pause()
    },
    { immediate: true }
  )
  return step
}
