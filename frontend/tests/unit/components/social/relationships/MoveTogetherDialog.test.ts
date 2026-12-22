import { describe, it, expect, vi } from 'vite-plus/test'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { makeDweller } from '../../../helpers/dwellerFixtures'
import { useRoomStore } from '@/modules/rooms/stores/room'
import type { Room } from '@/modules/rooms/models/room'
import { useDwellerStore } from '@/modules/dwellers/stores/dweller'
import { useRelationshipStore } from '@/modules/social/stores/relationship'
import { relationshipApi } from '@/modules/social/api/relationship'
import MoveTogetherDialog from '@/modules/social/components/relationships/MoveTogetherDialog.vue'

describe('Move together', () => {
  it('counts an existing resident once and only moves after confirmation', async () => {
    setActivePinia(createPinia())
    const rooms = useRoomStore()
    const { filter } = useDwellerStore()
    const first = makeDweller({ id: 'a', room_id: 'home' })
    const second = makeDweller({ id: 'b', first_name: 'June' })
    filter.allDwellers = [first, second, makeDweller({ id: 'c', room_id: 'other' })]
    rooms.roomsLoadedVaultId = 'v'
    rooms.rooms = ['home', 'other'].map(
      (id) =>
        ({
          id,
          category: 'capacity',
          ability: 'charisma',
          name: 'Living Quarters',
          size: 3,
        }) as Room
    )
    vi.spyOn(rooms, 'fetchRooms').mockResolvedValue('loaded')
    vi.spyOn(filter, 'fetchAllDwellers').mockResolvedValue()
    vi.spyOn(rooms, 'refreshDwellerAssignments').mockResolvedValue()
    vi.spyOn(useRelationshipStore(), 'fetchVaultRelationships').mockResolvedValue()
    const move = vi.spyOn(relationshipApi, 'moveTogether').mockResolvedValue()
    const wrapper = mount(MoveTogetherDialog, {
      props: {
        first,
        second,
        vaultId: 'v',
        pair: {
          id: 'pair',
          dweller_1_id: 'a',
          dweller_2_id: 'b',
          relationship_type: 'friend',
          affinity: 35,
        },
      },
      global: { stubs: { TerminalModal: { template: '<div><slot/><slot name="footer"/></div>' } } },
    })
    await flushPromises()
    const button = (label: string) =>
      wrapper.findAll('button').find((b) => b.text().includes(label))!
    expect(button('2 needed').attributes('disabled')).toBeDefined()
    expect(button('Confirm move').attributes('disabled')).toBeDefined()
    await button('1 needed').trigger('click')
    expect(move).not.toHaveBeenCalled()
    await button('Confirm move').trigger('click')
    await flushPromises()
    expect(move).toHaveBeenCalledExactlyOnceWith('pair', 'home')
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
  })
})
