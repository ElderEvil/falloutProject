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
