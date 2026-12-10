import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import { ref } from 'vue'
import { createRouterMock } from '../../helpers/mocks'
import DefaultLayout from '@/modules/vault/components/shell/DefaultLayout.vue'

const { routeMeta } = vi.hoisted(() => ({ routeMeta: {} as Record<string, unknown> }))
vi.mock('vue-router', () => createRouterMock({ meta: routeMeta }))

vi.mock('@/modules/auth/stores/auth', () => ({
  useAuthStore: () => ({ isAuthenticated: true }),
}))

const mountLayout = (scanlines?: boolean) =>
  mount(DefaultLayout, {
    props: { isFlickering: false },
    global: {
      provide: scanlines === undefined ? {} : { scanlines: ref(scanlines) },
      // Boolean stubs still invoke async loaders in Vue Test Utils. Explicit
      // components keep unrelated overlay imports from outliving these tests.
      stubs: {
        NavBar: true,
        ExitRequestModal: { template: '<div />' },
        OnboardingSpotlight: { template: '<div />' },
      },
    },
  })

describe('DefaultLayout', () => {
  beforeEach(() => {
    routeMeta.authRoute = false
  })

  it('renders exactly one scanline overlay when the preference is enabled', () => {
    expect(mountLayout(true).findAll('.scanlines')).toHaveLength(1)
  })

  it('renders no scanline overlay when the preference is disabled', () => {
    expect(mountLayout(false).find('.scanlines').exists()).toBe(false)
  })

  it('defaults the overlay to enabled when no preference is provided', () => {
    expect(mountLayout().findAll('.scanlines')).toHaveLength(1)
  })

  it('hides the global navbar and its chrome padding on auth routes', () => {
    routeMeta.authRoute = true
    const wrapper = mountLayout()

    expect(wrapper.findComponent({ name: 'NavBar' }).exists()).toBe(false)
    expect(wrapper.find('#main-content').classes()).not.toContain('pt-[var(--chrome-height)]')
  })

  it('keeps the navbar and chrome padding on app routes', () => {
    const wrapper = mountLayout()

    expect(wrapper.findComponent({ name: 'NavBar' }).exists()).toBe(true)
    expect(wrapper.find('#main-content').classes()).toContain('pt-[var(--chrome-height)]')
  })
})
