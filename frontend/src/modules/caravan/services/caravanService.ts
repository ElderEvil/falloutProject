import type { components } from '@/core/types/api.generated'
import { apiGet, apiPost } from '@/core/utils/api'

export type CaravanState = components['schemas']['CaravanVisitStateRead']
export type CaravanStockLine = components['schemas']['CaravanVisitStockLineRead']
export type CaravanMerchant = components['schemas']['CaravanMerchantRead']
export type CaravanBuyResult = components['schemas']['CaravanVisitBuyRead']

export const caravanService = {
  /** Who is in town (or next), the shelf with what is left, and the vault's caps. */
  async fetchState(vaultId: string): Promise<CaravanState> {
    return apiGet<CaravanState>(`/api/v1/vaults/${vaultId}/caravan`)
  },

  /** Take a quantity of one SKU off the cart; caps leave, the item is granted server-side. */
  async buy(vaultId: string, itemName: string, quantity: number): Promise<CaravanBuyResult> {
    return apiPost<CaravanBuyResult>(`/api/v1/vaults/${vaultId}/caravan/buy`, {
      item_name: itemName,
      quantity,
    })
  },
}
