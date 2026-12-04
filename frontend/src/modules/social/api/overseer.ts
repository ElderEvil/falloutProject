import { api, apiPost } from '@/core/utils/api'
import type { Overseer } from '../models/petition'

export const overseerApi = {
  appoint: (vaultId: string, dwellerId: string) =>
    apiPost<Overseer>(`/api/v1/overseer/vault/${vaultId}`, { dweller_id: dwellerId }),

  // The DELETE answers 204 with no body; a cleared or already-empty chair is both a no-op.
  recall: (vaultId: string) => api.delete<void>(`/api/v1/overseer/vault/${vaultId}`),
}
