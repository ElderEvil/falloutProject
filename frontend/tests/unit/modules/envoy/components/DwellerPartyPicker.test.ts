import { describe, expect, it } from 'vite-plus/test'
import { mount, type VueWrapper } from '@vue/test-utils'
import DwellerPartyPicker from '@/modules/envoy/components/DwellerPartyPicker.vue'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'

function dweller(id: string, name: string, status = 'idle'): DwellerShort {
  return {
    id,
    first_name: name,
    last_name: '',
    level: 5,
    status,
    combat_power: 20,
  } as DwellerShort
}

const roster = ['Ada', 'Bram', 'Cora', 'Dax'].map((name, index) => dweller(`d${index + 1}`, name))

function button(wrapper: VueWrapper, label: string) {
  const match = wrapper.findAll('button').find((candidate) => candidate.text().includes(label))
  expect(match, `button containing ${label}`).toBeTruthy()
  return match!
}

describe('DwellerPartyPicker', () => {
  it('selects and deselects names up to the party cap', async () => {
    const wrapper = mount(DwellerPartyPicker, {
      props: { roster, selectedIds: ['d1', 'd2', 'd3'] },
    })

    expect(wrapper.text()).toContain('3 / 3 selected')
    // A full party locks the names outside it rather than silently swapping one out.
    expect(button(wrapper, 'Dax').attributes('disabled')).toBeDefined()

    await button(wrapper, 'Bram').trigger('click')

    expect(wrapper.emitted('update:selectedIds')).toEqual([[['d1', 'd3']]])
  })

  it('ignores a click past the cap and when disabled', async () => {
    const full = mount(DwellerPartyPicker, {
      props: { roster, selectedIds: ['d1', 'd2', 'd3'] },
    })
    await button(full, 'Dax').trigger('click')
    expect(full.emitted('update:selectedIds')).toBeUndefined()

    const held = mount(DwellerPartyPicker, {
      props: { roster, selectedIds: ['d1'], disabled: true },
    })
    await button(held, 'Bram').trigger('click')
    expect(held.emitted('update:selectedIds')).toBeUndefined()
  })

  it('waits for the roster before claiming no one is available', () => {
    const loading = mount(DwellerPartyPicker, {
      props: { roster: [], selectedIds: [], loading: true },
    })
    expect(loading.text()).not.toContain('No living dwellers are available.')

    const empty = mount(DwellerPartyPicker, { props: { roster: [], selectedIds: [] } })
    expect(empty.text()).toContain('No living dwellers are available.')
  })
})
