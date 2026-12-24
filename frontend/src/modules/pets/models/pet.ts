import type { components } from '@/core/types/api.generated'
import type { PetLook } from '@fallout/rigby2d/pets'
import petLooks from '@fallout/rigby2d/pet-looks'

// Pet types derived from the generated API schema — never hand-defined.
export type Pet = components['schemas']['PetRead']

// Square pet rig frame as a fraction of the owner's height.
export const combatPetHeight = 0.35
const groundPetScales: Partial<Record<PetLook['species'], number>> = {
  dog: 1.85,
  cat: 0.96,
  'mini-deathclaw': 1.92,
}
export const groundPetScale = (species: PetLook['species']) => groundPetScales[species] ?? 1.3
export const vaultPetHeight = (species: PetLook['species']) =>
  species in groundPetScales ? combatPetHeight * groundPetScale(species) : 0.5

export type FlyingPetPhase = 'ground' | 'takeoff' | 'hover' | 'landing'

export const isFlyingSpecies = (species: string | undefined): boolean =>
  species === 'macaw' || species === 'drone'

/** Hover lift as a fraction of the owner's height in the unified pet stage. */
export const flyingPetHover = (species: PetLook['species'] | undefined): number =>
  species === 'drone' ? 0.38 : 0.4

/** Flight clips available on both flying skeletons; ground clips stay for landing. */
export function flyingPetClip(
  species: PetLook['species'] | undefined,
  phase: FlyingPetPhase,
  moving = false
): string {
  if (!isFlyingSpecies(species)) return 'Stand'
  if (phase === 'takeoff') return 'Walk_To_Fly'
  if (phase === 'landing') return 'Fly_To_Walk'
  if (phase === 'ground') return 'Stand'
  return moving && species === 'macaw' ? 'Run_Fly' : 'Walk_Fly'
}

/** Named parrots use their breed artwork; retain hovering for missing-image fallbacks. */
export function isFlyingPet(pet: Pick<Pet, 'name' | 'image_url'>): boolean {
  return (
    /parrot|alien(?:%20|[ _])drone/i.test(`${pet.name} ${pet.image_url ?? ''}`) ||
    ['butch', 'polly', 'vinnie', 'wanderer'].includes(pet.name.trim().toLowerCase())
  )
}

function isPetSpecies(value: string): value is PetLook['species'] {
  return ['cat', 'dog', 'macaw', 'mini-deathclaw', 'rollerbrain', 'drone'].includes(value)
}
function normalisePetName(value: string): string {
  let decoded = value
  try {
    decoded = decodeURIComponent(value)
  } catch {
    // Keep malformed URLs searchable by their raw spelling.
  }
  return decoded
    .toLowerCase()
    .replace(/^fos /, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

// PetRead has no breed field. Named pets share the catalog's breed image.
// The generated table comes from the APK's PetPiece metadata, so every breed
// maps to its own coat instead of a rough colour approximation.
const looks = new Map<string, PetLook>()
for (const [species, data] of Object.entries(petLooks)) {
  if (!isPetSpecies(species)) continue
  for (const [alias, coat] of Object.entries(data.aliases)) {
    if (alias === 'default') continue
    looks.set(alias, { species, coat })
  }
}

export function vaultPet(pet: Pick<Pet, 'name' | 'image_url'>) {
  const file = pet.image_url?.split(/[?#]/)[0]?.split('/').pop() ?? ''
  const breed = normalisePetName(file.replace(/\.[^.]+$/, ''))
  return looks.get(breed) ?? looks.get(normalisePetName(pet.name))
}

// Frame at contact (30 fps) and forward reach in the rig's 460-unit viewport.
// Keep this small so selecting a replay doesn't load the skeletal tracks.
const strikes = {
  dog: [
    [18, 160],
    [31, 165],
    [24, 223],
  ],
  cat: [
    [35, 79],
    [38, 172],
    [31, 226],
  ],
  macaw: [
    [18, 291],
    [17, 148],
    [20, 171],
  ],
  rollerbrain: [
    [19, 332],
    [31, 378],
    [23, 375],
  ],
  drone: [[19, 0]],
} as const

export function petStrike(species: PetLook['species'], seed: number) {
  if (species === 'mini-deathclaw') return
  const variants = strikes[species]
  const index = Math.abs(seed) % variants.length
  const [frame, x] = variants[index]
  return {
    clip: ['Fight_Attack', 'Fight_Attack_02', 'Fight_Attack_03'][index],
    contact: frame / 30,
    reach: x / 460,
  }
}
