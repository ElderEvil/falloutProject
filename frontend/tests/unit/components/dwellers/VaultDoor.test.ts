import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import VaultDoor from '@/modules/dwellers/components/VaultDoor.vue'
import VaultActor from '@/modules/dwellers/components/VaultActor.vue'
import { dwellerRigModel } from '@/modules/dwellers/models/dwellerRig'
import { makeDweller } from '../../helpers/dwellerFixtures'

vi.mock('@iconify/vue/offline', () => ({
  Icon: { props: ['icon'], template: '<span :data-icon="icon" />' },
}))

enableAutoUnmount(afterEach)

beforeEach(() => {
  setActivePinia(createPinia())
})

describe('VaultDoor', () => {
  it('mounts an animated rig anchor for each returning explorer', () => {
    const explorer = makeDweller({
      id: 'explorer-1',
      first_name: 'Ada',
      status: 'exploring',
      thumbnail_url: '/static/dweller_thumbnails/base/ada.webp',
    })
    const wrapper = mount(VaultDoor, { props: { explorers: [explorer] } })
    const anchor = wrapper.get('[data-explorer="explorer-1"]')

    expect(wrapper.findComponent(VaultActor).props('model')).toBe(dwellerRigModel(explorer))
    expect(anchor.find('canvas[data-body]').exists()).toBe(true)
    expect(anchor.find('img').exists()).toBe(true)
    expect(anchor.attributes('aria-hidden')).toBe('true')
  })

  it('animates a non-human explorer over the portrait anchor', () => {
    const explorer = makeDweller({
      id: 'explorer-2',
      first_name: 'Ghoul',
      status: 'exploring',
      thumbnail_url: '/static/dweller_thumbnails/base/ghoul.webp',
      visual_attributes: { race: 'ghoul', state_of_being: 'sane' },
    })
    const wrapper = mount(VaultDoor, { props: { explorers: [explorer] } })
    const anchor = wrapper.get('[data-explorer="explorer-2"]')

    expect(wrapper.findComponent(VaultActor).props('model')).toBe('ghoul-female-sane')
    expect(anchor.find('canvas').exists()).toBe(true)
    expect(anchor.find('img').exists()).toBe(true)
  })
})
