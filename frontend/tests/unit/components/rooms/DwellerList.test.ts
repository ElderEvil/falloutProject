import { describe, expect, it, beforeEach, vi } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import DwellerList from '@/modules/rooms/components/DwellerList.vue'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import { useRoomStore } from '@/modules/rooms/stores/room'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'

vi.mock('@iconify/vue/offline', () => ({ Icon: { template: '<i />' } }))

const dweller = (over: Partial<DwellerShort> & { id: string; first_name: string }) =>
  ({
    last_name: 'Dweller',
    status: 'idle',
    age_group: 'adult',
    room_id: null,
    level: 5,
    strength: 6,
    perception: 5,
    endurance: 5,
    charisma: 5,
    intelligence: 5,
    agility: 5,
    luck: 5,
    ...over,
  }) as DwellerShort

const mountPicker = (props: Record<string, unknown> = {}) =>
  mount(DwellerList, {
    props: { ability: 'strength', assignmentMode: 'worker', ...props },
  })

describe('DwellerList', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    useRoomStore().rooms = []
  })

  it('ranks candidates by the room stat', () => {
    useDwellerStore().filter.dwellers = [
      dweller({ id: 'a', first_name: 'Weak', strength: 3 }),
      dweller({ id: 'b', first_name: 'Strong', strength: 9 }),
    ] as never

    const rows = mountPicker().findAll('.dweller-list-row')
    expect(rows.map((row) => row.text())).toEqual([
      expect.stringContaining('Strong Dweller'),
      expect.stringContaining('Weak Dweller'),
    ])
  })

  it('names the reason a dweller cannot be picked', () => {
    useDwellerStore().filter.dwellers = [
      dweller({ id: 'a', first_name: 'Ann' }),
      dweller({ id: 'b', first_name: 'Away', status: 'exploring' }),
      dweller({ id: 'c', first_name: 'Child', age_group: 'child' }),
      dweller({ id: 'd', first_name: 'Posted', room_id: 'room-1' }),
    ] as never
    useRoomStore().rooms = [{ id: 'room-1', name: 'Diner' }] as never

    const wrapper = mountPicker()

    expect(wrapper.findAll('.dweller-list-row')).toHaveLength(1)
    expect(wrapper.findAll('.blocked-reason').map((r) => r.text())).toEqual([
      'In the wasteland',
      'Children cannot work a room',
      'Already posted to a room',
    ])
  })

  it('says the room is full once its slots are taken', () => {
    useDwellerStore().filter.dwellers = [dweller({ id: 'a', first_name: 'Ann' })] as never

    const wrapper = mountPicker({ capacity: 3, staffed: 3 })

    expect(wrapper.find('.picker-empty').exists()).toBe(false)
    expect(wrapper.find('.blocked-reason').text()).toBe('Room is full')
  })

  it('offers children for the apprentice slot and adults for work', async () => {
    useDwellerStore().filter.dwellers = [
      dweller({ id: 'a', first_name: 'Adult' }),
      dweller({ id: 'b', first_name: 'Child', age_group: 'child' }),
    ] as never

    const wrapper = mountPicker({ assignmentMode: 'apprentice' })

    expect(wrapper.findAll('.dweller-list-row').map((n) => n.text())).toEqual([
      expect.stringContaining('Child Dweller'),
    ])
    expect(wrapper.find('.blocked-reason').text()).toBe('Only children can apprentice')
  })

  it('reports a taken apprentice slot', () => {
    useDwellerStore().filter.dwellers = [
      dweller({ id: 'b', first_name: 'Child', age_group: 'child' }),
    ] as never

    const wrapper = mountPicker({ assignmentMode: 'apprentice', apprenticeTaken: true })

    expect(wrapper.find('.blocked-reason').text()).toBe('Apprentice slot taken')
  })

  it('still offers candidates while occupancy is unknown, without claiming a slot', () => {
    useDwellerStore().filter.dwellers = [
      dweller({ id: 'a', first_name: 'Ann' }),
      // Would be refused as 'Room is full' if the count were trusted.
      dweller({ id: 'b', first_name: 'Bo' }),
      dweller({ id: 'c', first_name: 'Cy' }),
    ] as never

    const wrapper = mountPicker({ capacity: 1, staffed: 5, occupancyKnown: false })

    expect(wrapper.findAll('.dweller-list-row')).toHaveLength(3)
    expect(wrapper.text()).toContain('Slot count still loading')
  })
})
