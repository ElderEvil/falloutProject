import { expect, it } from 'vite-plus/test'
import { wardrobeOutfit } from '@fallout/rigby2d/wardrobe'
import { ASSEMBLED_IDS } from '@fallout/rigby2d/dwellers'
import { TRADER_LOOKS } from '@/modules/caravan/models/traderLooks'
import roster from '../../../../../backend/app/data/places/settlement_trade.json'

it('gives every caravan trader a figure and clothes that exist', () => {
  expect(Object.keys(TRADER_LOOKS).sort()).toEqual(
    roster.caravan_merchants.map(({ id }) => id).sort()
  )
  for (const { model, outfit } of Object.values(TRADER_LOOKS)) {
    expect(ASSEMBLED_IDS).toContain(model)
    expect(wardrobeOutfit(outfit, 'male')).toBeDefined()
  }
})
