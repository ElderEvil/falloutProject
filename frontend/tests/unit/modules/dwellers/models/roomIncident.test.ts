import { expect, it } from 'vite-plus/test'
import {
  entrySide,
  exchangeAction,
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
  // Outside attackers walk in through the vault door on the left, then come up from the lift.
  const raid = { type: 'raider_attack' } as const
  expect(entrySide(0, undefined, { ...raid, rooms_affected: ['door'] })).toBe('left')
  expect(entrySide(0, undefined, { ...raid, rooms_affected: ['door', 'diner'] })).toBe('right')
  expect(entrySide(0, undefined, { type: 'mole_rat_attack', rooms_affected: ['diner'] })).toBe(
    'right'
  )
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

it('trades blows after the entrance and staggers the rear ranks', () => {
  const sequence = (invader: boolean, index = 0) =>
    Array.from({ length: 10 }, (_, step) => exchangeAction(step, index, invader).clip)
  expect(sequence(false)).toEqual([
    'idle',
    'idle',
    'attack',
    'attack',
    'idle',
    'idle',
    'idle',
    'hit',
    'idle',
    'idle',
  ])
  expect(sequence(true)).toEqual([
    'special',
    'special',
    'idle',
    'hit',
    'idle',
    'idle',
    'attack',
    'attack',
    'idle',
    'idle',
  ])
  expect(sequence(true, 1)[6]).toBe('idle')
  expect(sequence(true, 1)[8]).toBe('attack')
  expect(exchangeAction(10, 0, false).clip).toBe('attack')
})

it('only reacts to a real attacker and directs both ranks at a lone target', () => {
  expect(exchangeAction(4, 1, true, 1, 2).clip).toBe('idle')
  expect(exchangeAction(4, 0, true, 2, 1).clip).toBe('hit')
  expect(exchangeAction(8, 0, false, 1, 2).clip).toBe('hit')
  expect(exchangeAction(7, 2, false, 3, 1).clip).toBe('idle')
})
