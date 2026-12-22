import { describe, expect, it, vi } from 'vite-plus/test'
import { createIconifyMock } from '../../../helpers/mocks'
import { mount, type VueWrapper } from '@vue/test-utils'
import SignalCard from '@/modules/envoy/components/SignalCard.vue'
import type { EnvoySignal } from '@/modules/envoy/models/envoy'

vi.mock('@iconify/vue/offline', () => createIconifyMock())

function signal(overrides: Partial<EnvoySignal> = {}): EnvoySignal {
  return {
    vault_id: 'vault-2',
    number: 12,
    owner_username: 'ada',
    status: 'UNMET',
    standing: 42,
    distance: 1.5,
    can_hail: false,
    incoming_hail: false,
    trade_locked: false,
    upkeep_per_day: 0,
    ...overrides,
  }
}

function inHours(hours: number): string {
  return new Date(Date.now() + hours * 3_600_000).toISOString()
}

function inDays(days: number): string {
  return inHours(days * 24)
}

function button(wrapper: VueWrapper, label: string) {
  const match = wrapper.findAll('button').find((candidate) => candidate.text().includes(label))
  expect(match, `button containing ${label}`).toBeTruthy()
  return match!
}

function hasButton(wrapper: VueWrapper, label: string): boolean {
  return wrapper.findAll('button').some((candidate) => candidate.text().includes(label))
}

describe('SignalCard', () => {
  it('offers TRANSMIT as the only primary action when the vault is in range', async () => {
    const wrapper = mount(SignalCard, { props: { signal: signal({ can_hail: true }) } })

    expect(wrapper.text()).toContain('VAULT 12')
    expect(wrapper.text()).toContain('OVERSEER')
    expect(wrapper.text()).toContain('NO LINE')
    // An unmet pair has no standing to show, and distance never decides whether a hail is legal.
    expect(wrapper.text()).not.toContain('STANDING')
    expect(wrapper.text()).not.toContain('1.5')

    await button(wrapper, 'TRANSMIT').trigger('click')

    expect(wrapper.emitted('hail')).toHaveLength(1)
    expect(wrapper.findAll('button')).toHaveLength(1)
  })

  it('shows AWAITING REPLY disabled while our hail is unanswered', () => {
    const wrapper = mount(SignalCard, {
      props: { signal: signal({ can_hail: true }), awaiting: true },
    })

    expect(wrapper.text()).toContain('AWAITING REPLY')
    expect(button(wrapper, 'AWAITING REPLY').attributes('disabled')).toBeDefined()
    expect(wrapper.find('button').text()).not.toContain('TRANSMIT')
  })

  it('points an incoming hail at the inbox instead of answering it twice', () => {
    const wrapper = mount(SignalCard, {
      props: { signal: signal({ incoming_hail: true, status: 'UNMET' }) },
    })

    expect(wrapper.text()).toContain('Hailed you. Answer it above.')
    expect(wrapper.findAll('button')).toHaveLength(0)
  })

  it('reads the rung in plain words and shows standing once a line exists', () => {
    const wrapper = mount(SignalCard, { props: { signal: signal({ status: 'ACCORD' }) } })

    expect(wrapper.text()).toContain('TRADE PACT')
    expect(wrapper.text()).not.toContain('ACCORD')
    expect(wrapper.text()).toContain('+42')
    expect(wrapper.text()).toContain('ACCEPTED')
  })

  it('explains a locked line instead of offering an action', () => {
    const wrapper = mount(SignalCard, {
      props: { signal: signal({ locked_until: inHours(24) }) },
    })

    expect(wrapper.text()).toContain('LINE LOCKED')
    expect(wrapper.findAll('button')).toHaveLength(0)
  })

  it('offers TRANSMIT once a stale lock timestamp has lapsed', () => {
    const wrapper = mount(SignalCard, {
      props: { signal: signal({ can_hail: true, locked_until: inHours(-1) }) },
    })

    expect(wrapper.text()).not.toContain('LINE LOCKED')
    expect(wrapper.text()).toContain('TRANSMIT')
  })

  it('shows LINE OPEN, not LINE LOCKED, on an idle vault whose lock lapsed', () => {
    const wrapper = mount(SignalCard, {
      props: { signal: signal({ status: 'CONTACT', locked_until: inHours(-1) }) },
    })

    expect(wrapper.text()).not.toContain('LINE LOCKED')
    expect(wrapper.text()).toContain('LINE OPEN')
  })
})

