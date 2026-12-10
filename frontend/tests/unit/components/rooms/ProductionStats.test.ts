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

const statPointsValue = (wrapper: ReturnType<typeof mount>) => {
  const card = wrapper.findAll('.stat-card').find((node) => node.text().includes('Total Stat Points'))
  return card?.find('.stat-value').text()
}

describe('ProductionStats', () => {
  it('renders a summed stat total without float noise', () => {
    const wrapper = mount(ProductionStats, { props: { productionInfo: productionInfo(18.799999999999997) } })
    expect(statPointsValue(wrapper)).toBe('18.8')
  })

  it('renders a whole stat total without a decimal', () => {
    const wrapper = mount(ProductionStats, { props: { productionInfo: productionInfo(18) } })
    expect(statPointsValue(wrapper)).toBe('18')
  })
})
