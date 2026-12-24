import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { createIconifyMock, createRouterMock } from '../../helpers/mocks'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import RoomMenu from '@/modules/rooms/components/RoomMenu.vue'
import { useRoomStore } from '@/modules/rooms/stores/room'
import RoomMenuItem from '@/modules/rooms/components/RoomMenuItem.vue'
import type { Room } from '@/modules/rooms/models/room'
import { getRoomImageUrl } from '@/core/utils/image'
import { getRoomDetailScene, gridSceneForSource } from '@/modules/rooms/models/roomScenes'
import { useVaultStore } from '@/modules/vault/stores/vault'

vi.mock('vue-router', () => createRouterMock({ params: { id: 'vault-1' } }))
vi.mock('@iconify/vue/offline', () => createIconifyMock({ template: '<i :data-icon="icon" />' }))

const room = {
  name: 'Power Generator',
  category: 'production',
  ability: 'strength',
  base_cost: 100,
  incremental_cost: 25,
  t2_upgrade_cost: 500,
  t3_upgrade_cost: 1500,
  population_required: null,
  size_min: 3,
  size_max: 9,
  tier: 1,
  image_url: '/static/room_images/FOS Power 1-1.png',
}

describe('RoomMenuItem', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('shows the APK room icon and falls back to the preview category icon if it fails', async () => {
    const wrapper = mount(RoomMenuItem, { props: { room } })
    const preview = wrapper.find('.room-icon img')

    expect(preview.attributes('src')).toBe('/assets/room-scenes/apk/icons/power-generator.png')
    await preview.trigger('error')
    expect(wrapper.find('.room-icon img').exists()).toBe(false)
    expect(wrapper.find('.room-icon [data-icon="mdi:lightning-bolt"]').exists()).toBe(true)
  })

  it('falls back to the template image when the room has no APK icon', () => {
    const wrapper = mount(RoomMenuItem, {
      props: { room: { ...room, name: 'Custom facility' } },
    })
    expect(wrapper.find('.room-icon img').attributes('src')).toBe(getRoomImageUrl(room.image_url))
  })

  it('shows the corridor scene, which has no catalog image', () => {
    const corridor = { ...room, name: 'Corridor', category: 'Misc.', image_url: null }
    const src = mount(RoomMenuItem, { props: { room: corridor } })
      .get('.room-icon img')
      .attributes('src')

    expect(src).toMatch(/^\/assets\/room-grid\//)
    expect(src).toBe(gridSceneForSource(getRoomDetailScene(corridor as Room)))
  })

  it.each([
    [1, 1, '1 cell'],
    [3, 3, '3 cells'],
    [3, 9, '3-9 cells'],
  ])('labels a %i to %i cell room as "%s"', (size_min, size_max, label) => {
    const wrapper = mount(RoomMenuItem, { props: { room: { ...room, size_min, size_max } } })
    expect(wrapper.get('.room-size').text()).toBe(label)
  })

  it('prices matching room segments as the vault changes and keeps unique rooms at base cost', async () => {
    const roomStore = useRoomStore()
    roomStore.roomsLoadedVaultId = 'vault-1'
    roomStore.rooms = [
      { ...room, id: 'generator', size: 6 },
      { ...room, id: 'diner', name: 'Diner', size: 9 },
    ] as Room[]
    useVaultStore().loadedVaults['vault-1'] = { bottle_caps: 149, dweller_count: 10 } as never
    const wrapper = mount(RoomMenuItem, { props: { room } })
    expect(wrapper.get('.room-cost').text()).toContain('150')
    roomStore.rooms.push({ ...room, id: 'second-generator', size: 3 } as Room)
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.room-cost').text()).toContain('175')
    await wrapper.setProps({ room: { ...room, incremental_cost: null } })
    expect(wrapper.get('.room-cost').text()).toContain('100')
    wrapper.unmount()
  })

  it('quotes a radio extension at the existing studio tier including its upgrade charge', async () => {
    const roomStore = useRoomStore()
    roomStore.roomsLoadedVaultId = 'vault-1'
    const radioTemplate = { ...room, name: 'Radio studio' }
    roomStore.rooms = [{ ...radioTemplate, id: 'studio', tier: 2, size: 3 }] as Room[]
    useVaultStore().loadedVaults['vault-1'] = { bottle_caps: 1000, dweller_count: 10 } as never

    const wrapper = mount(RoomMenuItem, { props: { room: radioTemplate } })
    expect(wrapper.get('.room-cost').text()).toContain('625')

    roomStore.rooms[0].tier = 3
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.room-cost').text()).toContain('2125')

    roomStore.rooms.push({ ...room, id: 'generator', tier: 2, size: 3 } as Room)
    const generator = mount(RoomMenuItem, { props: { room } })
    await generator.vm.$nextTick()
    expect(generator.get('.room-cost').text()).toContain('125')
    generator.unmount()

    roomStore.rooms = [
      { ...radioTemplate, id: 'studio-t1', tier: 1, size: 3 },
      { ...radioTemplate, id: 'studio-t2', tier: 2, size: 3 },
    ] as Room[]
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.room-cost').text()).toContain('150-650')
    wrapper.unmount()
  })

  it('blocks selection and names the caps shortfall when the room is unaffordable', async () => {
    useVaultStore().loadedVaults['vault-1'] = { bottle_caps: 825, dweller_count: 10 } as never
    const office = { ...room, name: "Overseer's Office", category: 'capacity', base_cost: 1000 }
    const wrapper = mount(RoomMenuItem, { props: { room: office } })
    const item = wrapper.get('li')

    expect(wrapper.text()).toContain('Need 175 more caps')
    expect(wrapper.text()).toContain('Sell stored items or destroy a room for a refund')
    await item.trigger('click')
    await item.trigger('keydown', { key: 'Enter' })

    expect(wrapper.emitted('select')).toBeUndefined()
    expect(item.attributes('aria-disabled')).toBe('true')
  })

  it('selects an affordable room from click and keyboard', async () => {
    useVaultStore().loadedVaults['vault-1'] = { bottle_caps: 1000, dweller_count: 10 } as never
    const wrapper = mount(RoomMenuItem, { props: { room: { ...room, base_cost: 1000 } } })
    const item = wrapper.get('li')

    expect(wrapper.text()).not.toContain('more caps')
    expect(wrapper.text()).not.toContain('Sell stored items')
    await item.trigger('click')
    await item.trigger('keydown', { key: 'Enter' })

    expect(wrapper.emitted('select')).toHaveLength(2)
  })

  it('keeps population progress visible once a room is unlocked', () => {
    const vaultStore = useVaultStore()
    vaultStore.loadedVaults['vault-1'] = { bottle_caps: 1000, dweller_count: 10 } as never
    const wrapper = mount(RoomMenuItem, {
      props: { room: { ...room, population_required: 10 } },
    })

    const progress = wrapper.find('[data-slot="progress"]')
    expect(progress.exists()).toBe(true)
    expect(progress.attributes('aria-valuenow')).toBe('100')

    const rows = wrapper.findAll('.room-detail-row')
    expect(rows).toHaveLength(2)
    expect(rows[0].find('.room-category').exists()).toBe(true)
    expect(rows[0].find('.room-size').exists()).toBe(true)
    expect(rows[1].find('.room-cost').exists()).toBe(true)
    expect(rows[1].find('.room-population').exists()).toBe(true)

    const details = Array.from(wrapper.find('.room-details').element.children)
    expect(details.indexOf(rows[1].element)).toBeLessThan(details.indexOf(progress.element))
  })

  it('anchors the Living room option for the onboarding tour', () => {
    const living = mount(RoomMenuItem, { props: { room: { ...room, name: 'Living room' } } })
    expect(living.find('[data-onboarding="build-living-room"]').exists()).toBe(true)

    const other = mount(RoomMenuItem, { props: { room } })
    expect(other.find('[data-onboarding]').exists()).toBe(false)
  })

  it('shows the station category icon when a response room has no artwork', () => {
    const wrapper = mount(RoomMenuItem, {
      props: { room: { ...room, name: 'Response Station', category: 'response', image_url: null } },
    })

    expect(wrapper.find('.room-icon img').exists()).toBe(false)
    expect(wrapper.find('.room-icon [data-icon="mdi:shield-account"]').exists()).toBe(true)
  })

  it('renders all four room detail rows', () => {
    const wrapper = mount(RoomMenuItem, {
      props: { room: { ...room, population_required: 10 } },
    })

    const details = wrapper.findAll('.room-category, .room-cost, .room-population, .room-size')
    expect(details).toHaveLength(4)
  })
})

