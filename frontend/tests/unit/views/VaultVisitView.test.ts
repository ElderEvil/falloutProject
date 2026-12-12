import { afterEach, expect, it, vi } from 'vite-plus/test'
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import { reactive } from 'vue'
import GuestPass from '@/modules/vault/components/GuestPass.vue'
import VaultVisitView from '@/modules/vault/views/VaultVisitView.vue'
import { visitVault, type VaultVisit } from '@/modules/vault/api/vault'

enableAutoUnmount(afterEach)
vi.mock('@/modules/vault/api/vault', () => ({
  visitVault: vi.fn(),
  createGuestPass: async () => ({ token: 'v'.repeat(43) }),
}))
vi.mock('@/modules/auth/stores/auth', () => ({ useAuthStore: () => auth }))
const auth = reactive({ sessionGeneration: 0, isAuthenticated: true })
const host = '12345678-1234-4123-8123-123456789012'
const path = '/visit/' + host + '#'

function makeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/visit/:host', name: 'vaultVisit', component: VaultVisitView },
      { path: '/', component: {} },
    ],
  })
}

async function tour(hash: string) {
  const router = makeRouter()
  await router.push(path + hash)
  const wrapper = mount(VaultVisitView, { global: { plugins: [router] } })
  return { router, wrapper }
}

it('rejects incomplete links without contacting the server', async () => {
  vi.mocked(visitVault).mockClear()
  const { wrapper } = await tour('incomplete')
  expect(wrapper.get('[role="alert"]').text()).toContain('incomplete')
  expect(visitVault).not.toHaveBeenCalled()
})

it('discards a previous invitation response and clears the tour on logout', async () => {
  let resolve!: (value: VaultVisit) => void
  vi.mocked(visitVault)
    .mockReturnValueOnce(
      new Promise((r) => {
        resolve = r
      })
    )
    .mockResolvedValueOnce({ number: 42, rooms: [] })
  const { wrapper, router } = await tour('a'.repeat(43))
  await router.push(path + 'b'.repeat(43))
  await flushPromises()
  resolve({ number: 77, rooms: [] })
  await flushPromises()
  expect(wrapper.get('h1').text()).toBe('Vault 42')
  auth.isAuthenticated = false
  auth.sessionGeneration++
  await flushPromises()
  expect(wrapper.text()).not.toContain('Vault 42')
  auth.isAuthenticated = true
})

it('uses the public web address for links created in an installed app', async () => {
  vi.stubEnv('VITE_WEB_ORIGIN', 'https://game.example')
  const router = makeRouter()
  await router.push('/')
  const wrapper = mount(GuestPass, {
    props: { vaultId: host },
    global: { plugins: [router], stubs: { TerminalModal: { template: '<div><slot /></div>' } } },
  })
  await wrapper
    .findAll('button')
    .find((b) => b.text() === 'Create link')!
    .trigger('click')
  await flushPromises()
  vi.unstubAllEnvs()
  expect(wrapper.get('code').text()).toBe('https://game.example' + path + 'v'.repeat(43))
})
