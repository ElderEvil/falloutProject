// Keep the two walks in step with dweller-wander and dweller-face in RoomDwellers.
export function roomClip(activity: string, phase: number, cycle: number, canWalk: boolean) {
  if (canWalk && ((phase >= 0.1 && phase < 0.3) || (phase >= 0.7 && phase < 0.9))) return 'walk'
  if (phase < 0.3 || phase >= 0.7) {
    if (phase >= 0.9 && ['rest', 'speaker', 'listener', 'exercise', 'lift'].includes(activity))
      return 'stretch'
    return activity === 'power' && cycle % 3 === 2 ? 'wipe' : 'idle'
  }
  switch (activity) {
    case 'speaker':
    case 'listener':
      if (cycle % 2) return cycle % 4 === 1 ? 'sit' : 'doze'
      return activity === (phase < 0.5 ? 'speaker' : 'listener') ? 'talk' : 'idle'
    case 'rest':
      return cycle % 2 ? 'doze' : 'sit'
    case 'power':
      return cycle % 2 ? 'work' : 'operate'
    case 'bubble':
      return 'operate'
    case 'box':
      return 'attack'
    case 'exercise':
      return 'run'
    case 'play':
      return 'talk'
    case 'cook':
    case 'water':
    case 'repair':
    case 'broadcast':
    case 'lift':
    case 'dance':
    case 'read':
      return activity
    case 'glint':
      return 'work'
    default:
      return 'idle'
  }
}

// The same numbered idle is a different action for each species. Avoid travelling
// tricks (especially the cat's roll) inside a stationary, wall-bounded slot.
const catIdles = ['Idle08', 'Idle03', 'Idle01', 'Idle06']
const dogIdles = ['Idle04', 'Idle05', 'Idle02', 'Idle06']
export function companionClip(species: string, action: string, phase: number, cycle: number) {
  if (action === 'walk') return 'Walk'
  if (species !== 'cat' && species !== 'dog') return 'Idle01'
  if (phase < 0.3 || phase >= 0.7) return 'Stand'
  if (action === 'doze') return species === 'dog' ? 'Idle06' : 'Idle03'
  const idles = species === 'dog' ? dogIdles : catIdles
  return idles[cycle % idles.length]
}
