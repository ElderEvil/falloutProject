import { describe, expect, it } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import { createCabinet, createLocation } from '../../helpers/mapFixtures'
import { Progress } from '@/core/components/ui/progress'
import CollectibleSetsPanel from '@/modules/map/components/CollectibleSetsPanel.vue'

const sets = [
  {
    set: 'magazines',
    name: 'Magazines',
    bonus_label: '+1 SPECIAL per magazine',
    items: [],
    held: 2,
    required: 3,
    active: false,
  },
  {
    set: 'comics',
    name: 'Comics',
    bonus_label: '+10% expedition caps',
    items: [],
    held: 4,
    required: 4,
    active: true,
  },
]

describe('CollectibleSetsPanel', () => {
  it('links only discovered missing pieces to their corresponding sites', async () => {
    const site = createLocation({ name: 'Poseidon Energy' })
    const locations = [
      site,
      createLocation({ id: 'claimed' }),
      createLocation({ id: 'hidden', name: 'Secret', is_unlocked: false }),
    ]
    const wrapper = mount(CollectibleSetsPanel, { props: { sets: [createCabinet()], locations } })
    expect(wrapper.text()).not.toContain('Secret')
    expect(wrapper.findAll('button')).toHaveLength(1)
    expect(wrapper.get('button').text()).toContain(site.name)
    await wrapper.get('button').trigger('click')
    expect(wrapper.emitted('locate')).toEqual([[site]])
  })

  it('shows each set progress and marks a completed set as active', () => {
    const wrapper = mount(CollectibleSetsPanel, { props: { sets, locations: [] } })

    expect(wrapper.text()).toContain('Magazines')
    expect(wrapper.text()).toContain('2 / 3')
    expect(wrapper.text()).toContain('Comics')
    expect(wrapper.text()).toContain('4 / 4')
    expect(wrapper.findAllComponents(Progress).map((bar) => bar.props('modelValue'))).toEqual([
      67, 100,
    ])
  })

  it('only marks a set whose bonus is being paid', () => {
    const wrapper = mount(CollectibleSetsPanel, { props: { sets, locations: [] } })

    expect(wrapper.findAll('.set-active')).toHaveLength(1)
    expect(wrapper.find('.set-active').text()).toBe('Bonus active')
  })
})
