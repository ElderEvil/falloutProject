import { beforeEach, expect, it, vi } from 'vite-plus/test'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter, type RouteRecordRaw } from 'vue-router'
import { defineComponent, h } from 'vue'
import DevShell from '@/core/views/dev/DevShell.vue'
import DevToolsView from '@/core/views/DevToolsView.vue'
import { useDevQuery } from '@/core/views/dev/useDevQuery'
import { devRoutes } from '@/router/devRoutes'

vi.mock('@/core/utils/api', () => ({ apiGet: vi.fn(() => Promise.reject(new Error('offline'))) }))

// The real /dev tree, with each preview swapped for a probe that drives a URL-backed scenario.
const Probe = defineComponent({
  setup() {
    const scenario = useDevQuery('scenario', ['clear', 'site'] as const, 'clear')
    return () => h('button', { onClick: () => (scenario.value = 'site') }, scenario.value)
  },
})
const [shell] = devRoutes
const routes: RouteRecordRaw[] = [
  {
    ...shell!,
    component: DevShell,
    children: shell!.children!.map((child) => ({
      ...child,
      component: child.path === '' ? DevToolsView : Probe,
    })) as RouteRecordRaw[],
  },
]

async function open(path: string) {
  const router = createRouter({ history: createMemoryHistory(), routes })
  await router.push(path)
  const wrapper = mount(
    { render: () => h('div', [h(DevShell)]) },
    { global: { plugins: [router] } }
  )
  await flushPromises()
  return { wrapper, router }
}

beforeEach(() => setActivePinia(createPinia()))

it('lists every preview once, grouped, and says the backend is down', async () => {
  const { wrapper } = await open('/dev')

  const cards = wrapper.findAll('section nav a')
  expect(cards.map((a) => a.find('h3').text())).toEqual([
    'UI catalog',
    'Animation gallery',
    'Production rooms',
    'Quest places',
    'Dweller studio',
    'Dweller motion lab',
    'Living vault',
    'Asset gallery',
    'Wasteland scenes',
    '3D terrain atlas',
    'Map marker card',
    'Caravan shop',
  ])
  expect(wrapper.findAll('section h2').map((h2) => h2.text())).toEqual([
    'Components',
    'Art and motion',
    'Screen fixtures',
  ])
  expect(wrapper.find('[role="status"]').text()).toContain('Backend: down')
})

it('heads a preview with its title and keeps its scenario in the URL', async () => {
  const { wrapper, router } = await open('/dev/assets')
  expect(wrapper.find('h1').text()).toBe('Asset gallery')

  await router.push('/dev/map-marker-card?scenario=bogus')
  await flushPromises()
  expect(wrapper.find('h1').text()).toBe('Map marker card')
  expect(wrapper.find('button').text()).toBe('clear')

  await wrapper.find('button').trigger('click')
  await flushPromises()
  expect(router.currentRoute.value.query.scenario).toBe('site')
  expect(wrapper.find('button').text()).toBe('site')
})

it('lists the production room preview under art and motion', async () => {
  const { router } = await open('/dev/generator')
  expect(router.currentRoute.value.name).toBe('generator-preview')
  expect(router.currentRoute.value.meta.devGroup).toBe('Art and motion')
})
