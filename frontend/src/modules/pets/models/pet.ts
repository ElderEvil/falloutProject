import type { components } from '@/core/types/api.generated'
import type { PetLook } from '@fallout/rigby2d/pets'
import petLooks from '@fallout/rigby2d/pet-looks'

// Pet types derived from the generated API schema — never hand-defined.
export type Pet = components['schemas']['PetRead']

// Square pet rig frame as a fraction of the owner's height.
export const combatPetHeight = 0.35
export const groundPetScale = (species: PetLook['species']) => (species === 'dog' ? 1.85 : 1.3)
export const vaultPetHeight = (species: PetLook['species']) =>
  species === 'dog' || species === 'cat' ? combatPetHeight * groundPetScale(species) : 0.5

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
