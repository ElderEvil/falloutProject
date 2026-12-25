import { describe, it, expect, vi } from 'vite-plus/test'
import { createIconifyMock } from '../../helpers/mocks'
import { mount } from '@vue/test-utils'
import RadioControls from '@/modules/rooms/components/RadioControls.vue'

vi.mock('@iconify/vue/offline', () => createIconifyMock())

function mountControls(mode: string, raidRiskPerHour = 0) {
  return mount(RadioControls, {
    props: {
      localRadioMode: mode,
      isRecruiting: false,
      manualRecruitCost: 100,
      assignedDwellers: [],
      raidRiskPerHour,
    },
    global: {
      stubs: { Icon: true },
    },
  })
}

describe('RadioControls status dot', () => {
  it('marks the dot as recruiting (danger) in recruitment mode', () => {
    const wrapper = mountControls('recruitment')

    expect(wrapper.text()).toContain('Recruiting')
    // jsdom has no CSS pipeline, so the danger/success color requirement is
    // asserted on the class attr: the state hook is the requirement itself.
    expect(wrapper.get('.status-dot').attributes('class')).toMatch(/(^|\s)recruiting(\s|$)/)
  })

  it('leaves the dot in broadcasting (success) state otherwise', () => {
    const wrapper = mountControls('happiness')

    expect(wrapper.text()).toContain('Broadcasting')
    expect(wrapper.get('.status-dot').attributes('class')).not.toMatch(/(^|\s)recruiting(\s|$)/)
  })
})

describe('RadioControls raid beacon warning', () => {
  it('is hidden in happiness mode even when raiders are expected', () => {
    const wrapper = mountControls('happiness', 0.15)

    expect(wrapper.find('.beacon-warning').exists()).toBe(false)
  })

  it('is hidden when there is no raid risk', () => {
    const wrapper = mountControls('recruitment', 0)

    expect(wrapper.find('.beacon-warning').exists()).toBe(false)
  })

  it('estimates the raider interval from the hourly risk', () => {
    const wrapper = mountControls('recruitment', 0.15)

    expect(wrapper.get('.beacon-warning').text()).toBe(
      'This broadcast is a beacon — expect raiders roughly every 7 h.'
    )
  })

  it('says within the hour when raids are at least hourly', () => {
    const wrapper = mountControls('recruitment', 2)

    expect(wrapper.get('.beacon-warning').text()).toBe(
      'This broadcast is a beacon — expect raiders within the hour.'
    )
  })
})

describe('RadioControls recruit price', () => {
  it('cannot recruit before the price is known', async () => {
    const wrapper = mountControls('recruitment')
    await wrapper.setProps({
      assignedDwellers: [{ id: 'd1' }] as never,
      manualRecruitCost: null,
    })
    const button = wrapper.get('.recruit-btn')
    expect(button.attributes('disabled')).toBeDefined()
    expect(button.text()).not.toMatch(/caps/)

    await wrapper.setProps({ manualRecruitCost: 500 })
    expect(button.attributes('disabled')).toBeUndefined()
    expect(button.text()).toContain('500 caps')
  })
})
