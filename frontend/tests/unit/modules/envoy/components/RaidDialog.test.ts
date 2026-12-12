import { describe, expect, it, vi } from 'vite-plus/test'
import { createIconifyMock } from '../../../helpers/mocks'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import RaidDialog from '@/modules/envoy/components/RaidDialog.vue'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'

vi.mock('@iconify/vue/offline', () => createIconifyMock())

const roster = [
  {
    id: 'd1',
    first_name: 'Ada',
    last_name: '',
    level: 5,
    status: 'idle',
    combat_power: 20,
  } as DwellerShort,
]
const signal = { number: 12, owner_username: 'ada' }

/** Mounted closed: opening is a real transition, and that is what seeds and focuses the sheet. */
const mountDialog = (props: Record<string, unknown> = {}): VueWrapper =>
  mount(RaidDialog, {
    props: { open: false, signal, roster, ...props },
    attachTo: document.body,
    global: {
      stubs: {
        TerminalModal: {
          name: 'TerminalModal',
          template: '<section><slot /><slot name="footer" /></section>',
        },
      },
    },
  })

async function openSheet(wrapper: VueWrapper): Promise<void> {
  await wrapper.setProps({ open: true })
  await nextTick()
}

function button(wrapper: VueWrapper, label: string) {
  const match = wrapper.findAll('button').find((candidate) => candidate.text().includes(label))
  expect(match, `button containing ${label}`).toBeTruthy()
  return match!
}

const acknowledgement = (wrapper: VueWrapper) => wrapper.find('#raid-lethal-ack')

describe('RaidDialog — lethal rules', () => {
  it('holds the send behind an acknowledgement on a survival raid', async () => {
    const wrapper = mountDialog({ lethal: true })
    await openSheet(wrapper)

    expect(wrapper.text()).toContain('LETHAL RULES')
    expect(wrapper.text()).toContain('KILLS PERMANENTLY')
    const gate = acknowledgement(wrapper)
    expect(gate.attributes('aria-describedby')).toBe('raid-lethal-terms')
    expect(gate.attributes('aria-pressed')).toBe('false')
    expect(wrapper.find('#raid-lethal-terms').attributes('role')).toBe('alert')
    expect(button(wrapper, 'SEND RAID').attributes('disabled')).toBeDefined()

    await button(wrapper, 'SEND RAID').trigger('click')
    expect(wrapper.emitted('confirm')).toBeUndefined()

    await gate.trigger('click')
    expect(acknowledgement(wrapper).attributes('aria-pressed')).toBe('true')
    expect(button(wrapper, 'SEND RAID').attributes('disabled')).toBeUndefined()
    await button(wrapper, 'SEND RAID').trigger('click')
    expect(wrapper.emitted('confirm')).toEqual([[['d1']]])

    wrapper.unmount()
  })

  it('leaves a standard vault one click from the send', async () => {
    const wrapper = mountDialog({ lethal: false })
    await openSheet(wrapper)

    expect(wrapper.text()).not.toContain('LETHAL RULES')
    expect(acknowledgement(wrapper).exists()).toBe(false)
    expect(button(wrapper, 'SEND RAID').attributes('disabled')).toBeUndefined()

    await button(wrapper, 'SEND RAID').trigger('click')
    expect(wrapper.emitted('confirm')).toEqual([[['d1']]])

    wrapper.unmount()
  })

  it('puts focus on the gate rather than on SEND RAID', async () => {
    const wrapper = mountDialog({ lethal: true })
    await openSheet(wrapper)

    expect(document.activeElement).toBe(acknowledgement(wrapper).element)

    wrapper.unmount()
  })

  it('drops the acknowledgement when the sheet is reopened', async () => {
    const wrapper = mountDialog({ lethal: true })
    await openSheet(wrapper)
    await acknowledgement(wrapper).trigger('click')
    expect(button(wrapper, 'SEND RAID').attributes('disabled')).toBeUndefined()

    await wrapper.setProps({ open: false })
    await openSheet(wrapper)

    expect(acknowledgement(wrapper).text()).toContain('I UNDERSTAND')
    expect(acknowledgement(wrapper).attributes('aria-pressed')).toBe('false')
    expect(button(wrapper, 'SEND RAID').attributes('disabled')).toBeDefined()

    wrapper.unmount()
  })
})
