import { describe, expect, it, vi } from 'vite-plus/test'
import { createToastMock } from '../../../helpers/mocks'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { Select } from '@/core/components/ui/select'
import SignalList from '@/modules/envoy/components/SignalList.vue'
import HolotapeDeck from '@/modules/envoy/components/HolotapeDeck.vue'
import type { EnvoySignal } from '@/modules/envoy/models/envoy'

const api = vi.hoisted(() => ({ tapes: vi.fn(), sendTape: vi.fn(), eraseTape: vi.fn() }))
const toast = createToastMock()

vi.mock('@/modules/envoy/services/envoyService', () => ({ envoyService: api }))
vi.mock('@/core/composables/useToast', () => ({ useToast: () => toast }))

const kat: EnvoySignal = {
  vault_id: 'vault-2',
  number: 88,
  owner_username: 'Kat',
  status: 'CONTACT',
  standing: 5,
  distance: 1,
  can_hail: false,
  incoming_hail: false,
  trade_locked: false,
  upkeep_per_day: 0,
  fatigue_reached: false,
}

function button(wrapper: VueWrapper, label: string) {
  const match = wrapper.findAll('button').find((candidate) => candidate.text().includes(label))
  expect(match, `button containing ${label}`).toBeTruthy()
  return match!
}

describe('holotape hand-off', () => {
  it('addresses the deck at the vault whose card asked for a tape', async () => {
    const list = mount(SignalList, {
      props: { signals: [kat], raids: [], vaultId: 'vault-1', awaiting: new Set<string>() },
    })

    await button(list, 'Send holotape').trigger('click')
    const handed = list.emitted('tape')?.[0]?.[0] as EnvoySignal
    expect(handed.vault_id).toBe('vault-2')

    api.tapes.mockResolvedValue([])
    const deck = mount(HolotapeDeck, {
      props: { vaultId: 'vault-1', signals: [kat], initialTarget: handed.vault_id },
    })
    await flushPromises()

    expect(deck.findComponent(Select).props('modelValue')).toBe('vault-2')
    expect(deck.text()).not.toContain('Radio line closed.')
    expect(button(deck, 'Record').attributes('disabled')).toBeUndefined()
  })
})
