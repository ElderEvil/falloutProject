import { describe, expect, it } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import StandingMeter from '@/modules/envoy/components/StandingMeter.vue'

function mountMeter(standing: number) {
  return mount(StandingMeter, {
    props: { standing },
    global: {
      stubs: {
        TooltipProvider: { template: '<div><slot /></div>' },
        Tooltip: { template: '<div><slot /></div>' },
        TooltipTrigger: { template: '<div><slot /></div>' },
        TooltipContent: { template: '<div><slot /></div>' },
      },
    },
  })
}

describe('StandingMeter', () => {
  it('reads the value outright, because a ±100 bar cannot show a five-point shift', () => {
    const wrapper = mountMeter(5)

    expect(wrapper.text()).toContain('+5')
    expect(wrapper.text()).toContain('NEUTRAL')
  })

  it('signs a negative standing rather than printing a bare number', () => {
    expect(mountMeter(-25).text()).toContain('-25')
    expect(mountMeter(0).text()).toContain('0')
  })

  it('maps the ends of the ladder to the ends of the track, neutral in the middle', () => {
    const empty = mountMeter(0).find('[data-slot="progress-indicator"]').attributes('style')
    const warm = mountMeter(50).find('[data-slot="progress-indicator"]').attributes('style')
    const cold = mountMeter(-50).find('[data-slot="progress-indicator"]').attributes('style')

    expect(empty).toContain('50%')
    expect(warm).toContain('25%')
    expect(cold).toContain('75%')
  })

  it('explains standing by the only thing it changes: treaty upkeep', () => {
    expect(mountMeter(85).text()).toContain('40% less upkeep')
    expect(mountMeter(-70).text()).toContain('30% more upkeep')
    expect(mountMeter(0).text()).toContain('list upkeep')
  })

  it('names the rung the value sits on', () => {
    expect(mountMeter(-90).text()).toContain('VILIFIED')
    expect(mountMeter(85).text()).toContain('IDOLIZED')
  })
})