describe('SignalCard ladder actions', () => {
  it('proposes an ACCORD from CONTACT and files it on click', async () => {
    const wrapper = mount(SignalCard, { props: { signal: signal({ status: 'CONTACT' }) } })

    await button(wrapper, 'PROPOSE TRADE PACT').trigger('click')

    expect(wrapper.emitted('propose')).toEqual([['ACCORD']])
    expect(hasButton(wrapper, 'PROPOSE ALLIANCE')).toBe(false)
  })

  it('proposes a COMPACT from ACCORD', async () => {
    const wrapper = mount(SignalCard, { props: { signal: signal({ status: 'ACCORD' }) } })

    await button(wrapper, 'PROPOSE ALLIANCE').trigger('click')

    expect(wrapper.emitted('propose')).toEqual([['COMPACT']])
    expect(hasButton(wrapper, 'PROPOSE TRADE PACT')).toBe(false)
  })

  it('offers a CEASEFIRE as the only way out of an existing war', async () => {
    const wrapper = mount(SignalCard, {
      props: { signal: signal({ status: 'WAR', standing: -25, war_days: 4 }) },
    })

    await button(wrapper, 'PROPOSE TRUCE').trigger('click')

    expect(wrapper.emitted('propose')).toEqual([['CEASEFIRE']])
    // The pair is already at war: there is nothing left to declare.
    expect(hasButton(wrapper, 'DECLARE WAR')).toBe(false)
  })

  it('re-opens the ladder at ACCORD from a ceasefire and still allows a declaration', () => {
    const wrapper = mount(SignalCard, {
      props: { signal: signal({ status: 'CEASEFIRE', ceasefire_until: inDays(3) }) },
    })

    expect(hasButton(wrapper, 'PROPOSE TRADE PACT')).toBe(true)
    expect(hasButton(wrapper, 'DECLARE WAR')).toBe(true)
  })

  it('allows a declaration at COMPACT but offers no further rung', () => {
    const wrapper = mount(SignalCard, { props: { signal: signal({ status: 'COMPACT' }) } })

    expect(hasButton(wrapper, 'DECLARE WAR')).toBe(true)
    expect(
      wrapper.findAll('button').some((candidate) => candidate.text().includes('PROPOSE'))
    ).toBe(false)
  })

  it('never offers a declaration from UNMET and keeps HAIL as the way in', async () => {
    const wrapper = mount(SignalCard, {
      props: { signal: signal({ status: 'UNMET', can_hail: true }) },
    })

    expect(hasButton(wrapper, 'DECLARE WAR')).toBe(false)
    await button(wrapper, 'TRANSMIT').trigger('click')
    expect(wrapper.emitted('hail')).toHaveLength(1)
  })

  it('never offers a declaration at WAR', () => {
    const wrapper = mount(SignalCard, { props: { signal: signal({ status: 'WAR' }) } })

    expect(hasButton(wrapper, 'DECLARE WAR')).toBe(false)
  })

  it('holds the ladder back while a hail waits for an answer', () => {
    const wrapper = mount(SignalCard, {
      props: { signal: signal({ status: 'CONTACT', incoming_hail: true }) },
    })

    expect(
      wrapper.findAll('button').some((candidate) => candidate.text().includes('PROPOSE'))
    ).toBe(false)
  })

  it('disables the ladder actions while an action is in flight', () => {
    const wrapper = mount(SignalCard, {
      props: { signal: signal({ status: 'ACCORD' }), busy: true },
    })

    expect(button(wrapper, 'PROPOSE ALLIANCE').attributes('disabled')).toBeDefined()
    expect(button(wrapper, 'DECLARE WAR').attributes('disabled')).toBeDefined()
  })
})

