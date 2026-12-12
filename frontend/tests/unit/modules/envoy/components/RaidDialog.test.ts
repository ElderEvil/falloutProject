import { describe, expect, it, vi } from 'vite-plus/test'
import { createIconifyMock } from '../../../helpers/mocks'
import { mount, type VueWrapper } from '@vue/test-utils'
import RaidDialog from '@/modules/envoy/components/RaidDialog.vue'
import TerminalModalActions from '@/core/components/common/TerminalModalActions.vue'
import type { DwellerShort } from '@/modules/dwellers/models/dweller'

vi.mock('@iconify/vue/offline', () => createIconifyMock())

function dweller(id: string, name: string): DwellerShort {
  return {
    id,
    first_name: name,
    last_name: '',
    level: 5,
    status: 'idle',
    combat_power: 20,
    health: 52,
    max_health: 80,
  } as DwellerShort
}

const roster = ['Ada', 'Bram', 'Cora', 'Dax'].map((name, index) => dweller(`d${index + 1}`, name))
const signal = { number: 42, owner_username: 'bravo' }
const loot = { pct: 10, min: 100, max: 500, itemName: 'Scrap Metal', baseXp: 17, winXp: 34 }
const ACK = 'I understand this raid can kill dwellers permanently'

// The sheet seeds its party when it opens, so mount it closed and open it in the test.
const mountDialog = async (
  props: Record<string, unknown> = {},
  options: { attachTo?: HTMLElement } = {}
) => {
  const wrapper = mount(RaidDialog, {
    props: { open: false, signal, roster, ...props },
    ...(options.attachTo ? { attachTo: options.attachTo } : {}),
    global: {
      stubs: {
        TerminalModal: {
          name: 'TerminalModal',
          template: '<section><slot /><slot name="footer" /></section>',
        },
      },
    },
  })
  await wrapper.setProps({ open: true })
  return wrapper
}

function button(wrapper: VueWrapper, label: string) {
  const match = wrapper.findAll('button').find((candidate) => candidate.text().includes(label))
  expect(match, `button containing ${label}`).toBeTruthy()
  return match!
}

