import { apiGet, apiPost } from '@/core/utils/api'
import type { PetitionCase, PetitionOptionKey, PetitionRuling } from '../models/petition'

export const petitionApi = {
  getCase: (vaultId: string) => apiGet<PetitionCase | null>(`/api/v1/petition/vault/${vaultId}`),

  rule: (vaultId: string, relationshipId: string, optionKey: PetitionOptionKey) =>
    apiPost<PetitionRuling>(`/api/v1/petition/vault/${vaultId}/rule`, {
      relationship_id: relationshipId,
      option_key: optionKey,
    }),
}
