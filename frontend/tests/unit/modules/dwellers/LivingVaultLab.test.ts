import { expect, it, vi } from 'vite-plus/test'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia } from 'pinia'
import LivingVaultLab from '@/modules/dwellers/views/LivingVaultLab.vue'

const templates = vi.hoisted(() => vi.fn())
vi.mock('@/modules/dwellers/api/management', () => ({ readDwellerTemplates: templates }))

it('mounts four floors, nineteen placed residents and the front of the queue without a backend', async () => {
  templates.mockRejectedValueOnce(new Error('offline'))
  const wrapper = mount(LivingVaultLab, {
    global: { plugins: [createPinia()] },
  })
  await flushPromises()
  expect(wrapper.text()).toContain('Fallback portraits')
  expect(wrapper.findAll('[data-shaft]')).toHaveLength(4)
  expect(wrapper.findAll('[data-dweller-id]')).toHaveLength(24)
  expect(
    new Set(wrapper.findAll('[data-activity]').map((a) => a.attributes('data-activity')))
  ).toEqual(
    new Set([
      'look',
      'water',
      'broadcast',
      'repair',
      'read',
      'cook',
      'bubble',
      'power',
      'glint',
      'speaker',
      'listener',
      'lift',
      'box',
    ])
  )
  const trip = wrapper.findAll('button').find((b) => b.text() === 'Send to the wasteland')!
  await trip.trigger('click')
  expect(wrapper.findAll('[data-dweller-id]')).toHaveLength(23)
  expect(wrapper.find('[data-explorer="lab-0"]').exists()).toBe(true)
  await trip.trigger('click')
  expect(
    wrapper.get('[data-dweller-id="lab-0"]').element.closest('section')?.textContent
  ).toContain('Power Generator')
  wrapper.unmount()
})

it('keeps fallback thumbnails behind every rendered resident, human or not', async () => {
  const thumbnail_url = '/static/dweller_thumbnails/base/resident.webp'
  templates.mockResolvedValueOnce([
    { image_url: '/large.webp' },
    { thumbnail_url, image_url: '/large.webp' },
  ])
  const wrapper = mount(LivingVaultLab, { global: { plugins: [createPinia()] } })
  await flushPromises()
  const figures = wrapper.findAll('[data-dweller-id] img')
  expect(figures).toHaveLength(24)
  for (const figure of figures) expect(figure.attributes('src')).toContain('/dweller_thumbnails/')
  expect(wrapper.get('[data-dweller-id="lab-1"] img').attributes('src')).toContain('/child/')
  expect(wrapper.get('[data-dweller-id="lab-7"] img').attributes('src')).toContain('Behemoth')
  expect(wrapper.get('[data-dweller-id="lab-3"]').find('canvas[data-body]').exists()).toBe(true)
  expect(wrapper.get('[data-dweller-id="lab-11"]').find('canvas[data-body]').exists()).toBe(true)
  expect(
    wrapper.get('[data-dweller-id="lab-1"]').find('canvas[data-body]').attributes('data-body')
  ).toBe('child-female')
  expect(
    wrapper.get('[data-dweller-id="lab-2"]').find('canvas[data-body]').attributes('data-body')
  ).toBe('teen-female')
  expect(wrapper.findAll('canvas[data-body]')).toHaveLength(24)
  expect(
    wrapper.get('[data-body="piper"]').element.parentElement?.querySelector('[data-pet="dog"]')
  ).toBeTruthy()
  expect(wrapper.find('[data-pet="cat"]').exists()).toBe(true)
  await wrapper
    .findAll('button')
    .find((b) => b.text() === 'Send to the wasteland')!
    .trigger('click')
  const traveller = wrapper.get('[data-explorer] img').element
  expect(traveller.src).toContain(thumbnail_url)
  expect(traveller.style.objectFit).toBe('contain')
  expect(traveller.style.objectPosition).toBe('center bottom')
  wrapper.unmount()
})
