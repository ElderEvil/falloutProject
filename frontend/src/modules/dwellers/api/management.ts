import { api, apiGet, apiPost, apiPut } from '@/core/utils/api'
import type { components, operations } from '@/core/types/api.generated'
import type { Dweller } from '../models/dweller'

type AutoAssignResponse = components['schemas']['AutoAssignResponse']
type DwellerWithRoom = Dweller & { room_id: string | null }
type DeletedDwellers =
  operations['read_deleted_dwellers_by_vault_api_v1_dwellers_vault__vault_id__deleted_get']['responses'][200]['content']['application/json']
type RestoredDweller =
  operations['restore_dweller_api_v1_dwellers__dweller_id__restore_post']['responses'][200]['content']['application/json']

export function moveToRoom(dwellerId: string, roomId: string): Promise<DwellerWithRoom> {
  return apiPost<DwellerWithRoom>(`/api/v1/dwellers/${dwellerId}/move_to/${roomId}`)
}

export function softDelete(dwellerId: string): Promise<Dweller> {
  return apiPost<Dweller>(`/api/v1/dwellers/${dwellerId}/soft-delete`)
}

/** Soft-deleted dwellers awaiting reclaim; restoring one returns them to the vault. */
export function getDeletedDwellers(vaultId: string, limit?: number): Promise<DeletedDwellers> {
  return apiGet<DeletedDwellers>(`/api/v1/dwellers/vault/${vaultId}/deleted`, {
    params: limit ? { limit } : undefined,
  })
}

export function restoreDweller(dwellerId: string): Promise<RestoredDweller> {
  return apiPost<RestoredDweller>(`/api/v1/dwellers/${dwellerId}/restore`)
}

export function updateDweller(
  dwellerId: string,
  payload: Record<string, unknown>
): Promise<DwellerWithRoom> {
  return apiPut<DwellerWithRoom>(`/api/v1/dwellers/${dwellerId}`, payload)
}

export function autoAssign(dwellerId: string): Promise<DwellerWithRoom> {
  return apiPost<DwellerWithRoom>(`/api/v1/dwellers/${dwellerId}/auto_assign`)
}

export function rename(
  dwellerId: string,
  payload: { first_name: string; last_name?: string | null }
): Promise<Dweller> {
  return api.patch<Dweller>(`/api/v1/dwellers/${dwellerId}/rename`, payload)
}

export function unassignAll(vaultId: string): Promise<{ unassigned_count: number }> {
  return apiPost<{ unassigned_count: number }>(`/api/v1/vaults/${vaultId}/dwellers/unassign-all`)
}

export type VaultAutoAssignEndpoint =
  | 'auto-assign-production'
  | 'auto-assign-training'
  | 'auto-assign-all'
  | 'auto-assign-crafting'

export function autoAssignVault(
  endpoint: VaultAutoAssignEndpoint,
  vaultId: string,
  ageGroup?: string
): Promise<AutoAssignResponse> {
  const query = ageGroup ? `?age_group=${ageGroup}` : ''
  return apiPost<AutoAssignResponse>(`/api/v1/vaults/${vaultId}/dwellers/${endpoint}${query}`, null)
}

export function readDwellerTemplates() {
  return apiGet<components['schemas']['DwellerCreateWithoutVaultID'][]>(
    '/api/v1/dwellers/read_data/'
  )
}
