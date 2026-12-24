/** How a dweller attempts each SPECIAL check at an expedition site. */
const CHECK_CLIPS: Readonly<Record<string, string>> = {
  strength: 'challengePickAxe',
  perception: 'challengePerception01',
  endurance: 'challengeBarrels01',
  charisma: 'talk',
  intelligence: 'challengeHacking',
  agility: 'challengeDucking',
  luck: 'glance',
}

export const CHECK_REACTION_MS = 1800

export function checkClip(stat?: string | null): string | undefined {
  return stat ? CHECK_CLIPS[stat.toLowerCase()] : undefined
}

export function checkReaction(passed?: boolean | null): 'victory' | 'defeat' | undefined {
  return passed == null ? undefined : passed ? 'victory' : 'defeat'
}
