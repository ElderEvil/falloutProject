import { apiGet } from '@/core/utils/api'
import type { components } from '@/core/types/api.generated'

export type WorldEvent = components['schemas']['WorldEventRead']

const getEvent = (vaultId: string) => apiGet<WorldEvent>(`/api/v1/vaults/${vaultId}/world-event`)

export const worldEventService = { getEvent }
