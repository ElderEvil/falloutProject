// Vue can unmount the source before the transfer starts. A weak key keeps the
// renderer available while the route holds the departing canvas.
export const travelRenderers = new WeakMap<
  HTMLCanvasElement,
  (copy: HTMLCanvasElement) => (() => void) | undefined
>()

export function previewTravel(
  source: HTMLElement,
  ghost: HTMLElement,
  face: (node: Element) => void
) {
  const originals = source.querySelectorAll('canvas')
  const stops: (() => void)[] = []
  ghost.querySelectorAll('canvas').forEach((copy, index) => {
    if (!copy.dataset.clip) return
    const original = originals[index]
    copy.getContext('2d')?.drawImage(original, 0, 0)
    const stop = travelRenderers.get(original)?.(copy)
    if (stop) stops.push(stop)
    face(copy)
    ghost.classList.add('walking')
  })
  return () => {
    for (const stop of stops.splice(0)) stop()
  }
}
