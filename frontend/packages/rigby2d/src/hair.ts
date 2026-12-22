const cuts = {
  none: 'Original hair',
  mohawk: 'Raider mohawk',
  spikes: 'Wild spikes',
  flat: 'Flat top',
}

export function hairChoices(sex: string | undefined): typeof cuts & { bearded?: string } {
  return sex === 'male'
    ? { ...cuts, bearded: 'Mohawk + beard' }
    : { ...cuts, spikes: 'Spiked ponytail' }
}

export const naturalTints = ['black', 'blonde', 'brunette', 'brown', 'gray', 'red'] as const
export const hairDyes = ['violet', 'aurora', ...naturalTints] as const
export type HairDye = (typeof hairDyes)[number]
export function portraitCut(url?: string | null) {
  const standard = url?.match(/_Cut(Mohawk|Spikes|Flat|Bearded)\.webp$/)?.[1]
  const legendary = url?.match(
    /^\/static\/legendary_dweller_images\/(mohawk|spikes|flat|bearded)\//
  )?.[1]
  return standard?.toLowerCase() ?? legendary
}

export function portraitDye(url?: string | null) {
  const folder = url?.match(/^\/static\/legendary_dweller_images\/(\w+)\//)?.[1]
  const standard = url?.match(
    /\/variants\/adult\/FOS_Dw_Default_Human_(?:Male|Female)_Skin[A-Za-z]+_Hair([A-Za-z]+)\.webp$/
  )?.[1]
  return hairDyes.find((dye) => dye === (folder ?? standard?.toLowerCase()))
}
