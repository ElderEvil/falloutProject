import { defineComponent, h, ref, type Component } from 'vue'
import type { RoomPanel } from '@/modules/rooms/models/roomParts'

/** A room panel with Back and its main action as buttons, the way the window's bottom bar shows it. */
export const withBottomBar = (panel: Component) =>
  defineComponent({
    inheritAttrs: false,
    setup(_, { attrs }) {
      const shown = ref<RoomPanel | null>(null)
      return () => {
        const action = shown.value?.mainAction
        const back = shown.value?.back
        return [
          h(panel, { ...attrs, ref: shown }),
          back && h('button', { onClick: () => back() }, 'Back'),
          action && h('button', { disabled: action.disabled, onClick: action.run }, action.label),
        ]
      }
    },
  })
