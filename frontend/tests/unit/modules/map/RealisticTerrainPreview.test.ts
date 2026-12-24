import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { reactive } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import RealisticTerrainPreview from '@/modules/map/dev/RealisticTerrainPreview.vue'

const routeQuery = reactive<Record<string, string | undefined>>({})
const { mockRouterReplace } = vi.hoisted(() => ({ mockRouterReplace: vi.fn() }))

vi.mock('vue-router', () => ({
  useRoute: () => ({ query: routeQuery }),
  useRouter: () => ({ replace: mockRouterReplace }),
}))

vi.mock('@/modules/map/terrain/TerrainScene', () => ({
  TerrainScene: class {
    updateReveal(): void {}
    setOverlayItems(): void {}
    setZoomTier(): void {}
    setPreviewRoute(): void {}
    setRaidVisible(): void {}
    setLayerVisibility(): void {}
    setFocusOn(): void {}
    focusOn(): void {}
    resetView(): void {}
    dispose(): void {}
  },
}))

describe('RealisticTerrainPreview travel playtests', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    for (const key of Object.keys(routeQuery)) delete routeQuery[key]
    mockRouterReplace.mockImplementation(
      ({ query }: { query: Record<string, string | number | undefined> }) => {
        for (const key of Object.keys(routeQuery)) delete routeQuery[key]
        for (const [key, value] of Object.entries(query)) {
          if (value !== undefined) routeQuery[key] = String(value)
        }
      }
    )
  })

  it('resets an incompatible site filter when launching a playtest', async () => {
    routeQuery.scenario = 'early'
    routeQuery.filter = 'settlements'
    routeQuery.place = 'home'
    const wrapper = mount(RealisticTerrainPreview, {
      global: { stubs: { Icon: true, DevScenarioBar: true } },
    })
    await flushPromises()
    expect(wrapper.find('[aria-label^="Survey Cache 08"]').exists()).toBe(false)

    const playtest = wrapper
      .findAll('button')
      .find((button) => button.text().includes('First expedition'))
    expect(playtest).toBeTruthy()
    await playtest!.trigger('click')
    await flushPromises()

    expect(routeQuery.filter).toBeUndefined()
    expect(wrapper.find('[aria-label^="Survey Cache 08"]').exists()).toBe(true)
    expect(wrapper.find('.note-sheet').text()).toContain('Return leg')
  })
})
