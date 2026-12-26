import type { IncidentOutcome } from '@/modules/combat/models/incident'
import { flightMs, roomStrike } from '../utils/roomEffects'
import { ENTRANCE_RUN_MS, exchangeStepMs } from '../models/roomIncident'
import { inject, onScopeDispose, ref, watch, type Ref } from 'vue'
import { useRafFn } from '@vueuse/core'
import { vaultMotion } from './useDwellerTravel'

// Keep both sides on one clock, without re-rendering the room on every frame.
export function useRoomExchange(
  exchange: () => string | undefined,
  effects?: Ref<HTMLCanvasElement | null>,
  onImpact?: () => void,
  /** The threat still on its way in from the entrance, if it came that way. */
  approaching: () => string | undefined = () => undefined,
  ending: () => IncidentOutcome | undefined = () => undefined,
  complete?: () => void
) {
  const motion = inject(vaultMotion, null)
  const step = ref(-1)
  const approachLeft = ref(0)
  let elapsed = 0
  let impact = -1
  let draw: ReturnType<typeof roomStrike>
  let launch: ReturnType<typeof setTimeout> | undefined
  function clearStrike() {
    clearTimeout(launch)
    draw?.(exchangeStepMs)
    draw = undefined
  }
  onScopeDispose(clearStrike)
  const clock = useRafFn(
    ({ delta }) => {
      const passed = Math.min(delta, 100) * (motion?.speed.value ?? 1)
      approachLeft.value = Math.max(0, approachLeft.value - passed)
      const end = ending()
      if ((!exchange() && !end) || end === 'unknown') return
      elapsed += passed
      // Steps 3 and 7 are the first defender and invader impacts. Hold that pose through the 700 ms fall.
      const last = end === 'victory' ? 3 : 7
      if (end && elapsed >= last * exchangeStepMs + 800) {
        complete?.()
        return
      }
      step.value = Math.min(end ? last : Infinity, Math.floor(elapsed / exchangeStepMs))
      const tick = Math.min(
        end ? last : Infinity,
        Math.floor((elapsed + flightMs) / exchangeStepMs)
      )
      if (effects?.value && tick !== impact) {
        clearStrike()
        impact = tick
        // Measure once after the launch frame has painted, outside the RAF loop.
        if (tick >= 3) {
          launch = setTimeout(() => {
            if (!effects.value) return
            draw = roomStrike(effects.value, tick)
            if (draw) onImpact?.()
          }, 0)
        }
      }
      draw?.(elapsed - impact * exchangeStepMs)
    },
    { immediate: false }
  )
  // The threat walks in once, however often the defenders change meanwhile.
  watch(approaching, (id) => (approachLeft.value = id ? ENTRANCE_RUN_MS : 0), { immediate: true })
  watch(
    [exchange, ending],
    ([id, end]) => {
      clearStrike()
      elapsed = end ? (end === 'victory' ? 2 : 6) * exchangeStepMs : 0 - approachLeft.value
      impact = -1
      step.value = id || end ? Math.floor(elapsed / exchangeStepMs) : -1
    },
    { immediate: true }
  )
  watch(
    () => (!!exchange() || !!ending() || approachLeft.value > 0) && !motion?.paused.value,
    (running) => {
      if (running) clock.resume()
      else clock.pause()
    },
    { immediate: true }
  )
  return step
}
