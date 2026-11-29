import { describe, expect, it } from 'vite-plus/test'
import { hasRadioRoom } from '@/modules/rooms/models/room'

describe('hasRadioRoom', () => {
  it('matches a radio room name case-insensitively among other rooms', () => {
    expect(hasRadioRoom([{ name: 'Generator' }, { name: 'RADIO STUDIO' }])).toBe(true)
  })

  it('is false for an empty vault or one without a radio room', () => {
    expect(hasRadioRoom([])).toBe(false)
    expect(hasRadioRoom([{ name: 'Generator' }, { name: 'Diner' }])).toBe(false)
  })
})
