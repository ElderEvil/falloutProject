import { describe, expect, it, vi } from 'vite-plus/test'
import { createIconifyMock } from '../../../helpers/mocks'
import { mount, type VueWrapper } from '@vue/test-utils'
import RaidFightViewer from '@/modules/envoy/components/RaidFightViewer.vue'
import { audioManager } from '@/core/audio/audioManager'
import type { Raid } from '@/modules/envoy/models/envoy'

vi.mock('@iconify/vue/offline', () => createIconifyMock())

const journal = [
  {
    kind: 'hit',
    side: 'challenger',
    actor: 'Ada',
    target: 'Bo',
    damage: 12,
    message: 'Ada hits Bo for 12.',
  },
  {
    kind: 'hit',
    side: 'defender',
    actor: 'Bo',
    target: 'Ada',
    damage: 7,
    message: 'Bo hits Ada for 7.',
  },
  {
    kind: 'outcome',
    side: 'challenger',
    actor: 'Vault 941',
    target: 'Vault 942',
    damage: 0,
    message: 'Vault 941 wins.',
  },
]

function raid(overrides: Partial<Raid> = {}): Raid {
  return {
    raid_id: 'raid-1',
    attacker_vault_id: 'vault-1',
    defender_vault_id: 'vault-3',
    target_vault_id: 'vault-3',
    target_number: 942,
    target_name: 'Vault 942',
    incoming: false,
    status: 'RESOLVED',
    resolves_at: '2026-01-04T00:30:00Z',
    outcome: 'attacker',
    loot_caps: 100,
    xp_per_survivor: 60,
    loot_item: 'Scrap Metal',
    loot_carrier: 'Ada',
    casualties: ['Bo'],
    journal,
    created_at: '2026-01-04T00:00:00Z',
    resolved_at: '2026-01-04T00:30:00Z',
    ...overrides,
  }
}

const mountViewer = (props: Record<string, unknown> = {}) =>
  mount(RaidFightViewer, {
    props: { open: true, raid: raid(), ...props },
    global: {
      stubs: {
        TerminalModal: {
          name: 'TerminalModal',
          props: ['title'],
          template: '<section :data-title="title"><slot /><slot name="footer" /></section>',
        },
      },
    },
  })

function button(wrapper: VueWrapper, label: string) {
  const match = wrapper.findAll('button').find((candidate) => candidate.text().includes(label))
  expect(match, `button containing ${label}`).toBeTruthy()
  return match!
}

