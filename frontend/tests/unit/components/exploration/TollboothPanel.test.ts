import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import { createIconifyMock } from '../../helpers/mocks'
import TollboothPanel from '@/modules/exploration/components/TollboothPanel.vue'

vi.mock('@iconify/vue/offline', () =>
  createIconifyMock({ template: '<span class="icon-mock" />', props: [] })
)

const toll = {
  id: 'booth-a',
  x: 1,
  y: 2,
  tier: 3,
  toll: 20,
  deadline: '2026-01-01T01:30:00Z',
}

const mountPanel = (props: Record<string, unknown> = {}) =>
  mount(TollboothPanel, { props: { toll, caps: 100, ...props } })

const button = (wrapper: ReturnType<typeof mountPanel>, label: string) =>
  wrapper.findAll('button').find((b) => b.text().includes(label))!

describe('TollboothPanel', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('says what the gang asks and how long until the dweller goes around', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T01:00:00Z'))

    const text = mountPanel().text()

    expect(text).toContain('A gang holds this highway junction and wants 20 caps')
    expect(text).toContain('With no answer in 30 min, they go around it.')
  })

  it('emits each answer the player picks', async () => {
    const wrapper = mountPanel()

    await button(wrapper, 'Pay 20 caps').trigger('click')
    await button(wrapper, 'Fight').trigger('click')
    await button(wrapper, 'Detour').trigger('click')

    expect(wrapper.emitted('answer')).toEqual([['pay'], ['fight'], ['detour']])
  })

  it('cannot pay what the vault does not have, but can still fight or go around', () => {
    const wrapper = mountPanel({ caps: 19 })

    expect(button(wrapper, 'Pay').attributes('disabled')).toBeDefined()
    expect(button(wrapper, 'Fight').attributes('disabled')).toBeUndefined()
    expect(wrapper.text()).toContain('The vault has 19 caps: not enough to pay.')
  })

  it('locks every answer while one is on its way', () => {
    const wrapper = mountPanel({ busy: true })

    expect(wrapper.findAll('button').every((b) => b.attributes('disabled') !== undefined)).toBe(
      true
    )
  })
})
