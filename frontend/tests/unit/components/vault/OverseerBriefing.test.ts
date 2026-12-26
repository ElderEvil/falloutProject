import { describe, expect, it } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import {
  getOverseerAttentionCount,
  type OverseerBriefingData,
} from '@/modules/vault/models/overseerBriefing'
import OverseerBriefing from '@/modules/vault/components/shell/OverseerBriefing.vue'

const defaultProps: OverseerBriefingData = {
  vaultNumber: 42,
  isPaused: false,
  activeIncidentCount: 0,
  activeExplorationCount: 2,
  trainingCount: 1,
  questingCount: 0,
  unassignedCount: 0,
  populationUtilization: 64,
  happiness: 82,
  resourceWarnings: [],
  dwellersPath: '/vault/vault-1/dwellers',
  happinessPath: '/vault/vault-1/happiness',
  explorationPath: '/vault/vault-1/exploration',
  trainingPath: '/vault/vault-1/training',
  questsPath: '/vault/vault-1/quests',
}

/** The briefing links its metrics, so every mount needs a resolvable router. */
async function mountBriefing(overrides: Partial<typeof defaultProps> = {}) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }],
  })
  await router.push('/vault/vault-1')
  await router.isReady()

  return mount(OverseerBriefing, {
    props: { ...defaultProps, ...overrides },
    global: { plugins: [router] },
  })
}

describe('OverseerBriefing', () => {
  it('summarizes a stable vault and active operations', async () => {
    const wrapper = await mountBriefing()

    expect(wrapper.text()).toContain('VAULT STATUS')
    expect(wrapper.text()).toContain('VAULT 42')
    expect(wrapper.text()).toContain('3 active operations')
    expect(wrapper.text()).toContain('SYSTEMS NOMINAL')
    expect(wrapper.findAll('.briefing-metric')).toHaveLength(6)
    expect(wrapper.text()).toContain('EXPEDITIONS')
    expect(wrapper.text()).toContain('TRAINING')
    expect(wrapper.text()).toContain('QUESTS')
    expect(wrapper.text()).toContain('UNASSIGNED')
    expect(wrapper.text()).toContain('64%')
    expect(wrapper.text()).toContain('82%')
    expect(wrapper.classes()).not.toContain('bg-surface-warm')
  })

  it('reports a paused vault instead of claiming systems are nominal', async () => {
    const wrapper = await mountBriefing({ isPaused: true })

    expect(wrapper.text()).toContain('PAUSED — NO PRODUCTION')
    expect(wrapper.text()).not.toContain('SYSTEMS NOMINAL')
  })

  it('links each metric to the page that owns it', async () => {
    const wrapper = await mountBriefing()

    const hrefs = wrapper.findAll('.briefing-metric').map((metric) => metric.attributes('href'))

    // CAPACITY has no destination page, so it stays a plain card.
    expect(hrefs).toEqual([
      '/vault/vault-1/exploration',
      '/vault/vault-1/training',
      '/vault/vault-1/quests',
      '/vault/vault-1/dwellers',
      undefined,
      '/vault/vault-1/happiness',
    ])
  })

  it('prioritizes incidents and emits a response action', async () => {
    const wrapper = await mountBriefing({
      activeIncidentCount: 2,
      resourceWarnings: [{ type: 'critical_water', message: 'Water reserves are critical' }],
    })

    expect(wrapper.text()).toContain('2 INCIDENTS REQUIRE RESPONSE')
    expect(wrapper.text()).toContain('Water reserves are critical')

    await wrapper.get('.briefing-respond button').trigger('click')

    expect(wrapper.emitted('reviewIncidents')).toHaveLength(1)
  })

  it('keeps urgent resource warnings visible and lets the player review every lower priority', async () => {
    const resourceWarnings = [
      { type: 'low_power', message: 'Power low' },
      { type: 'critical_food', message: 'Food critical' },
      { type: 'critical_dehydration', message: 'Water depleted' },
    ]
    expect(getOverseerAttentionCount({ ...defaultProps, resourceWarnings })).toBe(3)
    const wrapper = await mountBriefing({
      activeIncidentCount: 1,
      resourceWarnings,
      unassignedCount: 2,
    })
    expect(wrapper.text()).toContain('1 INCIDENT REQUIRES RESPONSE')
    expect(wrapper.text()).toContain('Food critical')
    expect(wrapper.text()).toContain('Water depleted')
    expect(wrapper.text()).not.toContain('Power low')
    const toggle = wrapper
      .findAll('button')
      .find((button) => button.text() === 'View all 5 alerts')!
    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(wrapper.text()).toContain('Power low')
    expect(wrapper.text()).toContain('2 DWELLERS AWAIT ASSIGNMENT')
    await toggle.trigger('click')
    expect(wrapper.text()).not.toContain('Power low')
  })

  it('links unassigned dwellers to the dweller roster', async () => {
    const wrapper = await mountBriefing({ unassignedCount: 3 })

    expect(wrapper.text()).toContain('3 DWELLERS AWAIT ASSIGNMENT')
    const review = wrapper.findAll('a').find((link) => link.text() === 'REVIEW')
    expect(review?.attributes('href')).toBe('/vault/vault-1/dwellers')
  })

  it('sends a low-morale warning to the happiness page', async () => {
    const wrapper = await mountBriefing({ happiness: 40, populationUtilization: 95 })

    expect(wrapper.text()).toContain('DWELLER MORALE NEEDS ATTENTION (40%)')
    const reviews = wrapper.findAll('a').filter((link) => link.text() === 'REVIEW')

    // Only the morale row is reviewable: the capacity warning has no page to open.
    expect(reviews).toHaveLength(1)
    expect(reviews[0].attributes('href')).toBe('/vault/vault-1/happiness')
  })
})
