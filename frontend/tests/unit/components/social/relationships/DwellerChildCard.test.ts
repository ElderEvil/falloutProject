import { describe, it, expect, vi } from 'vite-plus/test'
import { createIconifyMock } from '../../../helpers/mocks'
import { mount } from '@vue/test-utils'
import DwellerChildCard from '@/modules/social/components/relationships/DwellerChildCard.vue'
import { makeDweller } from '../../../helpers/dwellerFixtures'

vi.mock('@iconify/vue/offline', () => createIconifyMock())

const child = makeDweller({
  id: 'c1',
  first_name: 'Kid',
  last_name: 'Smith',
  age_group: 'child',
  gender: 'male',
  rarity: 'common',
  happiness: 90,
})

function mountCard(props = {}) {
  return mount(DwellerChildCard, {
    props: { dweller: child, ...props },
    global: { stubs: { Icon: true } },
  })
}

describe('DwellerChildCard', () => {
  it('renders the portrait, full name and health/happiness line', () => {
    const wrapper = mountCard()

    expect(wrapper.text()).toContain('Kid Smith')
    expect(wrapper.find('[role="img"]').attributes('aria-label')).toBe('Kid Smith')
    expect(wrapper.text()).toContain('HP 80/100')
    expect(wrapper.text()).toContain('Happy 90%')
  })

  it('shows known parents and the configured adulthood estimate, keeping SPECIAL optional', () => {
    const wrapper = mountCard({
      dweller: { ...child, birth_date: '2026-01-01T00:00:00' },
      parentNames: ['Alex Hill'],
      growthHours: 60,
      now: Date.parse('2026-01-03T00:00:02Z'),
    })
    expect(wrapper.text()).toContain('Alex Hill')
    expect(wrapper.text()).toContain('Adult in ~12h')
    expect(wrapper.get('details').element.open).toBe(false)
  })

  it('renders the seven SPECIAL stat letters', () => {
    const wrapper = mountCard()

    const letters = wrapper.findAll('.stat-letter')
    expect(letters).toHaveLength(7)
    expect(letters.map((l) => l.text()).join('')).toBe('SPECIAL')
  })

  it('emits select with the dweller id when clicked', async () => {
    const wrapper = mountCard()

    await wrapper.get('button').trigger('click')

    expect(wrapper.emitted('select')?.[0]).toEqual(['c1'])
  })
})
