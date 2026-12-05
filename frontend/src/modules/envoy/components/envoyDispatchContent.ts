import type { TreatyKind } from '../models/envoy'

/** One headline number in the dispatch dialog's 2-cell metric grid. */
export interface EnvoyDispatchMetric {
  label: string
  value: string
  icon: string
  tone?: 'primary' | 'accent' | 'danger' | 'caps'
}

/**
 * Everything that differs between two dispatches over the same shell: the
 * header, the quoted terms, the two numbers and the filing action.
 */
export interface EnvoyDispatchContent {
  title: string
  icon: string
  copyLabel: string
  copy: string
  metrics: [EnvoyDispatchMetric, EnvoyDispatchMetric]
  note: string
  confirmLabel: string
  confirmIcon: string
  errorTitle: string
}

/** The band carries no free text: one canned dispatch, no message field anywhere. */
export const HAIL_DISPATCH =
  'UNMET VAULT, THIS IS A CALLSIGN ON EMERGENCY BAND 47.2. WE HAVE YOU ON THE ATLAS AND ARE IN RADIO RANGE. ACKNOWLEDGE THIS HAIL AND WE OPEN A LINE.'

const TREATY_TERMS: Record<TreatyKind, string> = {
  ACCORD:
    'An accord opens the trade gate between both vaults. Each side pays its daily upkeep while the accord holds, and either side can offer the next rung.',
  COMPACT:
    'A compact is the top of the ladder: the trade gate stays open and the daily upkeep is the higher compact rate. It holds until it is refused or voided.',
  CEASEFIRE:
    'A truce stops the war drain and freezes the pair at CEASEFIRE. It lapses back to CONTACT when the clock runs out, unless another filing lands first.',
}

export function hailDispatchContent(ttlHours: number): EnvoyDispatchContent {
  return {
    title: 'TRANSMIT HAIL',
    icon: 'mdi:radio-tower',
    copyLabel: 'CANNED DISPATCH',
    copy: HAIL_DISPATCH,
    metrics: [
      { label: 'COST', value: '0 CAPS', icon: 'mdi:coins', tone: 'caps' },
      { label: 'EXPIRES IN', value: `${ttlHours} H`, icon: 'mdi:timer-sand' },
    ],
    note: 'A hail is one canned dispatch — the band carries no free text. The answer opens the line or locks it; the log keeps the receipt either way.',
    confirmLabel: 'TRANSMIT',
    confirmIcon: 'mdi:access-point',
    errorTitle: 'TRANSMISSION REFUSED',
  }
}

export function treatyDispatchContent(
  kind: TreatyKind,
  upkeepPerDay: number,
  ceasefireDays: number
): EnvoyDispatchContent {
  const ceasefire = kind === 'CEASEFIRE'
  return {
    title: `PROPOSE ${kind}`,
    icon: 'mdi:handshake-outline',
    copyLabel: 'TERMS',
    copy: TREATY_TERMS[kind],
    metrics: [
      {
        label: ceasefire ? 'WAR DRAIN' : 'UPKEEP',
        value: `${upkeepPerDay} CAPS/DAY`,
        icon: 'mdi:coins',
        tone: 'caps',
      },
      {
        label: ceasefire ? 'TRUCE' : 'BILLED',
        value: ceasefire ? `${ceasefireDays} DAYS` : 'PER WHOLE DAY',
        icon: 'mdi:timer-sand',
      },
    ],
    note: 'Nothing moves until the recipient answers. Refusing costs 5 standing and locks the band for this pair; the log keeps the receipt either way.',
    confirmLabel: `FILE ${kind}`,
    confirmIcon: 'mdi:file-document-outline',
    errorTitle: 'FILING REFUSED',
  }
}
