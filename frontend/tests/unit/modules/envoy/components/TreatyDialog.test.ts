import { describe, expect, it, vi } from 'vite-plus/test'
import { createIconifyMock } from '../../../helpers/mocks'
import { mount } from '@vue/test-utils'
import TreatyDialog from '@/modules/envoy/components/TreatyDialog.vue'
import type { EnvoySignal, TreatyKind } from '@/modules/envoy/models/envoy'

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

interface DialogProps {
  open: boolean
  signal: EnvoySignal | null
  kind: TreatyKind
  upkeepPerDay: number
  ceasefireDays: number
  busy?: boolean
  error?: string | null
}

const mountDialog = (overrides: Partial<DialogProps> = {}) =>
  mount(TreatyDialog, {
    props: {
      open: true,
      signal: signal(),
      kind: 'ACCORD',
      upkeepPerDay: 300,
      ceasefireDays: 7,
      ...overrides,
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

describe('TreatyDialog', () => {
  it('names the target and the daily upkeep of the offered rung', () => {
    const wrapper = mountDialog()

    expect(wrapper.text()).toContain('VAULT 12 · OVERSEER ada')
    expect(wrapper.text()).toContain('UPKEEP')
    expect(wrapper.text()).toContain('300 CAPS/DAY')
  })

  it('quotes the war drain a ceasefire would stop and its truce window', () => {
    const wrapper = mountDialog({ kind: 'CEASEFIRE', upkeepPerDay: 40 })

    expect(wrapper.text()).toContain('WAR DRAIN')
    expect(wrapper.text()).toContain('40 CAPS/DAY')
    expect(wrapper.text()).toContain('7 DAYS')
  })

  it('describes the compact as the higher rung of the ladder', () => {
    const wrapper = mountDialog({ kind: 'COMPACT', upkeepPerDay: 1500 })

    expect(wrapper.text()).toContain('A compact is the top of the ladder')
    expect(wrapper.text()).toContain('1500 CAPS/DAY')
  })

  it('files the filing only after the confirm action', async () => {
    const wrapper = mountDialog()

    await button(wrapper, 'FILE ACCORD').trigger('click')

    expect(wrapper.emitted('confirm')).toHaveLength(1)
  })

  it('disables the filing while an action is in flight', () => {
    const wrapper = mountDialog({ busy: true })

    expect(button(wrapper, 'FILE ACCORD').attributes('disabled')).toBeDefined()
  })

  it('shows the server reason when the filing is refused', () => {
    const wrapper = mountDialog({ error: 'That pair is already at war.' })

    expect(wrapper.text()).toContain('FILING REFUSED')
    expect(wrapper.text()).toContain('That pair is already at war.')
  })

  it('closes through the cancel affordance', async () => {
    const wrapper = mountDialog()

    await button(wrapper, 'CANCEL').trigger('click')

    expect(wrapper.emitted('update:open')).toEqual([[false]])
  })
})
