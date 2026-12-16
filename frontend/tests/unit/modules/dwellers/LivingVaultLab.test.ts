import { expect, it, vi } from 'vite-plus/test'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import LivingVaultLab from '@/modules/dwellers/views/LivingVaultLab.vue'

vi.mock('@/modules/dwellers/api/management', () => ({
  readDwellerTemplates: async () => {
    throw new Error('offline')
  },
}))

it('mounts three floors and twelve fallback residents without a backend', async () => {
  const wrapper = mount(LivingVaultLab, {
    global: { plugins: [createPinia()] },
  })
  await flushPromises()
  expect(wrapper.text()).toContain('Fallback portraits')
  expect(wrapper.findAll('[data-shaft]')).toHaveLength(3)
  expect(wrapper.findAll('[data-dweller-id]')).toHaveLength(12)
  wrapper.unmount()
})
