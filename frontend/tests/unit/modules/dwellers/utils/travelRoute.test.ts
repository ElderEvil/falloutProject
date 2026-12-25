import { expect, it } from 'vite-plus/test'
import {
  doorCourse,
  doorFrameAt,
  liftSchedule,
  mergeDoorStops,
  travelRoute,
} from '@/modules/dwellers/utils/travelRoute'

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

it('keeps feet on the same floor when a crowded room scales down its residents', () => {
  const route = travelRoute(
    { ...box(0), top: 0, height: 80 },
    { ...box(230), top: 50, height: 30 },
    100
  )
  expect(route.points.map((p) => p.y)).toEqual([40, 40])
  expect(route.duration).toBe(1000)
})

it('times the ride and each floor lamp the car passes, upward or downward', () => {
  const down = travelRoute(box(0), box(200, 290), 100).points
  const ride = { board: down[1]!.offset, alight: down[2]!.offset }
  const mid = (ride.board + ride.alight) / 2
  const lift = liftSchedule(down, [290, 0, 145])!
  expect([lift.board, lift.alight]).toEqual([ride.board, ride.alight])
  ;[ride.board, mid, ride.alight].forEach((at, i) => expect(lift.lamps[i]).toBeCloseTo(at))
  // Riding up passes the same floors in reverse; the lamp order still follows time.
  const up = travelRoute(box(200, 290), box(0), 100).points
  const back = liftSchedule(up, [0, 145, 290])!
  expect(back.lamps[0]).toBe(back.board)
  expect(back.lamps.at(-1)).toBeCloseTo(back.alight)
  // Walking along one floor never takes the lift.
  expect(liftSchedule(travelRoute(box(0), box(230), 100).points, [0])).toBeNull()
})

it('keeps a leftbound dweller facing the door through the lift and arrival', () => {
  const route = travelRoute(box(200, 145), box(0), 100)
  expect(route.points.map((point) => point.face)).toEqual([-1, -1, -1, -1])
})

it('has shared lift doors fully open for whichever rider boards first', () => {
  // The second rider starts later but closer: they board at 436 ms, the first at 911 ms.
  expect(
    mergeDoorStops([
      [0, 911, 1000, 1600],
      [83, 436, 520, 1120],
    ])
  ).toEqual([[0, 436, 1000, 1600]])
  // Stops that do not touch keep their own times.
  expect(
    mergeDoorStops([
      [2000, 2500, 2600, 3200],
      [0, 900, 1000, 1600],
    ])
  ).toEqual([
    [0, 900, 1000, 1600],
    [2000, 2500, 2600, 3200],
  ])
})

it('reverses closing lift doors from the frame showing instead of snapping them open', () => {
  const course = doorCourse([[0, 800, 1000, 1600]], 0, 8)
  const now = 1375 // five of eight frames closed
  expect(doorFrameAt(course, now)).toBe(3)
  const joined = doorCourse(
    [
      [-1375, -575, -375, 225],
      [0, 335, 420, 1020],
    ],
    3,
    8
  )
  expect(doorFrameAt(joined, 0)).toBe(3)
  const opening = Array.from({ length: 336 }, (_, ms) => doorFrameAt(joined, ms))
  opening.slice(1).forEach((frame, i) => expect([0, 1]).toContain(frame - opening[i]!))
  expect(opening.at(-1)).toBe(8)
  expect(doorFrameAt(joined, 1020)).toBe(0)
})

it('lets closing lift doors shut when the next rider is still far off', () => {
  const course = doorCourse(
    [
      [-1375, -575, -375, 225],
      [500, 1300, 1400, 2000],
    ],
    3,
    8
  )
  expect(course).toEqual([
    [0, 3],
    [225, 0],
    [500, 0],
    [1300, 8],
    [1400, 8],
    [2000, 0],
  ])
})

it('holds lift doors that already stand open until the last rider is through', () => {
  const course = doorCourse(
    [
      [-900, -50, 100, 700],
      [0, 300, 400, 1000],
    ],
    8,
    8
  )
  expect([0, 200, 399].map((ms) => doorFrameAt(course, ms))).toEqual([8, 8, 8])
  expect(doorFrameAt(course, 1000)).toBe(0)
})
