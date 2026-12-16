import { expect, it } from 'vite-plus/test'
import {
  entrySide,
  fireIntensity,
  invaderCount,
  invadersDown,
} from '@/modules/dwellers/models/roomIncident'

it('groups difficulty 1–10 into bounded waves', () => {
  expect([0, 1, 3, 4, 6, 7, 10, 12].map(invaderCount)).toEqual([1, 1, 1, 2, 2, 3, 3, 3])
})
it('enters from the edge facing the shaft', () => {
  expect(entrySide(3)).toBe('right')
  expect(entrySide(7)).toBe('left')
  expect(entrySide(8, 10)).toBe('right')
})
it('reduces the flames as containment advances', () => {
  expect(
    [0, 40, 75, 100].map((current) => fireIntensity({ current, target: 100, label: '' }))
  ).toEqual(['high', 'medium', 'low', 'low'])
  expect(fireIntensity({ current: 0, target: 0, label: '' })).toBe('high')
})
it('drops one invader for each share of the fight won, never more than are standing', () => {
  const at = (current: number, target = 90) => ({ current, target, label: '' })
  expect([0, 29, 30, 60, 90, 120].map((current) => invadersDown(at(current), 3))).toEqual([
    0, 0, 1, 2, 3, 3,
  ])
  expect(invadersDown(at(5, 0), 3)).toBe(0)
})
