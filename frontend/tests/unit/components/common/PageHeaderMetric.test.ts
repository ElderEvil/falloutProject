import { describe, expect, it } from 'vite-plus/test'

import { flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'
import { mountWithSetup } from '../../helpers/mountWithSetup'
import PageHeaderMetric from '@/core/components/common/PageHeaderMetric.vue'

// Reka renders TooltipContent only when open and teleported; stub it inline so
// the tooltip text (the behavioral contract) is assertable without hover timers.
const contentStub = { template: '<div><slot /></div>' }

const card = '[data-slot="card"]'
const trigger = '[data-slot="tooltip-trigger"]'
const value = '.page-header-metric-value'

describe('PageHeaderMetric', () => {
  it('renders the value and label without a focus stop when no tooltip is passed', () => {
    const wrapper = mountWithSetup(PageHeaderMetric, {
      props: { label: 'Dwellers', value: 12, icon: 'mdi:account-group' },
    })

    expect(wrapper.find(trigger).exists()).toBe(false)
    expect(wrapper.find(card).attributes('tabindex')).toBeUndefined()
    expect(wrapper.text()).toContain('12')
    expect(wrapper.text()).toContain('Dwellers')
  })

  it('makes the metric keyboard reachable and surfaces the tooltip text', () => {
    const wrapper = mountWithSetup(PageHeaderMetric, {
      props: {
        label: 'Dwellers',
        value: 12,
        icon: 'mdi:account-group',
        tooltip: 'Total dwellers in vault: 12/20\nCapacity: 20 dwellers',
      },
      global: { stubs: { TooltipContent: contentStub } },
    })

    // tabindex is the accessibility contract; cursor-help is only its styling.
    expect(wrapper.find(trigger).attributes('tabindex')).toBe('0')
    expect(wrapper.text()).toContain('Total dwellers in vault: 12/20')
    expect(wrapper.text()).toContain('Capacity: 20 dwellers')
  })

  // Deliberately asserts the *passthrough*, not a design token: the token below is
  // supplied by the caller, so renaming a class the component itself owns cannot
  // break this test. That is the distinction the class-assertion ratchet wants.
  it('forwards a caller-supplied valueClass to the value element', () => {
    const wrapper = mountWithSetup(PageHeaderMetric, {
      props: {
        label: 'Happiness',
        value: 20,
        icon: 'mdi:emoticon-happy',
        valueClass: 'text-caller-supplied-warning',
      },
    })

    expect(wrapper.find(value).attributes('class')).toContain('text-caller-supplied-warning')
  })

  it('keeps the default value styling when no valueClass is supplied', () => {
    const wrapper = mountWithSetup(PageHeaderMetric, {
      props: { label: 'Happiness', value: 80, icon: 'mdi:emoticon-happy' },
    })

    expect(wrapper.find(value).attributes('class')).not.toContain('text-caller-supplied-warning')
  })

  it('turns the metric into a button whose label swaps to the hover action', async () => {
    const wrapper = mountWithSetup(PageHeaderMetric, {
      props: {
        label: 'Rewards ready',
        value: 3,
        icon: 'mdi:treasure-chest',
        hoverText: 'Collect rewards',
        tooltip: 'Finished objectives with rewards ready to claim',
      },
    })

    const cardEl = wrapper.find('[role="button"]')
    expect(cardEl.attributes('role')).toBe('button')
    expect(cardEl.attributes('tabindex')).toBe('0')
    expect(cardEl.attributes('aria-label')).toBe('Collect rewards: 3 Rewards ready')
    expect(wrapper.text()).toContain('Rewards ready')
    expect(wrapper.text()).toContain('Collect rewards')

    await cardEl.trigger('click')
    await cardEl.trigger('keydown', { key: 'Enter' })
    await cardEl.trigger('keydown', { key: ' ' })
    expect(wrapper.emitted('click')).toHaveLength(3)
  })

  it('does not emit a click when an interactive metric is disabled', async () => {
    const wrapper = mountWithSetup(PageHeaderMetric, {
      props: {
        label: 'Rewards ready',
        value: 0,
        icon: 'mdi:treasure-chest',
        hoverText: 'Collect rewards',
        disabled: true,
      },
    })

    const cardEl = wrapper.find(card)
    expect(cardEl.attributes('aria-disabled')).toBe('true')
    expect(cardEl.attributes('aria-label')).toBe('0 Rewards ready')
    await cardEl.trigger('click')
    await cardEl.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('click')).toBeUndefined()
  })

  it('keeps a disabled metric keyboard reachable so its tooltip can still open', async () => {
    const wrapper = mountWithSetup(PageHeaderMetric, {
      attachTo: document.body,
      props: {
        label: 'Rewards ready',
        value: 0,
        icon: 'mdi:treasure-chest',
        hoverText: 'Collect rewards',
        tooltip: 'Finished objectives with rewards ready to claim',
        disabled: true,
      },
    })
    const metric = wrapper.get('[role="button"]')
    expect(metric.attributes('tabindex')).toBe('0')
    const element = metric.element as HTMLElement
    element.focus()
    await flushPromises()
    await nextTick()
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain(
      'Finished objectives with rewards ready to claim'
    )
    await metric.trigger('keydown', { key: 'Enter' })
    await metric.trigger('keydown', { key: ' ' })
    await metric.trigger('click')
    expect(wrapper.emitted('click')).toBeUndefined()
    wrapper.unmount()
  })
})
