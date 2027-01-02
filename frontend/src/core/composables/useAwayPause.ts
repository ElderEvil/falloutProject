import { ref, watch } from 'vue'
import {
  createSharedComposable,
  useEventListener,
  useLocalStorage,
  useTimeoutFn,
  useWindowFocus,
} from '@vueuse/core'

const AWAY_AFTER_MS = 30_000

/** Tells when the player has left the window, so scenery can stop moving. Game state keeps running. */
export const useAwayPause = createSharedComposable(() => {
  const pauseWhenAway = useLocalStorage('visual-effects:pause-when-away', true, {
    writeDefaults: false,
  })
  const focused = useWindowFocus()
  const away = ref(false)
  const timer = useTimeoutFn(() => (away.value = true), AWAY_AFTER_MS, { immediate: false })

  function refresh() {
    away.value = false
    if (pauseWhenAway.value && !focused.value) timer.start()
    else timer.stop()
  }
  watch([focused, pauseWhenAway], refresh, { immediate: true })
  // Some web views never report focus, and a second-screen window can be used without it.
  useEventListener(
    window,
    ['pointerdown', 'pointermove', 'wheel', 'keydown'],
    () => {
      if (!focused.value) refresh()
    },
    { passive: true }
  )

  return { away, pauseWhenAway }
})
