import type { components } from '@/core/types/api.generated'
import { api, apiGet, apiPost } from '@/core/utils/api'

type VaultReadWithNumbers = components['schemas']['VaultReadWithNumbers']
type VaultScenarioRead = components['schemas']['VaultScenarioRead']
export type VaultMode = components['schemas']['VaultModeEnum']
export type VaultVitalsHistory = components['schemas']['VaultVitalsHistoryResponse']
export type VaultVitalsSample = components['schemas']['VaultVitalsSample']
export type VaultPopulation = components['schemas']['PopulationSummary']
export type PopulationBucket = components['schemas']['PopulationBucket']
/** Windows the vitals endpoint accepts; the backend clamps to 1..24 hours. */
export type VitalsWindowHours = 1 | 6 | 24

/** Game state is not yet in the generated API schemas. */
export interface GameState {
  is_paused: boolean
  paused_at?: string | null
  resumed_at?: string | null
  total_game_time?: number
}

export function getVaults(): Promise<VaultReadWithNumbers[]> {
  return apiGet<VaultReadWithNumbers[]>('/api/v1/vaults/my')
}

export function getScenarioOptions(): Promise<VaultScenarioRead[]> {
  return apiGet<VaultScenarioRead[]>('/api/v1/vaults/scenarios')
}

/** Numbers a seeded wasteland signal already owns; creation refuses them. */
export function getReservedNumbers(): Promise<number[]> {
  return apiGet<number[]>('/api/v1/vaults/reserved-numbers')
}

export function createVault(payload: {
  number: number
  boosted: boolean
  vault_mode: VaultMode
  scenario?: string
}): Promise<{ id: string }> {
  return apiPost<{ id: string }>('/api/v1/vaults/initiate', payload)
}

export function deleteVault(id: string, hardDelete: boolean): Promise<unknown> {
  return api.delete(`/api/v1/vaults/${id}`, hardDelete ? { params: { hard_delete: true } } : {})
}

export function getVault(id: string): Promise<VaultReadWithNumbers> {
  return apiGet<VaultReadWithNumbers>(`/api/v1/vaults/${id}`)
}

export function getGameState(vaultId: string): Promise<GameState> {
  return apiGet<GameState>(`/api/v1/game/vaults/${vaultId}/game-state`)
}

/** Sampled vitals history, oldest sample first; pauses appear as time gaps. */
export function getVaultVitals(
  vaultId: string,
  windowHours: VitalsWindowHours = 6
): Promise<VaultVitalsHistory> {
  return apiGet<VaultVitalsHistory>(`/api/v1/game/vaults/${vaultId}/vitals`, {
    params: { window_hours: windowHours },
  })
}

/** Population counts per dimension; a snapshot of the roster, not a series. */
export function getVaultPopulation(vaultId: string): Promise<VaultPopulation> {
  return apiGet<VaultPopulation>(`/api/v1/game/vaults/${vaultId}/population`)
}

export function pauseVault(vaultId: string): Promise<GameState> {
  return apiPost<GameState>(`/api/v1/game/vaults/${vaultId}/pause`, {})
}

export function resumeVault(vaultId: string): Promise<GameState> {
  return apiPost<GameState>(`/api/v1/game/vaults/${vaultId}/resume`, {})
}

export function pingPresence(vaultId: string): Promise<unknown> {
  return apiPost(`/api/v1/game/vaults/${vaultId}/presence`, {})
}

export type VaultVisit = components['schemas']['VaultVisitRead']

export function createGuestPass(id: string) {
  return apiPost<components['schemas']['VaultPass']>(`/api/v1/vaults/${id}/guest-pass`, {})
}

export function revokeGuestPass(id: string) {
  return api.delete(`/api/v1/vaults/${id}/guest-pass`)
}

export function visitVault(id: string, token: string) {
  return apiPost<VaultVisit>(
    `/api/v1/vaults/${id}/visit`,
    { token },
    { skipErrorNotification: true }
  )
}
