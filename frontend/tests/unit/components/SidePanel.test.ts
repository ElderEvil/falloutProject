import { describe, it, expect, beforeEach, afterEach, vi } from 'vite-plus/test'
import { mount, flushPromises } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import SidePanel from '@/core/components/common/SidePanel.vue'
import { useFeatureFlagsStore } from '@/core/stores/featureFlags'

// Keep the real module surface (`reactiveOmit` etc. are used by the shadcn
// primitives SidePanel now renders) and override only the persisted ref.
vi.mock('@vueuse/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@vueuse/core')>()
  return {
    ...actual,
    useLocalStorage: <T>(_key: string, defaultValue: T) => {
      const { ref } = require('vue')
      return ref<T>(defaultValue)
    },
  }
})

describe('SidePanel', () => {
  let router: any
  let pinia: ReturnType<typeof createPinia>

  beforeEach(async () => {
    pinia = createPinia()
    setActivePinia(pinia)
    router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/vault/:id', component: { template: '<div>Vault</div>' } },
        { path: '/vault/:id/dwellers', component: { template: '<div>Dwellers</div>' } },
        { path: '/vault/:id/exploration', component: { template: '<div>Exploration</div>' } },
        { path: '/vault/:id/objectives', component: { template: '<div>Objectives</div>' } },
        { path: '/vault/:id/quests', component: { template: '<div>Quests</div>' } },
        { path: '/vault/:id/relationships', component: { template: '<div>Relationships</div>' } },
        { path: '/vault/:id/training', component: { template: '<div>Training</div>' } },
        { path: '/vault/:id/happiness', component: { template: '<div>Happiness</div>' } },
        { path: '/vault/:id/storage', component: { template: '<div>Storage</div>' } },
        { path: '/vault/:id/map', component: { template: '<div>Map</div>' } },
        { path: '/vault/:id/radio', component: { template: '<div>Radio</div>' } },
        { path: '/profile', component: { template: '<div>Profile</div>' } },
      ],
    })

    await router.push('/vault/vault-1')
  })

  // `import.meta.env.DEV` is stubbed per test; never leak it into the next one.
  afterEach(() => vi.unstubAllEnvs())

  it('uses a labelled navigation landmark', () => {
    const wrapper = mount(SidePanel, { global: { plugins: [router, pinia] } })

    expect(wrapper.find('nav.side-panel').attributes('aria-label')).toBe('Game navigation panel')
  })

  describe('navItems', () => {
    it('keeps vault shortcuts 1–9 available on the profile route', async () => {
      await router.push('/profile')
      const wrapper = mount(SidePanel, {
        props: { vaultId: 'vault-1' },
        global: { plugins: [router, pinia] },
      })

      const hotkeys = wrapper.findAll('.hotkey-badge').map((badge) => badge.text())

      expect(hotkeys).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9'])
    })
  })
})
