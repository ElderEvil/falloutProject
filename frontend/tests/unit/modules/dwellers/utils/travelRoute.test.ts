import { expect, it } from 'vite-plus/test'
import { travelRoute } from '@/modules/dwellers/utils/travelRoute'

const box = (x: number, y = 0) => ({ left: x - 10, top: y - 10, width: 20, height: 20 })

it('walks directly along one floor at 230 pixels per second', () => {
  const route = travelRoute(box(0), box(230), 100)
  expect(route.points).toHaveLength(2)
  expect(route.duration).toBe(1000)
})

it.each([
  [0, 200],
  [200, 0],
])('rides the shaft between %i and %i', (x, end) => {
  const route = travelRoute(box(x), box(end, 145), 100)
  expect(route.points.map((p) => [p.x, p.y, p.ride])).toEqual([
    [x, 0, false],
    [100, 0, true],
    [100, 145, false],
    [end, 145, false],
  ])
  expect(route.points[0]!.face).toBe(Math.sign(end - x))
  expect(route.duration).toBeCloseTo(1000 + 200000 / 230)
})

it('skips empty legs at the shaft and caps long trips proportionally', () => {
  expect(travelRoute(box(50), box(50, 145), 50).points.map((p) => p.offset)).toEqual([0, 1])
  const route = travelRoute(box(0), box(4600, 1450), 2300)
  expect(route.duration).toBe(4000)
  expect(route.points.map((p) => p.offset)).toEqual([0, 1 / 3, 2 / 3, 1])
})
