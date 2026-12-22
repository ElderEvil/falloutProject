import { api, apiGet, apiPost, apiPut } from '@/core/utils/api'
import type { components } from '@/core/types/api.generated'
import type { CompatibilityScore, Relationship, RelationshipCreate } from '../models/relationship'
import { isAmbientKind } from '../models/ambient'

export interface VaultBreedingStats {
  relationships_updated: number
  conceptions: number
  births: number
  children_aged: number
}

export interface ProcessVaultBreedingResponse {
  stats: VaultBreedingStats
}

/** Wire rows as the API returns them; `Relationship` is the UI model. */
type RelationshipRead = components['schemas']['RelationshipRead']
type VaultRelationshipRead = components['schemas']['VaultRelationshipRead']

/**
 * Convert a wire row to the UI model once, at the module boundary. Fields are
 * listed explicitly so a backend addition cannot reach the UI unnoticed: the
 * vault read adds bond pace and the read-derived cues to the stored pair that
 * the single-record endpoints return.
 */
function toRelationship(row: RelationshipRead | VaultRelationshipRead): Relationship {
  if (!('bond_change_per_tick' in row)) return { ...row }
  return {
    id: row.id,
    dweller_1_id: row.dweller_1_id,
    dweller_2_id: row.dweller_2_id,
    relationship_type: row.relationship_type,
    affinity: row.affinity,
    bond_change_per_tick: row.bond_change_per_tick,
    bond_tick_seconds: row.bond_tick_seconds,
    conception_potential: row.conception_potential,
    same_race: row.same_race,
    average_charisma: row.average_charisma,
    can_make_partners: row.can_make_partners,
    // The wire sends null for "no cue"; the UI model leaves the field unset.
    discomfort_severity: row.discomfort_severity ?? undefined,
    discomfort_source: row.discomfort_source ?? undefined,
    tension_tier: row.tension_tier,
    tension_next_at: row.tension_next_at,
    shares_room: row.shares_room,
    in_living_quarters: row.in_living_quarters,
    social_blocker: row.social_blocker,
    // A kind the catalog does not know arrives from a newer backend; drop it here.
    ambient_kind: isAmbientKind(row.ambient_kind) ? row.ambient_kind : null,
    // Same guard for the memory: a newer backend may name an unknown past kind.
    ambient_last_kind: isAmbientKind(row.ambient_last_kind) ? row.ambient_last_kind : null,
    ambient_last_at: row.ambient_last_at ?? null,
    ambient_line: row.ambient_line ?? null,
  }
}

export const relationshipApi = {
  getByVault: async (vaultId: string): Promise<Relationship[]> => {
    const rows = await apiGet<VaultRelationshipRead[]>(`/api/v1/relationships/vault/${vaultId}`)
    return rows.map(toRelationship)
  },

  get: async (relationshipId: string): Promise<Relationship> =>
    toRelationship(await apiGet<RelationshipRead>(`/api/v1/relationships/${relationshipId}`)),

  create: async (data: RelationshipCreate): Promise<Relationship> =>
    toRelationship(await apiPost<RelationshipRead>('/api/v1/relationships/', data)),

  moveTogether: (relationshipId: string, roomId: string) =>
    apiPut<void>(`/api/v1/relationships/${relationshipId}/quarters/${roomId}`),

  initiateRomance: async (relationshipId: string): Promise<Relationship> =>
    toRelationship(
      await apiPut<RelationshipRead>(`/api/v1/relationships/${relationshipId}/romance`)
    ),

  makePartners: async (relationshipId: string): Promise<Relationship> =>
    toRelationship(
      await apiPut<RelationshipRead>(`/api/v1/relationships/${relationshipId}/partner`)
    ),

  marry: async (relationshipId: string): Promise<Relationship> =>
    toRelationship(await apiPut<RelationshipRead>(`/api/v1/relationships/${relationshipId}/marry`)),

  breakUp: (relationshipId: string) =>
    api.delete<{ message: string }>(`/api/v1/relationships/${relationshipId}`),

  getCompatibility: (dweller1Id: string, dweller2Id: string) =>
    apiGet<CompatibilityScore>(`/api/v1/relationships/compatibility/${dweller1Id}/${dweller2Id}`),

  processVaultBreeding: (vaultId: string) =>
    apiPost<ProcessVaultBreedingResponse>(`/api/v1/relationships/vault/${vaultId}/process`),
}
