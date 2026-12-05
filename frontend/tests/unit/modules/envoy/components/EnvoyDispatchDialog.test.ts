import { describe, expect, it, vi } from 'vite-plus/test'
import { createIconifyMock } from '../../../helpers/mocks'
import { mount } from '@vue/test-utils'
import EnvoyDispatchDialog from '@/modules/envoy/components/EnvoyDispatchDialog.vue'
import {
  hailDispatchContent,
  treatyDispatchContent,
} from '@/modules/envoy/components/envoyDispatchContent'
import type { EnvoySignal } from '@/modules/envoy/models/envoy'

vi.mock('@iconify/vue', () => createIconifyMock())

function signal(overrides: Partial<EnvoySignal> = {}): EnvoySignal {
  return {
    vault_id: 'vault-2',
    number: 12,
    owner_username: 'ada',
    status: 'CONTACT',
    standing: 10,
    distance: 1.5,
    can_hail: false,
    incoming_hail: false,
    trade_locked: false,
    upkeep_per_day: 0,
    ...overrides,
  }
}

const mountDialog = (props: Record<string, unknown> = {}) =>
  mount(EnvoyDispatchDialog, {
    props: {
      ...hailDispatchContent(48),
      open: true,
      signal: signal(),
      ...props,
    },
    global: {
      stubs: {
        TerminalModal: {
          name: 'TerminalModal',
          template: '<section><slot /><slot name="footer" /></section>',
        },
      },
    },
  })

function button(wrapper: ReturnType<typeof mountDialog>, label: string) {
  const match = wrapper.findAll('button').find((candidate) => candidate.text().includes(label))
  expect(match, `button containing ${label}`).toBeTruthy()
  return match!
}

describe('EnvoyDispatchDialog — hail', () => {
  it('shows the canned dispatch, cost and server expiry with no free-text field', () => {
    const wrapper = mountDialog({ signal: signal({ status: 'UNMET', can_hail: true }) })

    expect(wrapper.text()).toContain('VAULT 12')
    expect(wrapper.text()).toContain('CANNED DISPATCH')
    expect(wrapper.text()).toContain('EMERGENCY BAND 47.2')
    expect(wrapper.text()).toContain('0 CAPS')
    expect(wrapper.text()).toContain('48 H')
    expect(wrapper.find('input, textarea').exists()).toBe(false)
  })

  it('confirms exactly once per press', async () => {
    const wrapper = mountDialog()

    await button(wrapper, 'TRANSMIT').trigger('click')

    expect(wrapper.emitted('confirm')).toHaveLength(1)
  })

  it('shows the server refusal inside the dialog', () => {
    const wrapper = mountDialog({ error: 'A hail is already waiting for an answer.' })

    expect(wrapper.text()).toContain('TRANSMISSION REFUSED')
    expect(wrapper.text()).toContain('A hail is already waiting for an answer.')
  })
})

describe('EnvoyDispatchDialog — treaty', () => {
  const treaty = (props: Record<string, unknown> = {}) =>
    mountDialog({ ...treatyDispatchContent('ACCORD', 300, 7), ...props })

  it('names the target and the daily upkeep of the offered rung', () => {
    const wrapper = treaty()

    expect(wrapper.text()).toContain('VAULT 12 · OVERSEER ada')
    expect(wrapper.text()).toContain('An accord opens the trade gate')
    expect(wrapper.text()).toContain('UPKEEP')
    expect(wrapper.text()).toContain('300 CAPS/DAY')
  })

  it('quotes the war drain a ceasefire would stop and its truce window', () => {
    const wrapper = mountDialog({ ...treatyDispatchContent('CEASEFIRE', 40, 7) })

    expect(wrapper.text()).toContain('WAR DRAIN')
    expect(wrapper.text()).toContain('40 CAPS/DAY')
    expect(wrapper.text()).toContain('7 DAYS')
  })

  it('describes the compact as the higher rung of the ladder', () => {
    const wrapper = mountDialog({ ...treatyDispatchContent('COMPACT', 1500, 7) })

    expect(wrapper.text()).toContain('A compact is the top of the ladder')
    expect(wrapper.text()).toContain('1500 CAPS/DAY')
  })

  it('files the filing only after the confirm action', async () => {
    const wrapper = treaty()

    await button(wrapper, 'FILE ACCORD').trigger('click')

    expect(wrapper.emitted('confirm')).toHaveLength(1)
  })

  it('disables the filing while an action is in flight', () => {
    const wrapper = treaty({ busy: true })

    expect(button(wrapper, 'FILE ACCORD').attributes('disabled')).toBeDefined()
  })

  it('shows the server reason when the filing is refused', () => {
    const wrapper = treaty({ error: 'That pair is already at war.' })

    expect(wrapper.text()).toContain('FILING REFUSED')
    expect(wrapper.text()).toContain('That pair is already at war.')
  })

  it('closes through the cancel affordance', async () => {
    const wrapper = treaty()

    await button(wrapper, 'CANCEL').trigger('click')

    expect(wrapper.emitted('update:open')).toEqual([[false]])
  })
})

describe('EnvoyDispatchDialog — shell', () => {
  it('renders a body block passed through the default slot', () => {
    const wrapper = mount(EnvoyDispatchDialog, {
      props: { ...hailDispatchContent(48), open: true, signal: signal() },
      slots: { default: '<div data-test="party-picker">party</div>' },
      global: {
        stubs: {
          TerminalModal: {
            name: 'TerminalModal',
            template: '<section><slot /><slot name="footer" /></section>',
          },
        },
      },
    })

    expect(wrapper.find('[data-test="party-picker"]').text()).toBe('party')
  })
})

describe('EnvoyDispatchDialog — real terminal shell', () => {
  // The deleted HailDialog suite mounted the real TerminalModal; stubbing it
  // here would leave the shell's own wiring (title, close affordance) untested.
  const mountWithShell = (props: Record<string, unknown> = {}) =>
    mount(EnvoyDispatchDialog, {
      props: { ...hailDispatchContent(48), open: true, signal: signal(), ...props },
      global: { stubs: { Teleport: { template: '<div><slot /></div>' } } },
    })

  it('renders the title and the close affordance through the shared shell', () => {
    const wrapper = mountWithShell()

    expect(wrapper.text()).toContain('TRANSMIT HAIL')
    expect(wrapper.find('[data-slot="dialog-close"]').exists()).toBe(true)
  })

  it('withdraws the close affordance while the filing is in flight', () => {
    const wrapper = mountWithShell({ busy: true })

    expect(wrapper.find('[data-slot="dialog-close"]').exists()).toBe(false)
  })
})
