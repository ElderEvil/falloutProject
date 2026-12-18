import type { components } from '@/core/types/api.generated'

// Type aliases from generated OpenAPI schemas
export type WastelandLocationWithDwellers = components['schemas']['WastelandLocationWithDwellers']
export type VaultMarkerRead = components['schemas']['VaultMarkerRead']
export type PlayerVaultMarkerRead = components['schemas']['PlayerVaultMarkerRead']
export type DiscoveryRouteRead = components['schemas']['DiscoveryRouteRead']
export type VaultMapResponse = components['schemas']['VaultMapResponse']
export type DwellerRef = components['schemas']['DwellerRef']
export type PlaceGroup = components['schemas']['PlaceGroupRead']
export type ExpeditionSiteMarkerRead = components['schemas']['ExpeditionSiteMarkerRead']
export type CombatZoneMarkerRead = components['schemas']['CombatZoneMarkerRead']
export type TollboothRead = components['schemas']['TollboothRead']
export type CollectibleSetProgressRead = components['schemas']['CollectibleSetProgressRead']
export type WorldSlotRead = components['schemas']['WorldSlotRead']
export type WorldSnapshotRead = components['schemas']['WorldSnapshotRead']

export interface ExplorerTrack {
  explorationId: string
  dwellerId: string
  dwellerName: string
  /**
   * Display names of the dispatch party, anchor first, resolved from the
   * exploration party endpoint. Holds just the anchor for a solo run and is
   * empty when no name is known; free-roam runs never render it.
   */
  partyNames: string[]
  status: 'active' | 'returning'
  health: number | null
  radiation: number | null
  maxHealth: number | null
  targetLocationId: string | null
  lastKnown: { coord_x: number; coord_y: number } | null
  dwellerThumbnailUrl?: string | null
  /** The current leg's planned road path in wire units; empty when the run walks straight. */
  plannedRoute?: [number, number][]
}

export type MarkerClickPayload =
  | { kind: 'location'; data: WastelandLocationWithDwellers }
  | { kind: 'vault'; data: VaultMarkerRead }
  | { kind: 'site'; data: ExpeditionSiteMarkerRead }
  | { kind: 'combat_zone'; data: CombatZoneMarkerRead }
