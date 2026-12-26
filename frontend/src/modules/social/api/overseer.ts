import { api, apiGet, apiPost } from '@/core/utils/api'
import type { OrderDesk, Overseer, OverseerCandidate } from '../models/petition'

export const overseerApi = {
  appoint: (vaultId: string, dwellerId: string) =>
    apiPost<Overseer>(`/api/v1/overseer/vault/${vaultId}`, { dweller_id: dwellerId }),

  candidates: (vaultId: string) =>
    apiGet<OverseerCandidate[]>(`/api/v1/overseer/vault/${vaultId}/candidates`),

  issueOrder: (vaultId: string, orderKey: string, overseerId: string) =>
    apiPost<OrderDesk>(`/api/v1/overseer/vault/${vaultId}/order`, {
      order_key: orderKey,
      overseer_id: overseerId,
    }),

  // The DELETE answers 204 with no body; a cleared or already-empty chair is both a no-op.
  recall: (vaultId: string) => api.delete<void>(`/api/v1/overseer/vault/${vaultId}`),
}