describe('SignalCard status readouts', () => {
  it('shows the daily upkeep when the relation bills caps', () => {
    const wrapper = mount(SignalCard, {
      props: { signal: signal({ status: 'ACCORD', upkeep_per_day: 25 }) },
    })

    expect(wrapper.text()).toContain('25 CAPS/DAY')
  })

  it('hides the upkeep readout on a relation that costs nothing', () => {
    const wrapper = mount(SignalCard, { props: { signal: signal({ status: 'CONTACT' }) } })

    expect(wrapper.text()).not.toContain('CAPS/DAY')
  })

  it('counts the war days while the pair is at war', () => {
    const wrapper = mount(SignalCard, {
      props: { signal: signal({ status: 'WAR', war_days: 4, upkeep_per_day: 40 }) },
    })

    expect(wrapper.text()).toContain('DAY 4')
    expect(wrapper.text()).toContain('40 CAPS/DAY')
  })

  it('counts a live ceasefire down from its deadline', () => {
    const wrapper = mount(SignalCard, {
      props: { signal: signal({ status: 'CEASEFIRE', ceasefire_until: inDays(7) }) },
    })

    expect(wrapper.text()).toContain('TRUCE 7D')
  })

  it('drops a ceasefire readout whose deadline has already passed', () => {
    const wrapper = mount(SignalCard, {
      props: { signal: signal({ status: 'CEASEFIRE', ceasefire_until: inHours(-2) }) },
    })

    // The status badge still reads CEASEFIRE; only the countdown must be gone.
    expect(wrapper.text()).not.toMatch(/TRUCE \d/)
  })

  it('marks a pair the trade gate has closed', () => {
    const wrapper = mount(SignalCard, {
      props: { signal: signal({ status: 'CONTACT', trade_locked: true }) },
    })

    expect(wrapper.text()).toContain('MARKET CLOSED')
  })

  it('leaves the market badge off a pair that can still trade', () => {
    const wrapper = mount(SignalCard, { props: { signal: signal({ status: 'ACCORD' }) } })

    expect(wrapper.text()).not.toContain('MARKET CLOSED')
  })
})

describe('SignalCard war fatigue and raids', () => {
  it('names the escalated drain and reads a fatigued war as a spent cause', () => {
    const wrapper = mount(SignalCard, {
      props: {
        signal: signal({ status: 'WAR', war_days: 21, upkeep_per_day: 90, fatigue_reached: true }),
      },
    })

    // The bill the server has already ramped, named so it is not read as a truce price.
    expect(wrapper.text()).toContain('WAR DRAIN 90 CAPS/DAY')
    expect(wrapper.text()).toContain('THE WAR HAS OUTLIVED ITS PURPOSE')
    expect(wrapper.text()).toContain('21 days in')
  })

  it('keeps the fatigue copy off a war still inside the clock', () => {
    const wrapper = mount(SignalCard, {
      props: {
        signal: signal({ status: 'WAR', war_days: 3, upkeep_per_day: 40, fatigue_reached: false }),
      },
    })

    expect(wrapper.text()).toContain('WAR DRAIN 40 CAPS/DAY')
    expect(wrapper.text()).not.toContain('THE WAR HAS OUTLIVED ITS PURPOSE')
  })

  it('offers a raid at WAR and emits it', async () => {
    const wrapper = mount(SignalCard, {
      props: { signal: signal({ status: 'WAR', war_days: 2, upkeep_per_day: 40 }) },
    })

    await button(wrapper, 'RAID VAULT').trigger('click')

    expect(wrapper.emitted('raid')).toHaveLength(1)
    // The raid is armed on the same card as the truce.
    expect(hasButton(wrapper, 'PROPOSE TRUCE')).toBe(true)
    expect(wrapper.text()).not.toContain('STAKES')
  })

  it('never offers a raid outside a war', () => {
    for (const status of ['UNMET', 'CONTACT', 'ACCORD', 'COMPACT', 'CEASEFIRE'] as const) {
      const wrapper = mount(SignalCard, { props: { signal: signal({ status }) } })
      expect(hasButton(wrapper, 'RAID VAULT'), `raid action at ${status}`).toBe(false)
    }
  })

  it('disables the raid action while an action is in flight', () => {
    const wrapper = mount(SignalCard, {
      props: { signal: signal({ status: 'WAR', war_days: 2 }), busy: true },
    })

    expect(button(wrapper, 'RAID VAULT').attributes('disabled')).toBeDefined()
  })

  it('names a raid already in the field and disables a second one', () => {
    const wrapper = mount(SignalCard, {
      props: {
        signal: signal({ status: 'WAR', war_days: 2 }),
        activeRaid: { status: 'TRAVELLING' } as never,
      },
    })

    expect(wrapper.text()).toContain('RAID IN PROGRESS')
    expect(button(wrapper, 'RAID IN PROGRESS').attributes('disabled')).toBeDefined()
  })
})
