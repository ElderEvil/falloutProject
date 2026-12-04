import { apiGet, apiPost } from '@/core/utils/api'
import type { PetitionBoard, PetitionOptionKey, PetitionRuling } from '../models/petition'

export const petitionApi = {
  getBoard: (vaultId: string) => apiGet<PetitionBoard>(`/api/v1/petition/vault/${vaultId}`),

  rule: (vaultId: string, relationshipId: string, optionKey: PetitionOptionKey) =>
    apiPost<PetitionRuling>(`/api/v1/petition/vault/${vaultId}/rule`, {
      relationship_id: relationshipId,
      option_key: optionKey,
    }),
}
