import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { defineComponent, h, ref, type Component } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import AppErrorBoundary from '@/core/components/common/AppErrorBoundary.vue'

const broken = ref(true)

const Screen = defineComponent({
  setup: () => () => {
    if (broken.value) throw new Error('render exploded')
    return h('p', 'Healthy screen')
  },
})

const opened = ref(false)

// Test Utils rethrows errors from the first mount, so the broken screen opens afterwards.
const mountBoundary = (child: Component) =>
  mount(AppErrorBoundary, {
    props: { resetKey: '/a' },
    slots: { default: () => (opened.value ? h(child) : h('p', 'Home')) },
    global: { stubs: { Icon: true } },
  })

describe('AppErrorBoundary', () => {
  beforeEach(() => {
    broken.value = true
    opened.value = false
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  })
  afterEach(() => vi.restoreAllMocks())

  it('replaces a screen that fails to render and recovers on retry', async () => {
    const wrapper = mountBoundary(Screen)
    opened.value = true
    await vi.dynamicImportSettled()
    expect(wrapper.get('[role="alert"]').text()).toContain('This screen stopped working')

    broken.value = false
    await wrapper.get('[role="alert"] button').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toBe('Healthy screen')
  })

  it('still offers a reload when the error screen itself cannot load', async () => {
    vi.resetModules()
    vi.doMock('@/core/components/common/AppErrorScreen.vue', () => {
      throw new Error('chunk is gone')
    })
    const { default: Boundary } = await import('@/core/components/common/AppErrorBoundary.vue')
    const wrapper = mount(Boundary, {
      props: { resetKey: '/a' },
      slots: { default: () => (opened.value ? h(Screen) : h('p', 'Home')) },
    })
    wrapper.vm.$.appContext.config.errorHandler = () => undefined
    opened.value = true
    await vi.dynamicImportSettled()
    await flushPromises()
    vi.doUnmock('@/core/components/common/AppErrorScreen.vue')
    expect(wrapper.get('[role="alert"]').text()).toContain('This screen stopped working')
    expect(wrapper.get('[role="alert"] button').text()).toBe('Reload')
  })

  it('clears the failure when the player moves to another screen', async () => {
    const wrapper = mountBoundary(Screen)
    opened.value = true
    await flushPromises()
    broken.value = false
    await wrapper.setProps({ resetKey: '/b' })
    await flushPromises()
    expect(wrapper.text()).toBe('Healthy screen')
  })

  it('keeps the screen when only a widget inside it fails', async () => {
    const Host = defineComponent({ setup: () => () => h('div', ['Vault', h(Screen)]) })
    const wrapper = mountBoundary(Host)
    // The error passes the boundary and, like in production, is only reported.
    wrapper.vm.$.appContext.config.errorHandler = () => undefined
    opened.value = true
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.text()).toBe('Vault')
  })

  it('keeps the screen when only a click handler fails', async () => {
    const Clicky = defineComponent({
      setup: () => () =>
        h(
          'button',
          {
            onClick: () => {
              throw new Error('handler')
            },
          },
          'Press'
        ),
    })
    opened.value = true
    const wrapper = mountBoundary(Clicky)
    const reported = vi.fn()
    wrapper.vm.$.appContext.config.errorHandler = reported
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(reported).toHaveBeenCalledOnce()
    expect(wrapper.text()).toBe('Press')
  })
})
