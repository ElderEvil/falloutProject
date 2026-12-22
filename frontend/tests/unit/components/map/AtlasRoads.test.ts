import { describe, expect, it } from 'vite-plus/test'
import { mount } from '@vue/test-utils'
import AtlasRoads from '@/modules/map/components/AtlasRoads.vue'
import { MIN_ZOOM, WHEEL_STEP } from '@/modules/map/composables/useMapZoomPan'
import type { WorldSnapshotRead } from '@/modules/map/models/map'

function snapshot(): WorldSnapshotRead {
  return {
    world_id: 'atlas',
    generator_version: 1,
    recipe_fingerprint: 'recipe',
    snapshot_checksum: 'base',
    width: 2,
    height: 2,
    terrain: ['wasteland', 'wasteland', 'wasteland', 'water'],
    slots: [],
    roads: {
      version: 1,
      base_checksum: 'base',
      checksum: 'roads',
      segments: [
        {
          id: 'h',
          kind: 'highway',
          points: [
            [10, 20],
            [25, 35],
            [70, 40],
          ],
        },
        {
          id: 'c',
          kind: 'country',
          points: [
            [25, 35],
            [30, 60],
          ],
        },
      ],
    },
  }
}

function railSnapshot(): WorldSnapshotRead {
  const world = snapshot()
  world.roads!.segments.push({
    id: 'rail',
    kind: 'railroad',
    points: [
      [10, 10],
      [90, 90],
    ],
  })
  return world
}

/** A pass sets the stroke width once on its group, for every road inside it. */
const passWidth = (road: { element: Element }) =>
  road.element.parentElement!.getAttribute('stroke-width')