describe('RoomMenu search', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    useRoomStore().availableRooms = [room, { ...room, name: 'Living room', category: 'capacity' }]
    useVaultStore().loadedVaults['vault-1'] = { bottle_caps: 1000, dweller_count: 10 } as never
  })

  it('filters by name and category, ignores case and whitespace, and recovers from no results', async () => {
    const wrapper = mount(RoomMenu)
    const search = wrapper.get('input[aria-label="Search rooms"]')
    await search.setValue('  LIVING  ')
    expect(wrapper.findAll('.room-menu-item')).toHaveLength(1)
    expect(wrapper.find('[data-onboarding="build-living-room"]').exists()).toBe(true)
    await search.setValue('living room')
    expect(wrapper.get('.room-name').text()).toContain('Living room')
    await search.setValue('PRODUCTION')
    expect(wrapper.findAll('.room-menu-item')).toHaveLength(1)
    expect(wrapper.text()).toContain('Power Generator')
    await search.setValue('missing room')
    expect(wrapper.findAll('.room-menu-item')).toHaveLength(0)
    expect(wrapper.text()).toContain('No rooms match')
    await wrapper.get('button[aria-label="Clear room search"]').trigger('click')
    expect(wrapper.findAll('.room-menu-item')).toHaveLength(2)
    wrapper.unmount()
  })

  it('preserves keyboard room selection after filtering', async () => {
    const wrapper = mount(RoomMenu)
    await wrapper.get('input[aria-label="Search rooms"]').setValue('Living Quarters')
    await wrapper.get('[data-onboarding="build-living-room"]').trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('roomSelected')?.[0]?.[0]).toMatchObject({ name: 'Living room' })
    wrapper.unmount()
  })
})
