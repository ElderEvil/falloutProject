import { describe, expect, it, vi } from 'vite-plus/test'
import { createIconifyMock } from '../../../helpers/mocks'
import { mount, type VueWrapper } from '@vue/test-utils'
import SignalList from '@/modules/envoy/components/SignalList.vue'
import type { EnvoySignal } from '@/modules/envoy/models/envoy'

vi.mock('@iconify/vue/offline', () => createIconifyMock())

function signal(overrides: Partial<EnvoySignal> = {}): EnvoySignal {
  return {
    vault_id: 'vault-2',
    number: 65,
    owner_username: 'Radio0',
    status: 'CONTACT',
    standing: 5,
    distance: 1,
    can_hail: false,
    incoming_hail: false,
    trade_locked: false,
    upkeep_per_day: 0,
    fatigue_reached: false,
    ...overrides,
  }
}

const kat = signal({ vault_id: 'signal-kat', number: 88, owner_username: 'Kat' })
const ada = signal({ vault_id: 'signal-ada', number: 66, owner_username: 'Ada' })

const mountList = (signals: EnvoySignal[], props: Record<string, unknown> = {}) =>
  mount(SignalList, {
    props: { signals, raids: [], vaultId: 'vault-1', awaiting: new Set<string>(), ...props },
  })

function button(wrapper: VueWrapper, label: string) {
  const match = wrapper.findAll('button').find((candidate) => candidate.text().includes(label))
  expect(match, `button containing ${label}`).toBeTruthy()
  return match!
}

const search = (wrapper: VueWrapper) => wrapper.find('input[type="search"]')

describe('SignalList search', () => {
  it('matches a name case-insensitively and a vault number typed any way', async () => {
    const wrapper = mountList([kat, ada])

    await search(wrapper).setValue(' kAt ')
    expect(wrapper.text()).toContain('Kat')
    expect(wrapper.text()).not.toContain('Ada')
    expect(wrapper.text()).toContain('1 SIGNAL')

    for (const typed of ['vault 66', 'Vault 66', '#066', '66']) {
      await search(wrapper).setValue(typed)
      expect(wrapper.text(), `searching ${typed}`).toContain('Ada')
      expect(wrapper.text(), `searching ${typed}`).not.toContain('Kat')
    }
  })

  it('says when nothing matches and clears the search from there', async () => {
    const wrapper = mountList([kat, ada])

    await search(wrapper).setValue('nobody')
    expect(wrapper.text()).toContain('No matching signals')

    await button(wrapper, 'Clear search').trigger('click')
    expect(wrapper.text()).toContain('Kat')
    expect(wrapper.text()).toContain('Ada')
  })

  it('explains an empty band', () => {
    const wrapper = mountList([])

    expect(wrapper.text()).toContain('NO SIGNALS')
  })

  it('explains a vault number the map reported but the relay has never heard of', async () => {
    const wrapper = mountList([kat], { initialNumber: '88' })

    expect((search(wrapper).element as HTMLInputElement).value).toBe('Vault 88')
    expect(wrapper.text()).toContain('Kat')

    const unknown = mountList([kat], { initialNumber: '99' })
    expect(unknown.text()).toContain('Vault 99 is outside your radio contacts')

    await button(unknown, 'Show all signals').trigger('click')
    expect(unknown.text()).toContain('Kat')
  })
})