describe('RaidDialog', () => {
  it('respects a smaller server limit that arrives after the initial party', async () => {
    const wrapper = await mountDialog({ lethal: false })
    await wrapper.setProps({ maxParty: 1 })
    await button(wrapper, 'SEND RAID').trigger('click')
    expect(wrapper.emitted('confirm')).toEqual([[['d1']]])
  })

  it('keeps manual picks visible and blocks an oversized launch until the player trims it', async () => {
    const wrapper = await mountDialog({ lethal: false })
    await button(wrapper, 'Bram').trigger('click')
    await button(wrapper, 'Dax').trigger('click')
    await wrapper.setProps({ maxParty: 2 })
    wrapper.findComponent(TerminalModalActions).vm.$emit('confirm')
    expect(wrapper.emitted('confirm')).toBeUndefined()
    expect(wrapper.text()).toContain('Remove')
    await button(wrapper, 'Ada').trigger('click')
    await button(wrapper, 'SEND RAID').trigger('click')
    expect(wrapper.emitted('confirm')).toEqual([[['d3', 'd4']]])
  })

  it('keeps the search separate from the party and never refills a cleared party', async () => {
    const wrapper = await mountDialog({ lethal: false })
    await wrapper.get('input').setValue('  NO MATCH ')
    expect(wrapper.text()).toContain('No dwellers match')
    expect(wrapper.text()).toContain('Power 60')
    await button(wrapper, 'Clear party').trigger('click')
    await wrapper.setProps({ roster: [...roster] })
    expect(button(wrapper, 'SEND RAID').attributes('disabled')).toBeDefined()
    await wrapper.get('input').setValue(' dAX ')
    await button(wrapper, 'Dax').trigger('click')
    await wrapper.get('input').setValue('Ada')
    await button(wrapper, 'SEND RAID').trigger('click')
    expect(wrapper.emitted('confirm')).toEqual([[['d4']]])
  })

  it('shows missing power as unknown and uses the effective health ceiling', async () => {
    const partial = { ...roster[0]!, combat_power: null, effective_max_health: 63 }
    const wrapper = await mountDialog({ roster: [partial] })
    expect(wrapper.text()).toContain('1 / 3 selected · Power —')
    expect(wrapper.text()).toContain('HP 52 / 63')
  })

  it('gates a survival launch behind the lethal acknowledgement', async () => {
    const wrapper = await mountDialog({ lethal: true, loot })

    expect(wrapper.text()).toContain('LETHAL RAID')
    expect(wrapper.text()).toContain(
      'Caps plus one Scrap Metal if storage has room — 10% of their caps, 100–500 (never more than they hold).'
    )
    expect(button(wrapper, 'SEND RAID').attributes('disabled')).toBeDefined()

    await wrapper.get(`[role="switch"]`).trigger('click')

    expect(button(wrapper, 'SEND RAID').attributes('disabled')).toBeUndefined()
    await button(wrapper, 'SEND RAID').trigger('click')
    expect(wrapper.emitted('confirm')?.[0]).toEqual([['d1', 'd2', 'd3']])
  })

  it('announces the lethal terms as an alert and ties them to the gate', async () => {
    const wrapper = await mountDialog({ lethal: true, loot })

    expect(wrapper.get('#raid-lethal-terms').attributes('role')).toBe('alert')
    expect(wrapper.get('[role="switch"]').attributes('aria-describedby')).toBe('raid-lethal-terms')

    const standard = await mountDialog({ lethal: false, loot })
    expect(standard.find('#raid-lethal-terms').exists()).toBe(false)
    expect(standard.find('[role="switch"]').exists()).toBe(false)
  })

  it('lands the keyboard on the gate when a survival sheet opens', async () => {
    const wrapper = await mountDialog({ lethal: true, loot }, { attachTo: document.body })

    expect(document.activeElement?.getAttribute('role')).toBe('switch')
    wrapper.unmount()
  })

  it('refuses to send through the dialog actions while the gate is closed', async () => {
    const wrapper = await mountDialog({ lethal: true, loot })

    wrapper.findComponent(TerminalModalActions).vm.$emit('confirm')
    await wrapper.vm.$nextTick()

    expect(wrapper.emitted('confirm')).toBeUndefined()
  })

  it('forgets the acknowledgement when the sheet closes', async () => {
    const wrapper = await mountDialog({ lethal: true, loot })
    await wrapper.get('[role="switch"]').trigger('click')
    expect(button(wrapper, 'SEND RAID').attributes('disabled')).toBeUndefined()

    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })

    expect(button(wrapper, 'SEND RAID').attributes('disabled')).toBeDefined()
  })

  it('launches a standard raid straight away and quotes caps only', async () => {
    const wrapper = await mountDialog({ lethal: false, loot })

    expect(wrapper.text()).toContain(
      'Caps only — 10% of their caps, 100–500 (never more than they hold).'
    )
    expect(wrapper.text()).toContain('17 XP on a loss or 34 XP on a win')
    expect(wrapper.text()).not.toContain('LETHAL RAID')
    expect(wrapper.find('[role="switch"]').exists()).toBe(false)
    expect(button(wrapper, 'SEND RAID').attributes('disabled')).toBeUndefined()
  })

  it('keeps the terms generic when the server config is not loaded yet', async () => {
    const wrapper = await mountDialog({ lethal: true, loot: null })

    expect(wrapper.text()).toContain('Caps plus one salvage item if storage has room')
    expect(wrapper.text()).not.toContain('XP on a win')
  })

  it('never acknowledges on behalf of the player: the switch starts off', async () => {
    const wrapper = await mountDialog({ lethal: true, loot })

    expect(wrapper.get('[role="switch"]').attributes('aria-checked')).toBe('false')
    expect(button(wrapper, 'SEND RAID').attributes('disabled')).toBeDefined()
  })

  it('labels the acknowledgement so it is not read as the launch action', async () => {
    const wrapper = await mountDialog({ lethal: true, loot })

    expect(wrapper.get(`[aria-label="${ACK}"]`).exists()).toBe(true)
    expect(button(wrapper, 'SEND RAID').attributes('aria-label')).not.toBe(ACK)
  })
})
