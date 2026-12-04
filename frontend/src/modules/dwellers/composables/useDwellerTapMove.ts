import { readonly, ref } from 'vue'

/** A dweller picked by tapping on a coarse-pointer device (phones, tablets). */
export interface TapMoveDweller {
  id: string
  firstName: string
  lastName: string
  currentRoomId?: string
}

// Shared across the tray, room cells and the wasteland dropzone so a tap can
// travel between components the same way HTML5 drag data does on desktop.
const selected = ref<TapMoveDweller | null>(null)

/** True for touch-first devices; fine pointers keep the HTML5 drag path. */
function isTouchDevice(): boolean {
  if (typeof window === 'undefined') return false
  return (
    window.matchMedia?.('(any-pointer: coarse)').matches === true ||
    window.matchMedia?.('(pointer: coarse)').matches === true ||
    navigator.maxTouchPoints > 0 ||
    'ontouchstart' in window ||
    /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
  )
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

  return { selected: readonly(selected), isTouchDevice, isSelected, select, clear }
}