describe('AtlasRoads', () => {
  it('draws a distinct railway with sleepers beneath roads and inside the same fog clip', () => {
    const wrapper = mount(AtlasRoads, {
      props: { snapshot: railSnapshot(), explored: new Uint8Array([1, 0, 0, 0]), zoom: 4 },
    })

    const rail = wrapper.find('[data-layer="railroad"]')
    const sleepers = rail.find('[data-role="sleepers"]')
    const ties = sleepers.element.parentElement!
    expect(ties.getAttribute('stroke-dasharray')).toBe('0.12 0.55')
    expect(ties.getAttribute('clip-path')).toContain(wrapper.find('clipPath').attributes('id'))
    expect(sleepers.attributes('points')).toBe('16,16 144,144')
    expect(wrapper.findAll('g[data-layer]')[0].attributes('data-layer')).toBe('railroad')
  })

  it('draws backend points at the map scale, with highways above narrower country roads', () => {
    const wrapper = mount(AtlasRoads, {
      props: { snapshot: snapshot(), explored: new Uint8Array(4).fill(1), zoom: 2 },
    })

    expect(
      wrapper
        .findAll('[data-layer="country"], [data-layer="highway"]')
        .map((layer) => layer.attributes('data-layer'))
    ).toEqual(['country', 'highway'])

    const highway = wrapper.find('[data-layer="highway"]')
    expect(highway.find('polyline').attributes('points')).toBe('16,32 40,56 112,64')
    expect(passWidth(highway.find('[data-role="road"]'))).toBe('0.66')
    expect(passWidth(wrapper.find('[data-layer="country"]').find('[data-role="road"]'))).toBe(
      '0.32'
    )
    expect(wrapper.attributes('aria-hidden')).toBe('true')
  })

  it('adds pre-war detail only where the zoom supports it', () => {
    const overview = mount(AtlasRoads, {
      props: { snapshot: snapshot(), explored: new Uint8Array(4).fill(1), zoom: 1 },
    })
    expect(overview.find('[data-layer="country"]').exists()).toBe(false)
    expect(overview.findAll('[data-role="highway-dashes"]')).toHaveLength(0)
    expect(overview.findAll('[data-role="route-shield"]')).toHaveLength(0)
    expect(overview.findAll('[data-role="region-label"]')).toHaveLength(0)
    expect(overview.findAll('[data-role="rail-stop"]')).toHaveLength(0)
    expect(overview.find('[data-role="graticule"]').exists()).toBe(true)
    expect(overview.find('[data-layer="highway"]').exists()).toBe(true)

    const detail = mount(AtlasRoads, {
      props: { snapshot: railSnapshot(), explored: new Uint8Array(4).fill(1), zoom: 4 },
    })
    expect(detail.findAll('[data-role="highway-dashes"]')).toHaveLength(1)
    const shields = detail.findAll('[data-role="route-shield"]')
    expect(shields).toHaveLength(1)
    expect(shields[0].attributes('data-route')).toMatch(/^\d+$/)
    const stops = detail.findAll('[data-role="rail-stop"]')
    expect(stops).toHaveLength(2)
    // The fog clip is in map space: it must sit on an untranslated ancestor, never on the translated stop.
    for (const stop of stops) {
      expect(stop.attributes('clip-path')).toBeUndefined()
      const clipped = stop.element.parentElement!
      expect(clipped.getAttribute('clip-path')).toContain(detail.find('clipPath').attributes('id'))
      expect(clipped.getAttribute('transform')).toBeNull()
    }
    expect(detail.findAll('[data-role="region-label"]').length).toBeGreaterThanOrEqual(1)
  })

  it('reveals local roads on the first zoom step in from the full atlas', () => {
    const wrapper = mount(AtlasRoads, {
      props: {
        snapshot: snapshot(),
        explored: new Uint8Array(4).fill(1),
        zoom: MIN_ZOOM + WHEEL_STEP,
      },
    })

    const country = wrapper.find('[data-layer="country"]')
    expect(country.exists()).toBe(true)
    expect(passWidth(country.find('[data-role="road"]'))).toBe('0.32')
  })

  it('draws each pass as one opacity group of opaque strokes, with nothing above it to isolate the blend', () => {
    const wrapper = mount(AtlasRoads, {
      props: { snapshot: railSnapshot(), explored: new Uint8Array(4).fill(1), zoom: 4 },
    })

    // Nothing above the passes may clip or fade: either would isolate them from the plate.
    const paint = wrapper.find('[data-role="road-paint"]')
    expect(paint.attributes('opacity')).toBeUndefined()
    expect(paint.attributes('clip-path')).toBeUndefined()

    const roads = wrapper.findAll('[data-role="road"]')
    expect(roads.length).toBeGreaterThan(0)
    for (const road of roads) {
      expect(road.attributes('opacity')).toBeUndefined()
      expect(Number(road.element.parentElement!.getAttribute('opacity'))).toBeLessThan(1)
    }
  })

  it('renders deterministic region stencils at mid zoom only', () => {
    const regions = (zoom: number) =>
      mount(AtlasRoads, {
        props: { snapshot: snapshot(), explored: new Uint8Array(4).fill(1), zoom },
      })
        .findAll('[data-role="region-label"]')
        .map((label) => label.attributes('data-region'))

    const first = regions(2)
    const second = regions(2)
    expect(first.length).toBeGreaterThan(0)
    expect(second).toEqual(first)
    expect(regions(1)).toHaveLength(0)
  })

  it('draws an 11x11 survey graticule inside the fog clip', () => {
    const wrapper = mount(AtlasRoads, {
      props: { snapshot: snapshot(), explored: new Uint8Array(4).fill(1), zoom: 2 },
    })

    const graticule = wrapper.find('[data-role="graticule"]')
    expect(graticule.findAll('line')).toHaveLength(22)
    expect(graticule.attributes('clip-path')).toContain(wrapper.find('clipPath').attributes('id'))
  })

  it('renders worn segments with a decay overlay at close zoom', () => {
    const world = snapshot()
    world.roads!.segments.push({
      id: 'A',
      kind: 'highway',
      points: [
        [80, 10],
        [90, 20],
      ],
    })

    const far = mount(AtlasRoads, {
      props: { snapshot: world, explored: new Uint8Array(4).fill(1), zoom: 2 },
    })
    expect(far.findAll('[data-role="road-decay"]')).toHaveLength(0)

    const close = mount(AtlasRoads, {
      props: { snapshot: world, explored: new Uint8Array(4).fill(1), zoom: 4 },
    })
    expect(close.findAll('[data-role="road-decay"]')).toHaveLength(1)
  })

  it('clips the whole stroke to explored tiles, updates with fog, and supports the existing fog toggle', async () => {
    const wrapper = mount(AtlasRoads, {
      props: { snapshot: snapshot(), explored: new Uint8Array([1, 0, 0, 0]), zoom: 2 },
    })
    expect(wrapper.find('clipPath path').attributes('d')).toBe('M0 0h80v80H0Z')
    expect(wrapper.find('g[clip-path]').attributes('clip-path')).toContain(
      wrapper.find('clipPath').attributes('id')
    )
    await wrapper.setProps({ explored: new Uint8Array([1, 1, 0, 0]) })
    expect(wrapper.find('clipPath path').attributes('d')).toBe('M0 0h160v80H0Z')
    await wrapper.setProps({ explored: new Uint8Array(4) })
    expect(wrapper.find('clipPath path').attributes('d')).toBe('')
    await wrapper.setProps({ fogDisabled: true })
    expect(wrapper.find('g[clip-path]').exists()).toBe(false)
  })

  it('fails closed on a mismatched explored mask', () => {
    const wrapper = mount(AtlasRoads, {
      props: { snapshot: snapshot(), explored: new Uint8Array([1]), zoom: 2 },
    })
    expect(wrapper.find('clipPath path').attributes('d')).toBe('')
    expect(wrapper.find('g[clip-path]').exists()).toBe(true)
  })

  it('removes roads when the snapshot is missing, lacks roads, or belongs to another base', async () => {
    const wrapper = mount(AtlasRoads, {
      props: { snapshot: snapshot(), explored: new Uint8Array(4), zoom: 2 },
    })
    // Casing and core for each road; centre dashes wait for close zoom.
    expect(wrapper.findAll('polyline')).toHaveLength(4)
    const stale = snapshot()
    stale.snapshot_checksum = 'different-base'
    await wrapper.setProps({ snapshot: stale })
    expect(wrapper.findAll('polyline')).toHaveLength(0)
    await wrapper.setProps({ snapshot: { ...snapshot(), roads: null } })
    expect(wrapper.findAll('polyline')).toHaveLength(0)
    await wrapper.setProps({ snapshot: null })
    expect(wrapper.findAll('polyline')).toHaveLength(0)
  })

  it('draws a tunnel as a dashed bore between portals, never as open road', () => {
    const world = snapshot()
    world.roads!.segments.push({
      id: 'bore',
      kind: 'highway',
      tunnel: true,
      points: [
        [40, 40],
        [50, 40],
      ],
    })
    const wrapper = mount(AtlasRoads, {
      props: { snapshot: world, explored: new Uint8Array([1, 0, 0, 0]), zoom: 4 },
    })

    const highway = wrapper.find('[data-layer="highway"]')
    expect(highway.findAll('[data-role="tunnel"]')).toHaveLength(1)
    expect(highway.find('[data-role="tunnel-portals"]').attributes('d')).toMatch(/^M.*Q.*M.*Q/)
    // Open-road passes keep only the open highway.
    expect(highway.findAll('[data-role="road"]')).toHaveLength(1)
    expect(highway.findAll('[data-role="casing"]')).toHaveLength(1)
    expect(wrapper.findAll('[data-role="route-shield"]')).toHaveLength(1)
  })

  it('lays a bridge where a road crosses a river, under the fog clip', () => {
    const world = snapshot()
    world.river_courses = [
      {
        points: [
          [40, 0],
          [40, 80],
        ],
        widths: [4, 4],
      },
    ]
    const wrapper = mount(AtlasRoads, {
      props: { snapshot: world, explored: new Uint8Array([1, 0, 0, 0]), zoom: 4 },
    })

    const bridges = wrapper.findAll('[data-role="bridge"]')
    expect(bridges).toHaveLength(1)
    expect(wrapper.find('[data-layer="highway"]').find('[data-role="bridge"]').exists()).toBe(true)
    expect(bridges[0].element.parentElement!.getAttribute('clip-path')).toMatch(
      /^url\(#roads-explored-/
    )
    expect(
      mount(AtlasRoads, { props: { snapshot: snapshot(), explored: new Uint8Array(4), zoom: 4 } })
        .find('[data-role="bridge"]')
        .exists()
    ).toBe(false)
  })
})
