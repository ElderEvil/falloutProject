import { describe, expect, it } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import StakeDuelDialog from '@/modules/envoy/components/StakeDuelDialog.vue'
import DwellerPartyPicker from '@/modules/pvp/components/DwellerPartyPicker.vue'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'
import type { EnvoySignal } from '@/modules/envoy/models/envoy'

function dweller(id: string): DwellerShort {
  return { id, display_name: id, name: id, level: 3 } as unknown as DwellerShort
}

const signal = {
  vault_id: 'vault-b',
  number: 202,
  owner_username: 'Overseer',
  status: 'war',
  standing: -25,
} as unknown as EnvoySignal

function mountDialog(roster: DwellerShort[]) {
  return mount(StakeDuelDialog, {
    props: { open: true, signal, roster },
    global: {
      stubs: {
        TerminalModal: { template: '<div><slot /><slot name="footer" /></div>' },
        TerminalModalActions: {
          props: ['confirmDisabled'],
          emits: ['confirm', 'cancel'],
          template: '<div><button data-test="confirm" :disabled="confirmDisabled" @click="$emit(\'confirm\')" /></div>',
        },
        Alert: { template: '<div><slot /></div>' },
        AlertTitle: { template: '<div><slot /></div>' },
        AlertDescription: { template: '<div><slot /></div>' },
        Icon: true,
      },
    },
  })
}

describe('StakeDuelDialog', () => {
  it('drops a selection whose dweller leaves the roster instead of submitting a hidden id', async () => {
    const wrapper = mountDialog([dweller('a'), dweller('b'), dweller('c')])
    const picker = wrapper.findComponent(DwellerPartyPicker)

    // The player edits the party by hand: a and b are chosen.
    picker.vm.$emit('update:selectedIds', ['a', 'b'])
    await wrapper.vm.$nextTick()

    // Then 'a' leaves the vault — dies, transfers, whatever the roster says.
    await wrapper.setProps({ roster: [dweller('b'), dweller('c')] })
    await wrapper.vm.$nextTick()

    expect(picker.props('selectedIds')).toEqual(['b'])
    await wrapper.find('[data-test="confirm"]').trigger('click')
    expect(wrapper.emitted('confirm')?.[0]).toEqual([['b']])
  })

  it('disables confirm when every selected dweller has left', async () => {
    const wrapper = mountDialog([dweller('a')])
    const picker = wrapper.findComponent(DwellerPartyPicker)
    picker.vm.$emit('update:selectedIds', ['a'])
    await wrapper.vm.$nextTick()

    await wrapper.setProps({ roster: [] })
    await wrapper.vm.$nextTick()

    expect(wrapper.find('[data-test="confirm"]').attributes('disabled')).toBeDefined()
  })
})
