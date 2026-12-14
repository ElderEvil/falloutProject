import { describe, expect, it, vi } from 'vite-plus/test'
import { FEEDBACK_TIMING_MS } from '@/core/config/feedback'
import { mount } from '@vue/test-utils'
import ProductionRoomPreview from '@/modules/rooms/views/ProductionRoomPreview.vue'

describe('Production room preview', () => {
  it.each([
    ['Power Generator', 'power-generator'],
    ['Diner', 'diner'],
    ['Water Treatment', 'water-treatment'],
    ['Medbay', 'medbay'],
    ['Nuclear Reactor', 'nuclear-reactor'],
    ['Radio Studio', 'radio-studio'],
    ['Nuka-Cola Bottler', 'nuka-cola-bottler'],
    ['Garden', 'garden'],
    ['Water Purification', 'water-purification'],
    ['Science Lab', 'science-lab'],
  ])('keeps %s aligned and shows effects only while operating', async (name, slug) => {
    const wrapper = mount(ProductionRoomPreview)
    await wrapper.get('[data-slot="switch"]').trigger('click')
    const select = (label: string) =>
      wrapper
        .findAll('button')
        .find((button) => button.text() === label)!
        .trigger('click')

    await select(name)
    for (const tier of [1, 2, 3]) {
      await wrapper.get(`[aria-label="Tier ${tier}"]`).trigger('click')
      for (const size of [3, 6, 9]) {
        await wrapper.get(`[aria-label="Size ${size}"]`).trigger('click')
        const frame = wrapper.get('svg[role="img"]')
        const bounds = frame.attributes('viewBox')
        const width = { 3: 127, 6: 255, 9: 383 }[size]
        expect(bounds).toBe(`0 0 ${width} 83`)
        expect(frame.get('path[aria-hidden]').attributes('d')).toBe(`M4 77H${width! - 4}`)
        expect(frame.find('image[href*="/dwellers/"]').exists()).toBe(false)
        if (slug.startsWith('water-') && size === 6) {
          const fit = frame.get('image').element.parentElement!.getAttribute('transform')
          const axes = fit?.match(/scale\(([.\d]+) ([.\d]+)\)/)
          expect(axes).toBeTruthy()
          expect(Number(axes![1])).toBeCloseTo(Number(axes![2]), 5)
        }
        for (const mode of ['Original', 'Running', 'Rush', 'Unstaffed', 'Power outage']) {
          await select(mode)
          expect(frame.get('image').attributes('href')).toContain(`${slug}-t${tier}-s${size}-`)
          expect(frame.attributes('viewBox')).toBe(bounds)
          expect(frame.find('#arc').exists()).toBe(mode === 'Rush' && slug === 'power-generator')
          const active = mode === 'Running' || mode === 'Rush'
          expect(frame.find('#signal').exists()).toBe(
            active &&
              ((slug === 'power-generator' && !(tier === 3 && size === 3)) ||
                slug === 'medbay' ||
                (slug === 'science-lab' &&
                  (tier === 1 || size === 3 || (tier === 2 && size === 9))))
          )
          expect(frame.find('.reflection').exists()).toBe(
            active && slug === 'science-lab' && tier === 3
          )
          expect(frame.find('.sprinkler').exists()).toBe(active && slug === 'garden')
          if (active && slug === 'garden') {
            for (const part of frame.findAll('.sprinkler rect')) {
              expect(Number(part.attributes('height'))).toBeLessThanOrEqual(17)
            }
          }
          expect(frame.find('.wheel').exists()).toBe(
            active && slug === 'garden' && tier === 3 && size === 9
          )
          if (slug === 'water-purification') {
            expect(frame.find('.flow, .current, .level, .beacon').exists()).toBe(false)
            expect(frame.find('.leak').exists()).toBe(mode === 'Rush')
          }
          expect(frame.find('.sample').exists()).toBe(active && slug === 'science-lab')
          expect(frame.find('.wisp').exists()).toBe(active && slug === 'diner')
          expect(frame.find('.core use[href="#room-background"]').exists()).toBe(
            active && slug === 'nuclear-reactor'
          )
          expect(frame.find('.bar').exists()).toBe(active && slug === 'radio-studio')
          expect(frame.find('.reel').exists()).toBe(active && slug === 'radio-studio' && tier > 1)
          expect(frame.find('.roller').exists()).toBe(active && slug === 'nuka-cola-bottler')
          expect(frame.find('.bubble, .needle').exists()).toBe(
            active && (slug === 'water-treatment' || (slug === 'nuka-cola-bottler' && tier > 1))
          )
          expect(frame.find('.warning').exists()).toBe(
            mode === 'Rush' && slug !== 'diner' && slug !== 'water-purification'
          )
        }
      }
    }
    wrapper.unmount()
  })
})

it('separates the Rush preview from timed outcomes and cancels playback on room changes', async () => {
  vi.useFakeTimers()
  const wrapper = mount(ProductionRoomPreview)
  const click = (label: string) =>
    wrapper
      .findAll('button')
      .find((button) => button.text() === label)!
      .trigger('click')
  try {
    await click('Diner')
    await click('6')
    const plates = () => wrapper.findAll('use[href="#diner-plate"]').length
    expect(plates()).toBe(1)
    await click('Rush')
    expect(plates()).toBe(2)
    expect(wrapper.get('[role="status"]').text()).toBe('')
    await click('Running')
    for (const [button, message] of [
      ['Success', 'Orders ready!'],
      ['Kitchen fire', 'Rush failed! Kitchen fire'],
    ] as const) {
      await click(button)
      expect(wrapper.get('[role="status"]').text()).toBe('Cooking…')
      await vi.advanceTimersByTimeAsync(FEEDBACK_TIMING_MS.rushDelay)
      expect(wrapper.get('[role="status"]').text()).toBe(message)
      expect(wrapper.find('.flame').exists()).toBe(button === 'Kitchen fire')
      if (button === 'Success') expect(plates()).toBe(2)
      await vi.advanceTimersByTimeAsync(FEEDBACK_TIMING_MS.rushDuration)
      expect(plates()).toBe(1)
      expect(wrapper.get('[role="status"]').text()).toBe('')
    }
    await click('Kitchen fire')
    await click('Water Treatment')
    await click('Diner')
    await vi.advanceTimersByTimeAsync(FEEDBACK_TIMING_MS.rushDelay)
    expect(wrapper.find('.flame').exists()).toBe(false)
    await click('Unstaffed')
    expect(wrapper.find('[aria-label="Rush preview"]').exists()).toBe(false)
  } finally {
    wrapper.unmount()
    vi.useRealTimers()
  }
})
