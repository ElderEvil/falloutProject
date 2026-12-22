import { readonly, ref } from 'vue'

/** A dweller picked by tapping on a touch device (phones, tablets). */
export interface TapMoveDweller {
  id: string
  firstName: string
  lastName: string
  currentRoomId?: string
}

// Shared across the tray, room cells and the wasteland dropzone so a tap can
// travel between components the same way HTML5 drag data does on desktop.
const selected = ref<TapMoveDweller | null>(null)

/**
 * Whether this activation should pick a dweller up.
 *
 * The activation source matters: a touchscreen laptop reports touch points on
 * the hardware, but a mouse click must still open rooms and drive HTML5 drag.
 * Keyboard-generated clicks (`detail === 0`) are allowed so selection is
 * operable without a pointer.
 */
export function isTapActivation(event: Event): boolean {
  if (event instanceof MouseEvent && event.detail === 0) return true

  const pointerType = (event as PointerEvent).pointerType
  if (pointerType) return pointerType === 'touch'

  // Older WebViews omit pointerType from click; fall back to the primary pointer.
  return typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches === true
}

export function useDwellerTapMove() {
  const isSelected = (id: string) => selected.value?.id === id

  const select = (
    dweller: { id: string; first_name: string; last_name: string | null },
    currentRoomId?: string
  ) => {
    selected.value = {
      id: dweller.id,
      firstName: dweller.first_name,
      lastName: dweller.last_name ?? '',
      currentRoomId,
    }
  }

  const clear = () => {
    selected.value = null
  }

  return { selected: readonly(selected), isSelected, select, clear }
}
