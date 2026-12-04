import { afterEach, describe, expect, it } from 'vite-plus/test'
import { useDwellerTapMove } from '@/modules/dwellers/composables/useDwellerTapMove'

const setTouchPoints = (value: number) =>
  Object.defineProperty(navigator, 'maxTouchPoints', { configurable: true, value })

const dweller = { id: 'd1', first_name: 'Ada', last_name: 'Lovelace' }

afterEach(() => {
  useDwellerTapMove().clear()
  setTouchPoints(0)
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

  it('detects touch points', () => {
    const { isTouchDevice } = useDwellerTapMove()
    setTouchPoints(1)
    expect(isTouchDevice()).toBe(true)
  })
})
