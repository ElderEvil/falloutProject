import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { flushPromises, mount } from '@vue/test-utils'
import FogLayer from '@/modules/map/components/FogLayer.vue'

function stubCanvas() {
  const ctx = {
    fillStyle: '',
    imageSmoothingEnabled: false,
    filter: '',
    fillRect: vi.fn(),
    drawImage: vi.fn(),
  }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never)
  return vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png,x')
}

describe('FogLayer', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('renders once for identical masks and redraws when the fog changes', async () => {
    const toDataURL = stubCanvas()
    const tiles = 4
    const explored = Uint8Array.from({ length: tiles * tiles }, (_, i) => (i < 8 ? 1 : 0))
    const wrapper = mount(FogLayer, { props: { explored, tiles } })
    await flushPromises()

    expect(toDataURL).toHaveBeenCalledTimes(1)
    expect(wrapper.find('image').exists()).toBe(true)

    // A fresh array with the same bytes must not repaint the blur canvas.
    await wrapper.setProps({ explored: explored.slice() })
    await flushPromises()
    expect(toDataURL).toHaveBeenCalledTimes(1)

    await wrapper.setProps({ explored: new Uint8Array(tiles * tiles).fill(1) })
    await flushPromises()
    expect(toDataURL).toHaveBeenCalledTimes(2)

    // A different grid size repaints even when the old mask is still passed.
    const small = Uint8Array.from({ length: 9 }, () => 1)
    await wrapper.setProps({ explored: small, tiles: 3 })
    await flushPromises()
    expect(toDataURL).toHaveBeenCalledTimes(3)
    expect(wrapper.find('image').exists()).toBe(true)

    await wrapper.setProps({ explored: new Uint8Array(3) })
    await flushPromises()
    expect(wrapper.find('image').exists()).toBe(false)
  })

  it('retries after a missing 2D context instead of caching the failed draw', async () => {
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
    const toDataURL = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL')
    const mask = new Uint8Array(9).fill(1)
    const wrapper = mount(FogLayer, { props: { explored: mask, tiles: 3 } })
    await flushPromises()
    expect(wrapper.find('image').exists()).toBe(false)

    getContext.mockReturnValue({
      fillStyle: '',
      imageSmoothingEnabled: false,
      filter: '',
      fillRect: vi.fn(),
      drawImage: vi.fn(),
    } as never)
    toDataURL.mockReturnValue('data:image/png,x')
    await wrapper.setProps({ explored: mask.slice() })
    await flushPromises()
    expect(toDataURL).toHaveBeenCalledTimes(1)
    expect(wrapper.find('image').exists()).toBe(true)
  })
})
