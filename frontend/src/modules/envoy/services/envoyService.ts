import { api, apiGet, apiPost } from '@/core/utils/api'
import type {
  EnvoyConfig,
  Holotape,
  RadioCode,
  RadioContact,
  RaidDefence,
  EnvoyFiling,
  EnvoyRelation,
  EnvoySignal,
  Raid,
  RaidRecon,
  TreatyKind,
} from '../models/envoy'

const base = (vaultId: string) => `/api/v1/vaults/${vaultId}/envoy`

export const envoyService = {
  tapes: (id: string) =>
    apiGet<Holotape[]>(`${base(id)}/holotapes`, { skipErrorNotification: true }),
  sendTape: (id: string, target: string, pcm: string) =>
    apiPost<void>(
      `${base(id)}/holotapes`,
      { target_vault_id: target, pcm },
      { skipErrorNotification: true }
    ),
  eraseTape: (id: string, tape: string) =>
    api.delete(`${base(id)}/holotapes/${tape}`, { skipErrorNotification: true }),
  /** Every live vault with this vault's relation, plus the radio-range flag. */
  signals: (vaultId: string) => apiGet<EnvoySignal[]>(`${base(vaultId)}/signals`),
  defence: (vaultId: string) => apiGet<RaidDefence>(`${base(vaultId)}/defence`),
  invite: (id: string) =>
    apiPost<RadioCode>(`${base(id)}/radio-code`, {}, { skipErrorNotification: true }),
  find: (id: string, code: string) =>
    apiPost<RadioContact>(`${base(id)}/find`, { code }, { skipErrorNotification: true }),
  hail: (vaultId: string, targetVaultId: string, radio_code?: string) =>
    apiPost<EnvoyFiling>(`${base(vaultId)}/hail`, { target_vault_id: targetVaultId, radio_code }),
  /** Offer one rung of the ladder; nothing moves until the recipient answers. */
  fileTreaty: (vaultId: string, targetVaultId: string, kind: TreatyKind) =>
    apiPost<EnvoyFiling>(`${base(vaultId)}/treaties`, { target_vault_id: targetVaultId, kind }),
  /** A declaration is an act, not an offer: the relation comes back at WAR. */
  declareWar: (vaultId: string, targetVaultId: string) =>
    apiPost<EnvoyRelation>(`${base(vaultId)}/declare`, { target_vault_id: targetVaultId }),
  scoutRaid: (vaultId: string, targetId: string) =>
    apiGet<RaidRecon>(`/api/v1/vaults/${vaultId}/raids/${targetId}/recon`),
  /** Send a raid party at a vault found on the atlas; the launch is also the declaration of war. */
  launchRaid: (vaultId: string, targetVaultId: string, dwellerIds: string[]) =>
    apiPost<Raid>(`/api/v1/vaults/${vaultId}/raids`, {
      target_vault_id: targetVaultId,
      dweller_ids: dwellerIds,
    }),
  /** This vault's raids in both directions; due raids settle before the list returns. */
  raids: (vaultId: string) => apiGet<Raid[]>(`${base(vaultId)}/raids`),
  activeRaids: (vaultId: string) =>
    apiGet<Raid[]>(`/api/v1/vaults/${vaultId}/raids?active_only=true`),
  respond: (vaultId: string, filingId: string, accept: boolean) =>
    apiPost<EnvoyFiling>(`${base(vaultId)}/filings/${filingId}/respond`, { accept }),
  /** Both directions of this vault's filings, newest first. */
  log: (vaultId: string) => apiGet<EnvoyFiling[]>(`${base(vaultId)}/log`),
  /** The server's effective knobs, so the terminal never invents a rule. */
  config: (vaultId: string) => apiGet<EnvoyConfig>(`${base(vaultId)}/config`),
}
