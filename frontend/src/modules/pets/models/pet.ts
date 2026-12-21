import type { components } from '@/core/types/api.generated'
import type { PetLook } from '@/modules/dwellers/dev/models/petRig'

// Pet types derived from the generated API schema — never hand-defined.
export type Pet = components['schemas']['PetRead']

/** Named parrots use their breed artwork; retain hovering for missing-image fallbacks. */
export function isFlyingPet(pet: Pick<Pet, 'name' | 'image_url'>): boolean {
  return (
    /parrot|alien(?:%20|[ _])drone/i.test(`${pet.name} ${pet.image_url ?? ''}`) ||
    ['butch', 'polly', 'vinnie', 'wanderer'].includes(pet.name.trim().toLowerCase())
  )
}

// PetRead has no breed field. Named pets share the catalog's breed image.
// Match the closest available coat, leaving other species on their badge.
const looks = new Map<string, PetLook>()
function register(species: PetLook['species'], coat: number, breeds: string[]) {
  for (const breed of breeds) looks.set(breed, { species, coat })
}
register('cat', 0, ['havana brown', 'siamese', 'sphynx'])
register('cat', 1, ['maine coon', 'laperm', 'somali'])
register('cat', 2, [
  'british shorthair',
  'burmilla',
  'lykoi',
  'persian',
  'mr. pebbles',
  'scottish fold',
])
register('cat', 3, ['manx', 'stubbs', 'shakespeare', 'turkish van'])
register('cat', 4, ['american shorthair', 'ocicat', "pallas's cat", 'toyger'])
register('cat', 5, ['bombay'])
register('cat', 7, ['abyssinian'])
register('dog', 0, ['st. bernard', 'brittany', 'collie', 'australian shepherd'])
register('dog', 1, [
  'husky',
  'german shepherd',
  'belgian malinois',
  'dogmeat',
  'dogmeat (fallout 4)',
  'cx404',
  'cattle dog',
  'doberman',
])
register('dog', 2, ['bloodhound', 'boxer', 'pit bull terrier'])
register('dog', 3, ['english mastiff', 'golden retriever', 'greyhound', 'poodle'])
register('dog', 4, ['dalmatian', 'pongo', 'german pointer'])
register('dog', 5, ['black lab', 'rottweiler'])
register('dog', 7, ['akita'])

export function vaultPet(pet: Pick<Pet, 'name' | 'image_url'>) {
  const breed = pet.image_url
    ?.split(/[?#]/)[0]
    ?.split('/')
    .pop()
    ?.toLowerCase()
    .replace(/%20|_/g, ' ')
    .replace(/%27/g, "'")
    .replace(/^fos |\.[^.]+$/g, '')
  return looks.get(breed ?? '') ?? looks.get(pet.name.trim().toLowerCase())
}
