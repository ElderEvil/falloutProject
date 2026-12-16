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
  expect(
    new Set(wrapper.findAll('[data-activity]').map((a) => a.attributes('data-activity')))
  ).toEqual(new Set(['glint', 'bubble', 'rest', 'look', 'rep']))
  const trip = wrapper.findAll('button').find((b) => b.text() === 'Send to the wasteland')!
  await trip.trigger('click')
  expect(wrapper.findAll('[data-dweller-id]')).toHaveLength(11)
  expect(wrapper.find('[data-explorer="lab-0"]').exists()).toBe(true)
  await trip.trigger('click')
  expect(
    wrapper.get('[data-dweller-id="lab-0"]').element.closest('section')?.textContent
  ).toContain('Power Generator')
  wrapper.unmount()
})
