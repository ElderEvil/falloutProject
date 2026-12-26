import { nextTick, watch, type Ref } from 'vue'

/**
 * Keep the keyboard where the player is as a desk moves between steps: a new step starts at its
 * heading, and going back returns to the control that led away, when it is still there.
 */
export function useStepFocus(root: Readonly<Ref<HTMLElement | null>>, step: () => string): void {
  const leftFrom = new Map<string, Element | null>()
  watch(step, (_, previous) => leftFrom.set(previous, document.activeElement))
  watch(step, async (current) => {
    // Until the whole update lands, the step being left still counts as visible.
    await nextTick()
    if (!root.value) return
    const scroller = root.value.closest('.room-tab')
    if (scroller) scroller.scrollTop = 0
    const origin = leftFrom.get(current)
    leftFrom.delete(current)
    const target =
      origin && root.value.contains(origin)
        ? origin
        : [...root.value.querySelectorAll('h3')].find((heading) => heading.offsetParent)
    if (target instanceof HTMLElement) target.focus()
  })
}
