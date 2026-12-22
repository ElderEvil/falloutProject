import { readSkeletonJson } from '../runtime'
import pets from '../assets/pets/pets.json'

export type PetSpecies = keyof typeof pets
export type PetLook = { species: PetSpecies; coat: number }
type Piece = {
  id: string
  label: string
  rect: [number, number, number, number]
  floppy?: boolean
}
type Motion = { source: string; frames: number; tracks: number[][][] }

export const PET_SPECIES = Object.keys(pets) as PetSpecies[]
export const speciesLabels: Record<PetSpecies, string> = {
  cat: 'Cat',
  dog: 'Dog',
  macaw: 'Macaw',
  'mini-deathclaw': 'Mini Deathclaw',
  rollerbrain: 'Rollerbrain',
  drone: 'Alien Drone',
}
export const pieces = (species: PetSpecies) => pets[species].pieces as Piece[]
export const coats = Object.fromEntries(
  PET_SPECIES.map((species) => [species, pieces(species).map((piece) => piece.label)])
) as Record<PetSpecies, string[]>
export const petRegions = PET_SPECIES.flatMap((species) =>
  pieces(species).map((piece, index) => [
    `${species}-${index}`,
    { page: 'pets.webp', rect: piece.rect },
  ])
)

const idleOrder = [
  'Stand',
  'Stand_Sad',
  'Fight_Stand',
  ...Array.from({ length: 11 }, (_, index) => `Idle${String(index + 1).padStart(2, '0')}`),
]
const attackOrder = ['Fight_Attack', 'Fight_Attack_02', 'Fight_Attack_03']
const clipsFor = (species: PetSpecies) => pets[species].clips as unknown as Record<string, Motion>
export function petIdles(species: PetSpecies): string[] {
  const clips = clipsFor(species)
  return idleOrder.filter((key) => key in clips)
}
export function petAttacks(species: PetSpecies): string[] {
  const clips = clipsFor(species)
  return attackOrder.filter((key) => key in clips)
}

const locomotionFallbacks: Record<string, string[]> = {
  Run: ['Run_Fly', 'Walk_Fly', 'Walk', 'Stand'],
  Walk: ['Walk_Fly', 'Stand'],
  Stand: ['Stand_Sad', 'Walk'],
  Fight_Attack: ['Fight_Attack_02', 'Fight_Stand', 'Stand'],
}
export function petClipKey(species: PetSpecies, key: string): string {
  const clips = clipsFor(species)
  if (key in clips) return key
  for (const candidate of locomotionFallbacks[key] ?? []) {
    if (candidate in clips) return candidate
  }
  return 'Stand'
}
export function petMotion(look: PetLook, key: string): Motion {
  const clips = clipsFor(look.species)
  const base = petClipKey(look.species, key)
  const floppy = look.species === 'dog' && Boolean(pieces(look.species)[look.coat]?.floppy)
  return (floppy && clips[`${base}_floppy`]) || clips[base]
}

export function petClipSeconds(look: PetLook, key: string): number {
  return petMotion(look, key).frames / 30
}

export function petRig(look: PetLook) {
  const { species, coat } = look
  const { bones, mesh } = pets[species]
  const rest = petMotion(look, 'Stand').tracks
  const setup = bones.map((bone, index) => {
    const [x, y, angle] = rest[index]
    return { ...bone, x: x[0], y: y[0], rotation: angle[0] }
  })
  const animations = Object.fromEntries(
    Object.keys(clipsFor(species))
      .filter((key) => !key.endsWith('_floppy'))
      .map((key) => {
        const { tracks, frames } = petMotion(look, key)
        const times = Array.from({ length: frames + 1 }, (_, i) => i / 30)
        const joints = setup.map((bone, index) => {
          const [x, y, angle] = tracks[index]
          const positions = x.length === 1 && y.length === 1 ? [0] : times
          return [
            bone.name,
            {
              rotate: (angle.length === 1 ? [0] : times).map((time, i) => ({
                time,
                angle: angle[i] - bone.rotation,
              })),
              translate: positions.map((time, i) => ({
                time,
                x: x[i % x.length] - bone.x,
                y: y[i % y.length] - bone.y,
              })),
            },
          ]
        })
        return [key, { bones: Object.fromEntries(joints) }]
      })
  )
  const { skeleton, warnings } = readSkeletonJson({
    skeleton: { spine: '3.8', name: species },
    bones: [{ name: 'root' }, ...setup],
    slots: [{ name: 'body', bone: 'root', attachment: 'skin' }],
    skins: { default: { body: { skin: { ...mesh, path: `${species}-${coat}` } } } },
    animations,
  })
  if (warnings.length) throw new Error(warnings.join(', '))
  return skeleton
}
