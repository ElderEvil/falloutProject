import { afterEach, describe, expect, it } from 'vite-plus/test'
import {
  isTapActivation,
  useDwellerTapMove,
} from '@/modules/dwellers/composables/useDwellerTapMove'

const dweller = { id: 'd1', first_name: 'Ada', last_name: 'Lovelace' }

const clickWith = (detail: number, pointerType?: string) => {
  const event = new MouseEvent('click', { detail })
  if (pointerType) Object.defineProperty(event, 'pointerType', { value: pointerType })
  return event
}

afterEach(() => {
  useDwellerTapMove().clear()
})

describe('useDwellerTapMove', () => {
  it('selects, identifies and clears one dweller', () => {
    const { selected, isSelected, select, clear } = useDwellerTapMove()

    select(dweller, 'room-1')
    expect(selected.value).toEqual({
      id: 'd1',
      firstName: 'Ada',
      lastName: 'Lovelace',
      currentRoomId: 'room-1',
    })
    expect(isSelected('d1')).toBe(true)
    expect(isSelected('d2')).toBe(false)

    clear()
    expect(selected.value).toBeNull()
  })

  it('selects on touch and keyboard activations but not on a mouse click', () => {
    expect(isTapActivation(clickWith(1, 'touch'))).toBe(true)
    expect(isTapActivation(clickWith(0))).toBe(true)
    expect(isTapActivation(clickWith(1, 'mouse'))).toBe(false)
  })
})
