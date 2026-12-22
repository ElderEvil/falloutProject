import { describe, expect, it } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import ProductionStats from '@/modules/rooms/components/ProductionStats.vue'

const productionInfo = (abilitySum: number) => ({
  resourceType: 'Power',
  abilitySum,
  productionPerMinute: '12.00',
  productionPerSecond: '0.20',
  efficiency: 100,
  isFullyStaffed: true,
})

describe('ProductionStats', () => {
  it('renders a summed stat total without float noise', () => {
    const wrapper = mount(ProductionStats, {
      props: { productionInfo: productionInfo(18.799999999999997) },
    })
    const meter = wrapper.get('[role="progressbar"]')
    expect(meter.attributes('aria-label')).toBe('Staffing')
    expect(meter.attributes('aria-valuenow')).toBe('100')
    expect(wrapper.text()).toMatch(/Total Stat Points 18\.8$/)
  })

  it('renders a whole stat total without a decimal', () => {
    const wrapper = mount(ProductionStats, { props: { productionInfo: productionInfo(18) } })
    const meter = wrapper.get('[role="progressbar"]')
    expect(meter.attributes('aria-label')).toBe('Staffing')
    expect(meter.attributes('aria-valuenow')).toBe('100')
    expect(wrapper.text()).toMatch(/Total Stat Points 18$/)
  })
})
