import { expect, it } from 'vite-plus/test'
import { filterDwellersByName } from '@/modules/dwellers/utils/rosterSearch'

const dwellers = [
  { id: '1', first_name: 'Mira', last_name: 'Sato' },
  { id: '2', first_name: 'Gale', last_name: null },
  { id: '3', first_name: 'David', last_name: 'Sato' },
]

it('returns the roster untouched for a blank query', () => {
  expect(filterDwellersByName(dwellers, '   ').map((dweller) => dweller.id)).toEqual([
    '1',
    '2',
    '3',
  ])
})

it('matches first name, last name or the full name regardless of case', () => {
  expect(filterDwellersByName(dwellers, 'sato').map((dweller) => dweller.id)).toEqual(['1', '3'])
  expect(filterDwellersByName(dwellers, ' mira ').map((dweller) => dweller.id)).toEqual(['1'])
  expect(filterDwellersByName(dwellers, 'mira sato').map((dweller) => dweller.id)).toEqual(['1'])
})

it('returns an empty list when nobody matches', () => {
  expect(filterDwellersByName(dwellers, 'nobody')).toEqual([])
})
