import { describe, expect, it, vi } from 'vite-plus/test'
import { createIconifyMock } from '../../../helpers/mocks'
import { mount } from '@vue/test-utils'
import FilingInbox from '@/modules/envoy/components/FilingInbox.vue'
import type { EnvoyFiling } from '@/modules/envoy/models/envoy'

vi.mock('@iconify/vue/offline', () => createIconifyMock())

function filing(overrides: Partial<EnvoyFiling> = {}): EnvoyFiling {
  return {
    filing_id: 'filing-1',
    kind: 'HAIL',
    status: 'PENDING',
    from_vault_id: 'vault-2',
    to_vault_id: 'vault-1',
    terms: {},
    incoming: true,
    created_at: '2026-01-01T00:00:00Z',
    expires_at: '2026-01-03T00:00:00Z',
    responded_at: null,
    ...overrides,
  }
}

const vaultLabel = (vaultId: string) => (vaultId === 'vault-2' ? 'VAULT 2' : `VAULT ${vaultId}`)

const mountInbox = (filings: EnvoyFiling[], props: Record<string, unknown> = {}) =>
  mount(FilingInbox, { props: { filings, vaultLabel, ...props } })

function button(wrapper: ReturnType<typeof mountInbox>, label: string) {
  const match = wrapper.findAll('button').find((candidate) => candidate.text().includes(label))
  expect(match, `button containing ${label}`).toBeTruthy()
  return match!
}

describe('FilingInbox', () => {
  it('renders a treaty filing by kind, distinct from a hail', () => {
    const wrapper = mountInbox([
      filing({ filing_id: 'filing-accord', kind: 'ACCORD' }),
      filing({ filing_id: 'filing-hail', kind: 'HAIL' }),
    ])

    expect(wrapper.text()).toContain('TRADE PACT FROM VAULT 2')
    expect(wrapper.text()).toContain('TREATY')
    expect(wrapper.text()).toContain('HAIL FROM VAULT 2')
    expect(wrapper.text()).toContain('the trade gate opens')
  })

  it('labels a ceasefire offer as the truce that stops the war drain', () => {
    const wrapper = mountInbox([filing({ kind: 'CEASEFIRE' })])

    expect(wrapper.text()).toContain('TRUCE')
    expect(wrapper.text()).toContain('stops the war drain')
  })

  it('keeps the accept and refuse affordances for a treaty filing', async () => {
    const treaty = filing({ kind: 'COMPACT' })
    const wrapper = mountInbox([treaty])

    await button(wrapper, 'ACCEPT').trigger('click')
    await button(wrapper, 'REFUSE').trigger('click')

    expect(wrapper.emitted('respond')).toEqual([
      [treaty, true],
      [treaty, false],
    ])
  })

  it('disables both answers while an action is in flight', () => {
    const wrapper = mountInbox([filing({ kind: 'ACCORD' })], { busy: true })

    expect(button(wrapper, 'ACCEPT').attributes('disabled')).toBeDefined()
    expect(button(wrapper, 'REFUSE').attributes('disabled')).toBeDefined()
  })

  it('heads the section with the count and renders nothing once the tray is empty', () => {
    expect(mountInbox([filing({ kind: 'HAIL' })]).text()).toContain('WAITING FOR YOUR ANSWER · 1')
    expect(mountInbox([]).find('section').exists()).toBe(false)
  })
})
