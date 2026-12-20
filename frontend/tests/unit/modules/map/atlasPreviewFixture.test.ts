import { describe, expect, it } from 'vite-plus/test'
import {
  ATLAS_MARKERS,
  ATLAS_REGIONS,
  ATLAS_TRAILS,
  CHART_SCENARIOS,
  EXPEDITION_TARGET_ID,
  HOME_ID,
  pathLength,
  routeBetween,
  travelHours,
} from '@/modules/map/dev/atlasPreviewFixture'

describe('illustrated atlas preview fixture', () => {
  it('assigns every marker to one of the six regions', () => {
    const regionIds = new Set(ATLAS_REGIONS.map((region) => region.id))
    expect(regionIds.size).toBe(6)
    for (const marker of ATLAS_MARKERS) {
      expect(regionIds.has(marker.regionId)).toBe(true)
    }
  })

  it('connects every route endpoint to the home vault through the authored trail graph', () => {
    const endpoints = new Set(ATLAS_TRAILS.flatMap((trail) => [trail.from, trail.to]))
    expect(endpoints.has(HOME_ID)).toBe(true)
    for (const marker of ATLAS_MARKERS) {
      if (marker.kind === 'explorer') continue
      expect(routeBetween(ATLAS_TRAILS, HOME_ID, marker.id)).not.toBeNull()
    }
  })

  it('returns the ordered trail points from home to the expedition target', () => {
    const route = routeBetween(ATLAS_TRAILS, HOME_ID, EXPEDITION_TARGET_ID)
    expect(route).toEqual([
      [765, 600],
      [825, 625],
      [875, 672],
      [925, 742],
    ])
  })

  it('reverses a trail when walking back home and sums the same distance', () => {
    const out = routeBetween(ATLAS_TRAILS, HOME_ID, 'juniper-clinic')!
    const back = routeBetween(ATLAS_TRAILS, 'juniper-clinic', HOME_ID)!
    expect(back[0]).toEqual(out[out.length - 1])
    expect(back[back.length - 1]).toEqual(out[0])
    expect(pathLength(back)).toBeCloseTo(pathLength(out))
  })

  it('returns an empty route for the same endpoint and null when there is no trail', () => {
    expect(routeBetween(ATLAS_TRAILS, HOME_ID, HOME_ID)).toEqual([])
    expect(routeBetween(ATLAS_TRAILS, HOME_ID, 'not-a-place')).toBeNull()
  })

  it('rounds trail distances into whole travel hours', () => {
    expect(
      pathLength([
        [0, 0],
        [3, 4],
      ])
    ).toBe(5)
    expect(
      travelHours([
        [0, 0],
        [30, 40],
      ])
    ).toBe(1)
    expect(
      travelHours([
        [0, 0],
        [204, 0],
      ])
    ).toBe(1)
    expect(
      travelHours([
        [0, 0],
        [255, 0],
      ])
    ).toBe(2)
  })

  it('escalates chart states from early survey to fully charted', () => {
    const states = CHART_SCENARIOS.map((scenario) => scenario.states)
    const counts = states.map(
      (state) => Object.values(state).filter((entry) => entry === 'charted').length
    )
    expect(counts).toEqual([...counts].sort((a, b) => a - b))
    expect(counts[0]).toBeLessThan(counts[counts.length - 1]!)
  })
})
