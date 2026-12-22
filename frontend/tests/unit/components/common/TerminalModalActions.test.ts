import { describe, expect, it } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import TerminalModalActions from '@/core/components/common/TerminalModalActions.vue'

describe('TerminalModalActions', () => {
  it('lets long actions wrap and fill their row on narrow screens', () => {
    const wrapper = mount(TerminalModalActions, {
      props: { cancelLabel: 'Review Later', confirmLabel: 'Confirm & Claim' },
    })

    expect(wrapper.classes()).toContain('flex-wrap')
    expect(
      wrapper.findAll('button').every((button) => button.classes().includes('compact-modal:grow'))
    ).toBe(true)
  })

  it('disables the confirm action while confirmDisabled is set', () => {
    const enabled = mount(TerminalModalActions, {
      props: { cancelLabel: 'Review Later', confirmLabel: 'Confirm & Claim' },
    })
    expect(enabled.get('.confirm').attributes('disabled')).toBeUndefined()

    const disabled = mount(TerminalModalActions, {
      props: {
        cancelLabel: 'Review Later',
        confirmLabel: 'Confirm & Claim',
        confirmDisabled: true,
      },
    })
    expect(disabled.get('.confirm').attributes('disabled')).toBeDefined()
  })
})
