import { beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { reactive } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import RealisticTerrainPreview from '@/modules/map/dev/RealisticTerrainPreview.vue'

const inspectSwamp = vi.fn()
const focusOn = vi.fn()
const routeQuery = reactive<Record<string, string | undefined>>({})
const { mockRouterReplace } = vi.hoisted(() => ({ mockRouterReplace: vi.fn() }))

vi.mock('vue-router', () => ({
  useRoute: () => ({ query: routeQuery }),
  useRouter: () => ({ replace: mockRouterReplace }),
}))

vi.mock('@/modules/map/dev/TerrainScene', () => ({
  TerrainScene: class {
    updateReveal(): void {}
    setOverlayItems(): void {}
    setZoomTier(): void {}
    setPreviewRoute(): void {}
    setRaidVisible(): void {}
    setLayerVisibility(): void {}
    setFocusOn(): void {}
    inspectSwamp = inspectSwamp
    focusOn = focusOn
    showTerritories(): void {}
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

  it('opens Cypress Swamp from the fully charted Tidewater Camp', async () => {
    routeQuery.scenario = 'unveiled'
    routeQuery.place = 'tidewater'
    const wrapper = mount(RealisticTerrainPreview, {
      global: { stubs: { Icon: true, DevScenarioBar: true } },
    })
    const inspect = () =>
      wrapper.findAll('button').find((button) => button.text() === 'Inspect Cypress Swamp')
    await inspect()!.trigger('click')
    expect(inspectSwamp).toHaveBeenCalledOnce()
    routeQuery.place = 'home'
    await flushPromises()
    expect(inspect()).toBeUndefined()
  })

  it('surveys only discovered territories and aims at the clicked site before navigation settles', async () => {
    routeQuery.scenario = 'early'
    const wrapper = mount(RealisticTerrainPreview, {
      global: { stubs: { Icon: true, DevScenarioBar: true } },
    })
    await wrapper
      .findAll('button')
      .find((button) => button.text().includes('Territories'))!
      .trigger('click')
    const reports = wrapper.get('[aria-label="Territory reports"]')
    // The Railroad safehouse is the one stronghold within reach of a new vault.
    expect(reports.findAll('button').map((entry) => entry.text())).toEqual([
      expect.stringContaining('Old North Safehouse'),
    ])
    routeQuery.scenario = 'unveiled'
    await flushPromises()
    const entries = reports.findAll('button')
    expect(entries).toHaveLength(7)
    mockRouterReplace.mockResolvedValueOnce(undefined)
    await entries[0].trigger('click')
    expect(focusOn).toHaveBeenCalledWith(22, 75.13, 63)
    routeQuery.place = 'glass-crater'
    await flushPromises()
    expect(wrapper.get('.note-sheet').text()).toContain('Inspect Atom shrine')
    expect(wrapper.get('.note-sheet').text()).toContain('Ashen Beacon')
    routeQuery.scenario = 'early'
    await flushPromises()
    expect(wrapper.text()).not.toContain('Children of Atom')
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
