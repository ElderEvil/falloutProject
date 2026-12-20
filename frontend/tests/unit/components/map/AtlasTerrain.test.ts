import { describe, expect, it, beforeEach, vi } from 'vite-plus/test'
import { mount, flushPromises } from '@vue/test-utils'
import { setActivePinia, createPinia } from 'pinia'
import AtlasTerrain from '@/modules/map/components/AtlasTerrain.vue'
import { useMapStore } from '@/modules/map/stores/map'

describe('AtlasTerrain', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.restoreAllMocks()
  })

  // Minimal canvas stub: blending/dither are cosmetic, so tests assert only that
  // the terrain image renders and is stable — not the rasterisation strategy.
  function stubCanvas() {
    const ctx = {
      createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
      fillStyle: '',
      imageSmoothingEnabled: false,
      imageSmoothingQuality: 'low',
      fillRect: vi.fn(),
      scale: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      clearRect: vi.fn(),
      drawImage: vi.fn(),
      getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => ({
        data: new Uint8ClampedArray(w * h * 4),
      })),
      putImageData: vi.fn(),
    }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as any)
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,x')
    return ctx
  }

  function snapshot(terrain: string[]) {
    return {
      world_id: 'wasteland-atlas',
      generator_version: 1,
      recipe_fingerprint: 'b0b0d325',
      snapshot_checksum: 'cs',
      width: 4,
      height: 4,
      terrain,
      slots: [],
    } as any
  }

  it('renders the terrain image for a snapshot', async () => {
    const store = useMapStore()
    store.worldSnapshot = snapshot([
      'water',
      'forest',
      'hills',
      'ruins',
      ...new Array(12).fill('wasteland'),
    ])
    stubCanvas()

    const wrapper = mount(AtlasTerrain)
    await flushPromises()

    expect(wrapper.find('image').exists()).toBe(true)
  })

  it("draws a v2 world's rivers over the land, and none for a v1 world", async () => {
    const store = useMapStore()
    store.worldSnapshot = snapshot(new Array(16).fill('wasteland'))
    stubCanvas()
    const wrapper = mount(AtlasTerrain)
    await flushPromises()
    expect(wrapper.findAll('path.atlas-river')).toHaveLength(0)

    store.worldSnapshot = {
      ...snapshot(['mountains', ...new Array(15).fill('wasteland')]),
      generator_version: 2,
      elevation: new Array(16).fill(128),
      river_courses: [
        {
          points: [
            [10, 20],
            [10, 25],
          ],
          widths: [0.5, 1],
        },
      ],
    }
    await flushPromises()

    // Registry units become map units (x1.6), widths included.
    expect(wrapper.find('path.atlas-river').attributes('d')).toBe(
      'M16.4,32L16.8,40L15.2,40L15.6,32Z'
    )
  })

  describe('illustrated plate', () => {
    // The shipped plate is keyed by the live world's checksum (scripts/world_plate.py).
    const LIVE_WORLD = 'bb7fc58a79da88423878a35a06520e19'
    const liveSnapshot = () => ({
      ...snapshot(new Array(16).fill('wasteland')),
      snapshot_checksum: LIVE_WORLD,
    })

    it('draws the plate checked against this world instead of the procedural terrain', async () => {
      useMapStore().worldSnapshot = liveSnapshot()
      stubCanvas()

      const wrapper = mount(AtlasTerrain)
      await flushPromises()

      expect(wrapper.get('image.atlas-plate').attributes('href')).toContain(`plate-${LIVE_WORLD}`)
      expect(wrapper.find('image.atlas-patches').exists()).toBe(true)
      expect(wrapper.find('image.atlas-image:not(.atlas-plate)').exists()).toBe(false)
    })

    it('varies patches by recipe and masks them to wasteland cells', () => {
      function render(recipe: string) {
        const world = liveSnapshot()
        world.recipe_fingerprint = recipe
        world.terrain[0] = 'water'
        useMapStore().worldSnapshot = world
        const ctx = stubCanvas()
        const wrapper = mount(AtlasTerrain)
        expect(ctx.fillRect).toHaveBeenCalledTimes(15)
        expect(ctx.fillRect).not.toHaveBeenCalledWith(0, 0, 1, 1)
        expect(ctx.putImageData).toHaveBeenCalled()
        wrapper.unmount()
        return ctx.putImageData.mock.calls
      }
      const first = render('b0b0d325')
      expect(render('b0b0d325')).toEqual(first)
      expect(render('0f913fe3')).not.toEqual(first)
    })

    it('feathers only shared land edges with stable, recipe-specific jitter', async () => {
      async function trace(recipe: string) {
        const store = useMapStore()
        store.worldSnapshot = {
          ...liveSnapshot(),
          recipe_fingerprint: recipe,
          width: 3,
          height: 2,
          terrain: ['forest', 'forest', 'water', 'hills', 'ruins', 'mountains'],
        }
        const ctx = stubCanvas()
        const wrapper = mount(AtlasTerrain)
        const plate = wrapper.get('.atlas-plate')
        await plate.trigger('load')
        expect(wrapper.find('.atlas-edges').exists()).toBe(true)
        expect(ctx.drawImage).toHaveBeenCalledWith(plate.element, 0, 0, 3, 2)
        expect(ctx.moveTo).toHaveBeenCalledTimes(3)
        expect(ctx.clearRect).toHaveBeenCalledWith(2, 0, 1, 1)
        expect(ctx.clearRect).toHaveBeenCalledWith(2, 1, 1, 1)
        store.worldSnapshot = {
          ...liveSnapshot(),
          snapshot_checksum: '8b81cf90a8ecf89c24b65e069a08ae90',
        }
        await flushPromises()
        expect(wrapper.find('.atlas-edges').exists()).toBe(false)
        wrapper.unmount()
        return ctx.lineTo.mock.calls
      }
      const first = await trace('b0b0d325')
      expect(await trace('b0b0d325')).toEqual(first)
      expect(await trace('0f913fe3')).not.toEqual(first)
    })

    it('leaves the rivers to the plate, which paints its own', async () => {
      useMapStore().worldSnapshot = {
        ...liveSnapshot(),
        river_courses: [
          {
            points: [
              [10, 20],
              [10, 25],
            ],
            widths: [0.5, 1],
          },
        ],
      }
      stubCanvas()

      const wrapper = mount(AtlasTerrain)
      await flushPromises()

      expect(wrapper.find('.atlas-plate').exists()).toBe(true)
      expect(wrapper.findAll('path.atlas-river')).toHaveLength(0)
    })

    it('falls back to the procedural terrain for another world or a plate that fails to load', async () => {
      const store = useMapStore()
      store.worldSnapshot = snapshot(new Array(16).fill('wasteland'))
      stubCanvas()
      const other = mount(AtlasTerrain)
      await flushPromises()
      expect(other.find('.atlas-plate').exists()).toBe(false)
      expect(other.find('image').attributes('href')).toBe('data:image/png;base64,x')

      store.worldSnapshot = liveSnapshot()
      const broken = mount(AtlasTerrain)
      await flushPromises()
      await broken.find('.atlas-plate').trigger('error')
      await flushPromises()
      expect(broken.find('.atlas-plate, .atlas-patches').exists()).toBe(false)
      expect(broken.find('image').attributes('href')).toBe('data:image/png;base64,x')
    })
  })

  it('renders no terrain without a snapshot', async () => {
    const store = useMapStore()
    store.worldSnapshot = null
    stubCanvas()

    const wrapper = mount(AtlasTerrain)
    await flushPromises()

    expect(wrapper.find('image').exists()).toBe(false)
    expect(wrapper.findAll('path')).toHaveLength(0)
  })
})
