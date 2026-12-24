import { describe, expect, it } from 'vite-plus/test'
import { mountWithSetup } from '../../helpers/mountWithSetup'
import ResourceBar from '@/modules/vault/components/shell/ResourceBar.vue'

function mountBar(props: Record<string, unknown> = {}) {
  return mountWithSetup(ResourceBar, {
    props: { current: 60, max: 100, icon: 'mdi:lightning-bolt', ...props },
  })
}

describe('ResourceBar', () => {
  it('renders the meter with correct aria values and current/max text', () => {
    const wrapper = mountBar()

    const meter = wrapper.get('[role="meter"]')
    expect(meter.attributes('aria-valuenow')).toBe('60')
    expect(meter.attributes('aria-valuemax')).toBe('100')
    expect(meter.attributes('aria-valuemin')).toBe('0')
    expect(meter.attributes('aria-label')).toContain('60')
    expect(wrapper.text()).toContain('60/100')
  })

  it('displays the label when provided', () => {
    const wrapper = mountBar({ label: 'Power' })

    expect(wrapper.text()).toContain('Power')
  })

  it('exposes the tooltip trigger on the meter for keyboard users', () => {
    const wrapper = mountBar()

    const meter = wrapper.get('[role="meter"]')
    expect(meter.attributes('tabindex')).toBe('0')
  })

  it('becomes a named button when hoverText opts it in', async () => {
    const wrapper = mountBar({ label: 'Food', hoverText: 'Show food history' })

    const button = wrapper.get('[role="button"]')
    expect(button.attributes('aria-label')).toBe('Show food history: 60/100 Food')
    // Meter semantics are dropped: a button must not carry aria-valuenow.
    expect(wrapper.find('[role="meter"]').exists()).toBe(false)
    expect(button.attributes('aria-valuenow')).toBeUndefined()

    await button.trigger('click')
    expect(wrapper.emitted('click')).toHaveLength(1)
  })

  it('activates from the keyboard like any button', async () => {
    const wrapper = mountBar({ label: 'Water', hoverText: 'Show water history' })
    const button = wrapper.get('[role="button"]')

    await button.trigger('keydown', { key: 'Enter' })
    await button.trigger('keydown', { key: ' ' })
    await button.trigger('keydown', { key: 'Escape' })

    expect(wrapper.emitted('click')).toHaveLength(2)
  })
})
