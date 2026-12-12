import { describe, expect, it } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import RaidList from '@/modules/envoy/components/RaidList.vue'
import type { Raid } from '@/modules/envoy/models/envoy'

function raid(overrides: Partial<Raid> = {}): Raid {
  return {
    raid_id: 'raid-1',
    attacker_vault_id: 'vault-1',
    defender_vault_id: 'vault-3',
    target_vault_id: 'vault-3',
    target_number: 7,
    target_name: 'Vault 007',
    incoming: false,
    status: 'TRAVELLING',
    resolves_at: '2099-01-05T00:00:00Z',
    outcome: null,
    loot_caps: 0,
    loot_item: null,
    loot_carrier: null,
    casualties: [],
    journal: null,
    created_at: '2026-01-04T00:00:00Z',
    resolved_at: null,
    ...overrides,
  }
}

describe('RaidList', () => {
  it('shows the empty state', () => {
    const wrapper = mount(RaidList, { props: { raids: [] } })
    expect(wrapper.text()).toContain('NO RAIDS')
  })

  it('names a raid in the field and its return time', () => {
    const wrapper = mount(RaidList, { props: { raids: [raid()] } })
    const text = wrapper.text()
    expect(text).toContain('RAIDING VAULT 007')
    expect(text).toContain('Returns')
    expect(text).not.toContain('No losses')
  })

  it('reads an incoming win as a raid on your vault', () => {
    const wrapper = mount(RaidList, {
      props: {
        raids: [
          raid({
            incoming: true,
            status: 'RESOLVED',
            outcome: 'attacker',
            loot_caps: 120,
            casualties: ['Ada'],
          }),
        ],
      },
    })
    const text = wrapper.text()
    expect(text).toContain('YOUR VAULT WAS RAIDED')
    expect(text).toContain('120 caps')
    expect(text).toContain('Lost: Ada')
  })

  it('names the raider who carried the salvage home', () => {
    const wrapper = mount(RaidList, {
      props: {
        raids: [
          raid({
            status: 'RESOLVED',
            outcome: 'attacker',
            loot_caps: 100,
            loot_item: 'Scrap Metal',
            loot_carrier: 'Ada',
          }),
        ],
      },
    })

    expect(wrapper.text()).toContain('Scrap Metal (Ada)')
  })

  it('reads a lost outgoing raid and calls out no losses', () => {
    const wrapper = mount(RaidList, {
      props: { raids: [raid({ status: 'RESOLVED', outcome: 'defender' })] },
    })
    const text = wrapper.text()
    expect(text).toContain('RAID LOST')
    expect(text).toContain('No losses')
  })

  it('replays a settled fight from its journal', async () => {
    const wrapper = mount(RaidList, {
      props: {
        raids: [
          raid({
            status: 'RESOLVED',
            outcome: 'attacker',
            resolved_at: '2026-01-04T01:00:00Z',
            journal: [
              { kind: 'hit', side: 'challenger', message: 'Ada hits Bo for 10.' },
              { kind: 'outcome', side: 'challenger', message: 'Vault 1 wins.' },
            ],
          }),
        ],
      },
    })

    const toggle = wrapper.get('button')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    await toggle.trigger('click')

    expect(wrapper.text()).toContain('Ada hits Bo for 10.')
    expect(wrapper.text()).toContain('Vault 1 wins.')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    await toggle.trigger('click')
    expect(wrapper.text()).not.toContain('Ada hits Bo for 10.')
  })
})
