import { expect, it } from 'vite-plus/test'
import { filterStorageItems } from '@/modules/storage/utils/storageFilters'

const items = [
  { id: 'a', name: 'Rusty Pistol', rarity: 'common', value: 12, damage_max: 6 },
  { id: 'b', name: 'Plasma Rifle', rarity: 'legendary', value: 120, damage_max: 42 },
  { id: 'c', name: 'Laser Pistol', rarity: 'rare', value: 45, damage_max: 18 },
]

it('keeps the incoming order when no filter or sort is set', () => {
  expect(filterStorageItems(items, {}).map((item) => item.id)).toEqual(['a', 'b', 'c'])
})

it('searches names without regard to case or surrounding whitespace', () => {
  expect(filterStorageItems(items, { query: '  pistol ' }).map((item) => item.id)).toEqual([
    'a',
    'c',
  ])
})

it('filters by exact rarity', () => {
  expect(filterStorageItems(items, { rarity: 'legendary' }).map((item) => item.id)).toEqual(['b'])
})

it('sorts weapons by damage, value and name without mutating the source', () => {
  expect(filterStorageItems(items, { sort: 'damage' }).map((item) => item.id)).toEqual([
    'b',
    'c',
    'a',
  ])
  expect(filterStorageItems(items, { sort: 'value' }).map((item) => item.id)).toEqual([
    'b',
    'c',
    'a',
  ])
  expect(filterStorageItems(items, { sort: 'name' }).map((item) => item.id)).toEqual([
    'c',
    'b',
    'a',
  ])
  expect(items.map((item) => item.id)).toEqual(['a', 'b', 'c'])
})

it('sorts rarity from legendary down and reads wrapped cards through the accessor', () => {
  expect(filterStorageItems(items, { sort: 'rarity' }).map((item) => item.id)).toEqual([
    'b',
    'c',
    'a',
  ])

  const grouped = items.map((item) => ({ item, count: 1 }))
  const result = filterStorageItems(grouped, { query: 'laser', getItem: (entry) => entry.item })
  expect(result.map((entry) => entry.item.id)).toEqual(['c'])
})

it('treats missing damage and rarity as the lowest rank', () => {
  const plain = [
    { id: 'x', name: 'Glue', rarity: 'common' },
    { id: 'y', name: 'Scrap', rarity: 'rare', damage_max: 0 },
  ]
  expect(filterStorageItems(plain, { sort: 'damage' }).map((item) => item.id)).toEqual(['x', 'y'])
  expect(filterStorageItems(plain, { sort: 'rarity' }).map((item) => item.id)).toEqual(['y', 'x'])
})
