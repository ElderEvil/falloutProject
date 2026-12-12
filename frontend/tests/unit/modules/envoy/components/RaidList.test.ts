import { describe, expect, it } from 'vite-plus/test'
import { mount, RouterLinkStub } from '@vue/test-utils'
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
    xp_per_survivor: 0,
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
  it('links each injured survivor once by ID and keeps recovered casualties in the log', async () => {
    const guard = { id: 'guard', display_name: 'Ada', health: 25, effective_max_health: 90 }
    const other = { ...guard, id: 'other', health: 70 }
    const report = raid({
      incoming: true,
      status: 'RESOLVED',
      casualties: ['Ada'],
      injured: [guard, other],
      xp_per_survivor: 30,
    })
    const wrapper = mount(RaidList, {
      props: { raids: [report, { ...report, raid_id: 'older' }], lethal: false },
      global: { stubs: { RouterLink: RouterLinkStub } },
    })
    const links = wrapper.findAllComponents(RouterLinkStub)
    expect(links).toHaveLength(2)
    expect(links[0].text()).toContain('25/90 HP')
    expect(links[0].props('to')).toEqual({
      name: 'dwellerDetail',
      params: { id: 'vault-3', dwellerId: 'guard' },
      query: { from: 'raids' },
    })
    expect(links[1].props('to')).toMatchObject({ params: { dwellerId: 'other' } })
    await wrapper.setProps({ raids: [{ ...report, injured: [] }] })
    expect(wrapper.findComponent(RouterLinkStub).exists()).toBe(false)
    expect(wrapper.text()).toContain('+30 XP per survivor · Wounded: Ada')
  })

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

  it('distinguishes arrival from return and survival deaths from wounds', async () => {
    const wrapper = mount(RaidList, { props: { raids: [raid({ incoming: true })] } })
    expect(wrapper.text()).toContain('Arrives in')
    await wrapper.setProps({
      lethal: true,
      raids: [raid({ status: 'RESOLVED', casualties: ['Ada'] })],
    })
    expect(wrapper.text()).toContain('Lost: Ada')
  })

  it('reads an incoming win as a raid on your vault', () => {
    const wrapper = mount(RaidList, {
      props: {
        lethal: false,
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
    expect(text).toContain('Wounded: Ada')
    expect(text).toContain('120 caps taken')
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

  it('hands a settled fight to the viewer instead of printing the log inline', async () => {
    const resolved = raid({
      status: 'RESOLVED',
      outcome: 'attacker',
      resolved_at: '2026-01-04T01:00:00Z',
      journal: [
        { kind: 'hit', side: 'challenger', message: 'Ada hits Bo for 10.' },
        { kind: 'outcome', side: 'challenger', message: 'Vault 1 wins.' },
      ],
    })
    const wrapper = mount(RaidList, { props: { raids: [resolved] } })

    expect(wrapper.text()).not.toContain('Ada hits Bo for 10.')

    const watchButton = wrapper.get('button[aria-label="Watch the fight"]')
    expect(watchButton.text()).toContain('WATCH FIGHT')
    await watchButton.trigger('click')

    expect(wrapper.emitted('watch')).toEqual([[resolved]])
  })

  it('offers no recording while the raid is still in the field', () => {
    const wrapper = mount(RaidList, { props: { raids: [raid()] } })
    expect(wrapper.find('button[aria-label="Watch the fight"]').exists()).toBe(false)
  })
})
