import type { components } from '@/core/types/api.generated'

// Pet types derived from the generated API schema — never hand-defined.
export type Pet = components['schemas']['PetRead']

/** Named parrots use their breed artwork; retain hovering for missing-image fallbacks. */
export function isFlyingPet(pet: Pick<Pet, 'name' | 'image_url'>): boolean {
  return (
    /parrot|alien(?:%20|[ _])drone/i.test(`${pet.name} ${pet.image_url ?? ''}`) ||
    ['butch', 'polly', 'vinnie', 'wanderer'].includes(pet.name.trim().toLowerCase())
  )
}
