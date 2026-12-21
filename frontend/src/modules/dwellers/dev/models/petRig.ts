import { readSkeletonJson } from '../../../../../vendor/rigby2d'
import pets from '../assets/pets/pets.json'

export type PetSpecies = keyof typeof pets
export type PetLook = { species: PetSpecies; coat: number }
// Each source page has eight cells. Cell six contains placeholder artwork.
export const coats = {
  cat: ['Chocolate', 'Fluffy ginger', 'Gray', 'Black and white', 'Tabby', 'Black', '', 'Ginger'],
  dog: [
    'Brown and white',
    'Blue and tan',
    'Brown',
    'Fawn',
    'Spotted',
    'Black',
    '',
    'Red and white',
  ],
}
export const petRegions = (['cat', 'dog'] as const).flatMap((species, row) =>
  coats[species].flatMap((name, i) =>
    name
      ? [
          [
            `${species}-${i}`,
            {
              page: 'pets.webp',
              rect: [(i % 2) * 512, row * 1024 + Math.floor(i / 2) * 256, 512, 256],
            },
          ],
        ]
      : []
  )
)
export const petIdles = [
  'Stand',
  'Stand_Sad',
  'Fight_Stand',
  ...Object.keys(pets.cat.clips).filter((name) => name.startsWith('Idle')),
]
export const petAttacks = ['Fight_Attack', 'Fight_Attack_02', 'Fight_Attack_03']
type Motion = { source: string; frames: number; tracks: number[][][] }
export function petMotion(look: PetLook, key: string): Motion {
  const clips: Record<string, Motion> = pets[look.species].clips
  const floppy = look.species === 'dog' && [0, 2, 3, 4, 5].includes(look.coat)
  return (floppy && clips[key + '_floppy']) || clips[key]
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
    Object.keys(pets.cat.clips).map((key) => {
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
