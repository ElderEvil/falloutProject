import { describe, expect, it, vi } from 'vite-plus/test'
import { createIconifyMock } from '../../helpers/mocks'
import { mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter } from 'vue-router'
import TerminalMetric from '@/core/components/common/TerminalMetric.vue'

vi.mock('@iconify/vue/offline', () =>
  createIconifyMock({ template: '<span class="icon-mock" :data-icon="icon" />' })
)

async function mountWithRouter() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/vault/:id/exploration', component: { template: '<div />' } }],
  })
  await router.push('/vault/vault-1/exploration')
  await router.isReady()
  return router
}

describe('TerminalMetric', () => {
  it('renders a labelled metric with the warm sunken surface', () => {
    const wrapper = mount(TerminalMetric, {
      props: { icon: 'mdi:compass', label: 'Expeditions', value: 3 },
    })

    expect(wrapper.classes()).toContain('terminal-metric')
    expect(wrapper.classes()).toContain('bg-surface-sunken')
    expect(wrapper.text()).toContain('Expeditions')
    expect(wrapper.text()).toContain('3')
    expect(wrapper.find('.icon-mock').attributes('data-icon')).toBe('mdi:compass')
  })

  it('uses compact spacing for dense summaries', () => {
    const wrapper = mount(TerminalMetric, {
      props: { label: 'Morale', value: '82%', compact: true },
    })

    expect(wrapper.classes()).toContain('px-2.5')
    expect(wrapper.find('.icon-mock').exists()).toBe(false)
  })

  it('stays a plain article without a destination', () => {
    const wrapper = mount(TerminalMetric, {
      props: { label: 'Capacity', value: '64%' },
    })

    expect(wrapper.element.tagName).toBe('ARTICLE')
    expect(wrapper.attributes('href')).toBeUndefined()
  })

  it('links to the page it summarizes when given a destination', async () => {
    const router = await mountWithRouter()
    const wrapper = mount(TerminalMetric, {
      props: {
        icon: 'mdi:compass',
        label: 'Expeditions',
        value: 3,
        to: '/vault/vault-1/exploration',
      },
      global: { plugins: [router] },
    })

    expect(wrapper.element.tagName).toBe('A')
    expect(wrapper.attributes('href')).toBe('/vault/vault-1/exploration')
    expect(wrapper.classes()).toContain('terminal-metric')
    // Visible hover affordance and a keyboard focus ring, not just a bare anchor.
    expect(wrapper.classes()).toContain('hover:border-theme-primary/60')
    expect(wrapper.classes()).toContain('focus-visible:ring-2')
  })
})