describe('RaidFightViewer', () => {
  it('starts on a ready recording and reveals one line per step', async () => {
    const wrapper = mountViewer()

    expect(wrapper.text()).toContain('Recording ready')
    expect(wrapper.text()).toContain('0 / 3 LINES')
    expect(wrapper.text()).not.toContain('Ada hits Bo')

    await button(wrapper, 'STEP').trigger('click')

    expect(wrapper.text()).toContain('Ada hits Bo for 12.')
    expect(wrapper.text()).toContain('1 / 3 LINES')
    expect(wrapper.text()).not.toContain('Vault 941 wins.')
  })

  it('skips to the end and only then reveals the outcome and loot', async () => {
    const wrapper = mountViewer()

    expect(wrapper.text()).not.toContain('Vault 941 wins.')

    await button(wrapper, 'SKIP').trigger('click')

    expect(wrapper.text()).toContain('Vault 941 wins.')
    expect(wrapper.text()).toContain('100 caps')
    expect(wrapper.text()).toContain('+60 XP per survivor')
    expect(wrapper.text()).toContain('Scrap Metal (Ada)')
  })

  it('holds the final hit for a beat unless skipped', async () => {
    vi.useFakeTimers()
    const wrapper = mountViewer({ raid: raid({ journal: journal.slice(0, 1) }) })
    try {
      const clip = () => wrapper.get('[data-raid-fighter="Ada"]').attributes('data-raid-clip')
      await button(wrapper, 'STEP').trigger('click')
      expect(clip()).toBe('attack')
      expect(wrapper.get('[data-raid-fighter="Bo"]').attributes('data-raid-clip')).toBe('hit')
      expect(wrapper.text()).not.toContain('VICTORY')
      await vi.advanceTimersByTimeAsync(700)
      expect(clip()).toBe('victory')
      await button(wrapper, 'REPLAY').trigger('click')
      await vi.advanceTimersByTimeAsync(700)
      expect(clip()).toBe('attack')
      await button(wrapper, 'SKIP').trigger('click')
      expect(clip()).toBe('victory')
    } finally {
      wrapper.unmount()
      vi.useRealTimers()
    }
  })

  it('advances on its own while playing', async () => {
    vi.useFakeTimers()
    try {
      const wrapper = mountViewer()
      await button(wrapper, 'PLAY').trigger('click')

      vi.advanceTimersByTime(750)
      await wrapper.vm.$nextTick()
      expect(wrapper.text()).toContain('Ada hits Bo for 12.')

      vi.advanceTimersByTime(1_500)
      await wrapper.vm.$nextTick()
      expect(wrapper.text()).toContain('3 / 3 LINES')
      expect(wrapper.text()).toContain('REPLAY')
    } finally {
      vi.useRealTimers()
    }
  })

  it('says so when a settled raid has no recording', () => {
    const wrapper = mountViewer({ raid: raid({ journal: [] }) })

    expect(wrapper.text()).toContain('No recording: this raid ended without a fight.')
    expect(wrapper.text()).not.toContain('Recording ready')
    // Nothing to play, so no transport controls at all.
    expect(wrapper.findAll('button')).toHaveLength(0)
  })

  it('fogs the opponent vault instead of showing its interior', () => {
    const wrapper = mountViewer()

    expect(wrapper.text()).toContain('VAULT 942 · DOOR')
    expect(wrapper.text()).toContain('INTERIOR UNKNOWN')
    // The fog is the vault, never the dwellers: both rosters stay readable.
    expect(wrapper.text()).toContain('Ada')
    expect(wrapper.text()).toContain('Bo')
  })

  it('keeps two dwellers who share a name apart', async () => {
    const wrapper = mountViewer({
      raid: raid({
        journal: [
          {
            kind: 'hit',
            side: 'challenger',
            actor: 'Ada',
            actor_id: 'd1',
            target: 'Sam',
            target_id: 'd2',
            damage: 10,
            message: 'Ada hits Sam for 10.',
          },
          {
            kind: 'hit',
            side: 'challenger',
            actor: 'Ada',
            actor_id: 'd1',
            target: 'Sam',
            target_id: 'd3',
            damage: 4,
            message: 'Ada hits Sam for 4.',
          },
        ],
      }),
    })
    await button(wrapper, 'SKIP').trigger('click')

    // Two Sam bars, not one merged bar: the key is the dweller id, not the name.
    expect(wrapper.findAll('li').filter((row) => row.text().startsWith('Sam'))).toHaveLength(2)
  })

  it('reads the same fight from either side of it', () => {
    const attacker = mountViewer()
    expect(attacker.text()).toContain('YOUR RAID PARTY')
    expect(attacker.get('section').attributes('data-title')).toBe('RAID ON VAULT 942')

    const defender = mountViewer({ raid: raid({ incoming: true, outcome: 'attacker' }) })
    expect(defender.text()).toContain('YOUR DOOR GUARDS')
    // `target_number` is the counterparty, so the defender reads a raid *from* that vault.
    expect(defender.get('section').attributes('data-title')).toBe('RAID FROM VAULT 942')
  })

  it('keeps wounds hidden until the result and hides them again on replay', async () => {
    const wrapper = mountViewer({ raid: raid({ incoming: true }), lethal: false })
    expect(wrapper.text()).toContain('Bo')
    expect(wrapper.text()).not.toMatch(/OUT|Wounded|Lost/)

    await button(wrapper, 'STEP').trigger('click')
    expect(wrapper.text()).not.toMatch(/OUT|Wounded|Lost/)

    await button(wrapper, 'SKIP').trigger('click')
    expect(wrapper.text()).toContain('Wounded: Bo')
    expect(wrapper.text()).toContain('DEFEAT')
    expect(wrapper.text().match(/Vault 941 wins\./g)).toHaveLength(1)

    await button(wrapper, 'REPLAY').trigger('click')
    expect(wrapper.text()).not.toMatch(/OUT|Wounded|Lost|DEFEAT/)
    wrapper.unmount()
  })

  it('reports a single loss by name without marking a same-named rival', async () => {
    const hit = {
      ...journal[0],
      actor: 'Bo',
      actor_id: 'a',
      target_id: 'b',
      message: 'Bo hits Bo.',
    }
    const wrapper = mountViewer({ raid: raid({ journal: [hit, journal[2]] }), lethal: true })
    await button(wrapper, 'SKIP').trigger('click')
    expect(wrapper.get('ul').text()).toBe('Bo')
    expect(wrapper.findAll('ul')[1].text()).toBe('Bo')
    expect(wrapper.text()).toContain('Lost: Bo')
  })

  it('plays impact cues as hits are revealed and one outcome cue when the result lands', async () => {
    const play = vi.spyOn(audioManager, 'play').mockImplementation(() => {})
    try {
      const wrapper = mountViewer()

      await button(wrapper, 'STEP').trigger('click')
      expect(play).toHaveBeenCalledExactlyOnceWith('incidentHit', 'sfx')

      await button(wrapper, 'STEP').trigger('click')
      expect(play).toHaveBeenCalledTimes(2)
      expect(play).toHaveBeenLastCalledWith('incidentHit', 'sfx')

      await button(wrapper, 'SKIP').trigger('click')
      await wrapper.vm.$nextTick()
      expect(play).toHaveBeenCalledTimes(3)
      expect(play).toHaveBeenLastCalledWith('incidentVictory', 'sfx')
    } finally {
      play.mockRestore()
    }
  })

  it('skips hit cues when fast-forwarding but still announces the outcome', async () => {
    const play = vi.spyOn(audioManager, 'play').mockImplementation(() => {})
    try {
      const wrapper = mountViewer({ raid: raid({ incoming: true }) })

      await button(wrapper, 'SKIP').trigger('click')
      await wrapper.vm.$nextTick()

      expect(play).toHaveBeenCalledExactlyOnceWith('incidentDefeat', 'sfx')
    } finally {
      play.mockRestore()
    }
  })

  it('stages each revealed hit on the fighter rigs and settles the outcome', async () => {
    const wrapper = mountViewer()

    expect(wrapper.find('[data-raid-fighter="Ada"]').attributes('data-raid-clip')).toBe('idle')
    expect(wrapper.find('[data-raid-fighter="Bo"]').attributes('data-raid-clip')).toBe('idle')

    await button(wrapper, 'STEP').trigger('click')
    expect(wrapper.find('[data-raid-fighter="Ada"]').attributes('data-raid-clip')).toBe('attack')
    expect(wrapper.find('[data-raid-fighter="Bo"]').attributes('data-raid-clip')).toBe('hit')

    await button(wrapper, 'STEP').trigger('click')
    expect(wrapper.find('[data-raid-fighter="Ada"]').attributes('data-raid-clip')).toBe('hit')
    expect(wrapper.find('[data-raid-fighter="Bo"]').attributes('data-raid-clip')).toBe('attack')

    await button(wrapper, 'SKIP').trigger('click')
    expect(wrapper.find('[data-raid-fighter="Ada"]').attributes('data-raid-clip')).toBe('victory')
    expect(wrapper.find('[data-raid-fighter="Bo"]').attributes('data-raid-clip')).toBe('defeat')
    wrapper.unmount()
  })
})
