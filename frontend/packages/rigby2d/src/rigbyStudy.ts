import grayUrl from '../assets/rigby/gray.webp'
import redUrl from '../assets/rigby/red.webp'
import brunetteUrl from '../assets/rigby/brunette.webp'
import brownUrl from '../assets/rigby/brown.webp'
import blondeUrl from '../assets/rigby/blonde.webp'
import blackUrl from '../assets/rigby/black.webp'
import { hairChoices, hairDyes, type HairDye } from './hair'
import raiderHairUrl from '../assets/rigby/raider-hair.webp'
import hairStylesUrl from '../assets/rigby/hair-styles.webp'
import adornmentsUrl from '../assets/rigby/adornments.svg?url'
import petsUrl from '../assets/pets/pets.webp'
import { petRegions } from './petRig'
import { firearms, meleeFamilies } from './studyWeapons'
import dyes from '../assets/rigby/dyes.json'
import violetUrl from '../assets/rigby/violet.webp'
import auroraUrl from '../assets/rigby/aurora.webp'
import facesUrl from '../assets/rigby/faces.webp'
import faceDetailsUrl from '../assets/rigby/face-details.webp'
import femaleOutfitsUrl from '../assets/rigby/outfits-female.webp'
import outfitsUrl from '../assets/rigby/outfits.webp'
import outfitMasksUrl from '../assets/rigby/outfit-masks.webp'
import toolsUrl from '../assets/rigby/tools.webp'
import avatarMotion from '../assets/legendary/avatarMotion.json'
import { cast, castRegions, legendaryRig, type RobotTools } from './legendaryRig'
import castUrl from '../assets/legendary/cast.webp'
import { portraitRig, portraitRegions } from './portraitRig'
import { Pose, readSkeletonJson, type Skeleton } from '../runtime'
import {
  sourceClips,
  flavorClips,
  isMeleeAttack,
  isSpecialistClip,
  isSpecialistAttack,
  volleyFrames,
  type EquipmentClip,
  flattenAttackOverhead,
  sourceDuration,
  sourceRows,
  type SourceClip,
} from './sourceMotion'
import weaponsUrl from '../assets/rigby/weapons.png'
import charactersUrl from '../assets/rigby/characters.webp'
import charactersJson from '../assets/rigby/characters.json'
import {
  isRaceBody,
  layoutPage,
  RACE_DONORS,
  raceImages,
  raceRegions,
  RACES,
  type RaceBody,
} from './raceRig'
import {
  isWardrobeOutfit,
  mutantKit,
  skinPart,
  WARDROBE,
  wardrobeBindings,
  wardrobeRegions,
  wornPart,
} from './wardrobe'
import { setWorkTools, toolAttachment, toolSlotAttachments } from './toolMotion'

type AssembledCharacter = {
  name: string
  sex: 'male' | 'female'
  preset: string | null
  expression: string
  skin: number[]
  hairColor: number[]
  outfit: string
  hair: string | null
  body: string
  faceMask: string | null
  helmet: string | null
  helmetMask: string | null
  largeHeadgear?: string | null
  outfitMask: string | null
  outfitColors: number[][]
  skinParts: string[]
  extras: number
  headCanvas: [number, number]
  hasExtras: boolean
  bindings: Record<
    string,
    { bone: string; xy: number[]; uv: number[]; outline?: [number, number][] }
  >
  parts: Record<string, Rect>
}
// Lower-lip centers in the female and male expression sheets, in source pixels.
const lipCenters: Record<string, [number, number, number, number]> = {
  smile: [46, 110, 38, 93],
  normal: [45, 107, 37, 89],
  sad: [45, 106, 38, 88],
  angry: [45, 106, 35, 90],
  kiss: [44, 111, 35, 93],
  fear: [51, 112, 42, 95],
  laugh: [46, 110, 38, 93],
  smirk: [45, 106, 35, 90],
  skeptical: [45, 107, 37, 89],
  sick: [46, 108, 38, 92],
  dead: [41, 104, 36, 94],
}

export const adornments = [
  {
    key: 'earrings',
    label: 'Earrings',
    choices: { none: 'None', hoop: 'Brass hoop', stud: 'Steel stud', drop: 'Garnet drop' },
  },
  {
    key: 'septum',
    label: 'Septum',
    choices: { none: 'None', ring: 'Steel ring', horseshoe: 'Brass horseshoe' },
  },
  {
    key: 'lip',
    label: 'Lip piercing',
    choices: { none: 'None', labret: 'Labret stud', cuff: 'Silver cuff', bites: 'Twin studs' },
  },
  {
    key: 'tattoo',
    label: 'Body tattoos',
    choices: { none: 'None', atom: 'Split atom', rose: 'Wasteland rose', bolt: 'High voltage' },
  },
] as const

export type StudyLook = Partial<Record<(typeof adornments)[number]['key'], string>> & {
  hair?: string
  hairSource?: AssembledBody
  hairStyle?: string
  facialHair?: string | null
  expression: string
  headwear: string
  outfit: string
  build?: string | null
  faceDetails?: readonly string[]
  /** Skin layer under a wardrobe outfit; defaults to the body's own. */
  skin?: string
  tool?: string
  originalStride?: boolean
}
export type AssembledBody = keyof typeof charactersJson.characters
export const ASSEMBLED = charactersJson as unknown as {
  atlas: 'characters.webp'
  width: number
  height: number
  characters: Record<AssembledBody, AssembledCharacter>
  expressions: Record<string, string>
  headwear: Record<string, string>
  faceDetails: Record<string, string>
  hairStyles: Record<string, string>
  outfits: Record<string, string>
  tools: Record<string, { label: string; path: string; rect: Rect }>
  outfitMasks: Record<string, { mask: string; rect: Rect }>
  wardrobe: Record<string, number>
  bindings: AssembledCharacter['bindings'][]
  options: Record<string, Record<string, Record<string, Rect>>>
}
export const ASSEMBLED_IDS = Object.keys(charactersJson.characters) as AssembledBody[]
export function isAssembledBody(body: string): body is AssembledBody {
  return Object.hasOwn(ASSEMBLED.characters, body)
}
export function bodySex(body: StudyBody): 'm' | 'w' {
  if (isRaceBody(body)) return RACES[body].sex === 'female' ? 'w' : 'm'
  if (isAssembledBody(body)) return ASSEMBLED.characters[body].sex === 'female' ? 'w' : 'm'
  return body === 'female' || body === 'lucy' ? 'w' : 'm'
}

export type ModularBody = AssembledBody | RaceBody | 'snip-snip'
export type StudyBody = ModularBody | 'lucy' | 'butch' | 'male' | 'female'
export type StudyClip = EquipmentClip
export type { StudyWeapon } from './studyWeapons'
export type StudyHat = 'none' | 'fedora' | 'cowboy'
type Rect = readonly [number, number, number, number]
type Region = {
  page: string
  rect: Rect
}

export const CLIP_SECONDS: Record<'idle' | 'walk' | 'attack', number> = {
  idle: 3,
  walk: 1.2,
  attack: sourceDuration('w', 'attack'),
}
export const ATLAS_IMAGES = {
  ...raceImages,
  'adornments.svg': adornmentsUrl,
  'raider-hair.webp': raiderHairUrl,
  'pets.webp': petsUrl,
  'cast.webp': castUrl,
  'weapons.png': weaponsUrl,
  'characters.webp': charactersUrl,
  'faces.webp': facesUrl,
  'face-details.webp': faceDetailsUrl,
  'hair-styles.webp': hairStylesUrl,
  'black.webp': blackUrl,
  'blonde.webp': blondeUrl,
  'brown.webp': brownUrl,
  'brunette.webp': brunetteUrl,
  'red.webp': redUrl,
  'gray.webp': grayUrl,
  'violet.webp': violetUrl,
  'aurora.webp': auroraUrl,
  'outfits.webp': outfitsUrl,
  'outfits-female.webp': femaleOutfitsUrl,
  'tools.webp': toolsUrl,
  'outfit-masks.webp': outfitMasksUrl,
}

// Original atlas coordinates. No repacking, repainting, or destructive source edits.
const outfitRects: Record<string, Record<string, Rect>> = {
  vault: {
    torso: [717, 18, 86, 104],
    pelvis: [955, 106, 88, 86],
    upperArm: [840, 29, 37, 73],
    forearm: [835, 111, 39, 69],
    thigh: [578, 18, 53, 101],
    shin: [580, 131, 44, 80],
    foot: [937, 212, 55, 35],
  },
  leather: {
    torso: [709, 3995, 99, 118],
    pelvis: [959, 4100, 80, 80],
    upperArm: [891, 4003, 38, 87],
    forearm: [892, 4097, 38, 77],
    thigh: [578, 4004, 53, 101],
    shin: [580, 4114, 43, 82],
    foot: [937, 4193, 53, 41],
  },
  wasteland: {
    torso: [1276, 13, 87, 110],
    pelvis: [1519, 112, 80, 81],
    upperArm: [1401, 28, 38, 75],
    forearm: [1394, 112, 41, 72],
    thigh: [1138, 18, 53, 101],
    shin: [1140, 131, 44, 81],
    foot: [1496, 208, 56, 40],
  },
}
const femaleRects: Record<string, Record<string, Rect>> = {
  vault: {
    torso: [575, 37, 83, 104],
    upperArm: [726, 12, 29, 66],
    forearm: [731, 95, 29, 59],
    thigh: [448, 24, 45, 87],
    shin: [453, 121, 33, 77],
    foot: [435, 209, 37, 29],
  },
}
function regionsFor(prefix: string, parts: Record<string, Rect>, page: Region['page']) {
  return Object.entries(parts).map(([part, rect]) => [`${prefix}-${part}`, { page, rect }] as const)
}
export function outfitMaskRegion(mask: string) {
  return `outfit-mask-${mask
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')}`
}
export const REGIONS: Record<string, Region> = Object.fromEntries([
  ...Object.values(dyes).flatMap((entry) =>
    hairDyes.flatMap((dye) => {
      const key = `${entry.key}-dye-${dye}`
      const page = dye + '.webp'
      const regions = [[key, { page, rect: entry.rect }]]
      if ('bare' in entry) regions.push([key + '-none', { page, rect: entry.bare }])
      return regions
    })
  ),
  ...['hoop', 'stud', 'drop', 'ring', 'horseshoe', 'labret', 'cuff', 'bites'].map((id, i) => [
    id,
    { page: 'adornments.svg', rect: [128 * i, 0, 128, 128] },
  ]),
  ...['atom', 'rose', 'bolt'].flatMap((id, row) =>
    ['upperArm', 'forearm', 'chest', 'midriff'].map((part, col) => [
      id + '-' + part,
      { page: 'adornments.svg', rect: [col * 264, 144 + 320 * row, 264, col < 2 ? 128 : 320] },
    ])
  ),
  ...petRegions,
  ...raceRegions,
  ...wardrobeRegions,
  ...castRegions,
  ...portraitRegions('amata'),
  ...portraitRegions('lucy'),
  ...Object.entries(outfitRects).flatMap(([outfit, parts]) =>
    regionsFor(outfit, parts, 'outfits.png')
  ),
  ...Object.entries(femaleRects).flatMap(([outfit, parts]) =>
    regionsFor(`female-${outfit}`, parts, 'outfits-female.png')
  ),
  ...Object.entries(firearms).map(([name, { rect }]) => [name, { page: 'weapons.png', rect }]),
  ...Object.entries(ASSEMBLED.options).flatMap(([page, groups]) =>
    Object.entries(groups).flatMap(([key, parts]) => regionsFor(key, parts, page))
  ),
  ...Object.entries(ASSEMBLED.tools).map(
    ([key, tool]) => [`tool-${key}`, { page: 'tools.webp', rect: tool.rect }] as const
  ),
  ...(() => {
    const masks = new Map<string, Rect>()
    for (const entry of Object.values(ASSEMBLED.outfitMasks)) masks.set(entry.mask, entry.rect)
    return [...masks.entries()].map(
      ([mask, rect]) => [outfitMaskRegion(mask), { page: 'outfit-masks.webp', rect }] as const
    )
  })(),
  ...Object.entries(ASSEMBLED.characters).flatMap(([character, data]) =>
    Object.entries(data.parts).map(
      ([part, rect]) => [`${character}-${part}`, { page: 'characters.webp', rect }] as const
    )
  ),
])
Object.assign(REGIONS, {
  // The female Vault 101 sheet has a single torso+waist piece. Reuse the male
  // Vault pelvis art (same blue palette) as a pelvis-bound hip underlay so the
  // waistband and thighs stay connected when the torso leans in attacks.
  'female-vault-pelvis': { page: 'outfits.png', rect: [955, 106, 88, 86] },
  'head-butch': { page: 'FOS_Dw_Butch.png', rect: [26, 6, 81, 88] },
  'neck-male': { page: 'necks.png', rect: [0, 0, 64, 80] },
  'neck-female': { page: 'necks.png', rect: [64, 0, 64, 80] },
  'neck-butch': { page: 'necks.png', rect: [128, 0, 64, 80] },
  hand: { page: 'accessories.png', rect: [17, 1640, 61, 47] },
  fist: { page: 'accessories.png', rect: [96, 1581, 51, 44] },
  fedora: { page: 'accessories.png', rect: [484, 578, 108, 53] },
  cowboy: { page: 'accessories.png', rect: [718, 578, 116, 65] },
})

// Index the final region names once. Tinted pages share the base layout.
const namesByLayout: Record<string, string[]> = Object.create(null)
for (const name of Object.keys(REGIONS)) {
  const page = REGIONS[name].page
  const names = (namesByLayout[page] ??= [])
  names.push(name)
}

export function atlasRegionNames(page: string): readonly string[] {
  return namesByLayout[layoutPage(page)] ?? []
}

export function atlasPage(page: string) {
  return [
    page,
    'filter: Linear,Linear',
    ...atlasRegionNames(page).flatMap((name) => [name, `bounds: ${REGIONS[name].rect.join(',')}`]),
  ].join('\n')
}

// Only the study preview uses the complete atlases. Keep them out of the game bundle.
export const PET_ATLAS = /* @__PURE__ */ atlasPage('pets.webp')
export const ATLAS_TEXT = /* @__PURE__ */ (() =>
  Object.keys(ATLAS_IMAGES)
    .filter((page) => page !== 'pets.webp' && page === layoutPage(page))
    .map(atlasPage)
    .join('\n\n'))()

type BoneJson = {
  name: string
  parent?: string
  x?: number
  y?: number
  rotation?: number
  scaleX?: number
  scaleY?: number
}
type AttachmentJson = {
  path: string
  x?: number
  y?: number
  width: number
  height: number
  rotation?: number
  scaleX?: number
  scaleY?: number
}

export const stride = 160
const pelvisHeightAtRest = 160
const hipDrop = 13
const thighLength = 70
const shinLength = 60
const upperArmLength = 50
const forearmLength = 45
type TrackKey = { time: number; angle?: number; x?: number; y?: number }
type AnimationJson = {
  slots?: Record<string, { attachment: { time: number; name: string }[] }>
  bones: Record<string, { rotate?: TrackKey[]; translate?: TrackKey[] }>
}
// Melee sprites point up from the grip. Follow the authored wrist instead
// of counter-rotating the forearm as we do for horizontal gun sprites.
const families = Object.values(meleeFamilies)
const meleeGrip = (clip: SourceClip) =>
  isMeleeAttack(clip) || families.some((family) => clip.endsWith(family))

// Raised grips otherwise swing long props back across the face. Point the tip
// forward during travel and leave room for both ends of the pickaxe.
const meleeGripAngle = (clip: SourceClip) =>
  /^(idle|attack)Pickaxe/.test(clip)
    ? -113
    : clip === 'runSword' || /^(walk|run)(Bat|Pipe|Pickaxe|Hydrant)$/.test(clip)
      ? 140
      : -90

// The lab exports every variant. Live actors keep their source motion bank,
// weapon-aware locomotion, combo swings and the reaction clips they select.
const flavor = new Set<string>(flavorClips)
const baseClips = sourceClips.filter((clip) => !flavor.has(clip))
const liveClips = baseClips.filter((clip) => {
  if (clip.startsWith('hit') || clip.startsWith('kick')) return true
  if (/^(walk|run)/.test(clip)) return !clip.endsWith('BigGun') && !clip.endsWith('PlasmaThrower')
  if (isSpecialistClip(clip))
    return isSpecialistAttack(clip) && !['attackBigGun', 'attackPlasmaThrower'].includes(clip)
  if (!meleeGrip(clip)) return !clip.startsWith('dead')
  return clip.startsWith('idle') || isMeleeAttack(clip)
})

/**
 * Convert the Unity legacy clips extracted from the 2.8.0 bundle into Rigby2D bone tracks.
 * Source rows hold screen lean angles (degrees from vertical) for the near/far limbs and the
 * root/head points. The equipment rig uses the same unrotated down-pointing limb bind directions,
 * so local turns are the differences between adjacent segment angles.
 */
const turn = (from: number, to: number) => ((((from - to) % 360) + 540) % 360) - 180
const unwrap = (values: number[]) => {
  let previous: number | undefined
  return values.map((value) => {
    const next = previous === undefined ? value : previous + turn(value, previous)
    previous = next
    return next
  })
}

function buildEquipmentAnimation(rows: number[][]): AnimationJson {
  const frames = rows.length
  const tracks: AnimationJson['bones'] = {}
  const rotate = (bone: string, angle: (row: number[]) => number) => {
    const values = Array.from({ length: frames + 1 }, (_, i) => angle(rows[i % frames]))
    tracks[bone] = {
      ...tracks[bone],
      rotate: unwrap(values).map((value, i) => ({ time: i / 30, angle: value })),
    }
  }
  const first = rows[0]
  const translate = (bone: string, point: (row: number[]) => { x: number; y: number }) => {
    const keys: TrackKey[] = []
    for (let i = 0; i <= frames; i++) {
      const row = rows[i % frames]
      keys.push({ time: i / 30, ...point(row) })
    }
    tracks[bone] = { ...tracks[bone], translate: keys }
  }
  rotate('torso', (row) => row[2])
  rotate('head', (row) => row[3] - row[2])
  // Match screen sides: the source near side (R_Arm/R_Leg) sits on the study
  // rig's right shoulder/hip, which are the back bones. Its far side (L_*)
  // drives the left (front) bones. The weapon stays on the right (back) hand.
  rotate('frontThigh', (row) => row[9])
  rotate('frontShin', (row) => row[10] - row[9])
  rotate('frontFoot', (row) => -row[11] - row[10])
  rotate('frontArm', (row) => row[12] - row[2] + 6)
  rotate('frontForearm', (row) => row[13] - row[12])
  rotate('backThigh', (row) => row[4])
  rotate('backShin', (row) => row[5] - row[4])
  rotate('backFoot', (row) => -row[6] - row[5])
  rotate('backArm', (row) => row[7] - row[2] - 6)
  rotate('backForearm', (row) => row[8] - row[7])
  translate('pelvis', (row) => ({ x: row[0] - first[0], y: 0 }))
  return { bones: tracks }
}

const clamp01 = (value: number) => Math.max(0, Math.min(1, value))
const smoothstep = (t: number) => {
  const x = clamp01(t)
  return x * x * (3 - 2 * x)
}

function sampleKeys(phase: number, keys: ReadonlyArray<readonly [number, number]>) {
  if (phase <= keys[0][0]) return keys[0][1]
  for (let i = 1; i < keys.length; i++) {
    const [to, toValue] = keys[i]
    const [from, fromValue] = keys[i - 1]
    if (phase <= to)
      return fromValue + (toValue - fromValue) * smoothstep((phase - from) / (to - from))
  }
  return keys[keys.length - 1][1]
}

/**
 * The Woman source clips mostly mirror the Man clips. Soften the stride,
 * stance and arm swing, loosen the arms, and add a light torso sway so the
 * female rig reads as its own character rather than a scaled copy of the
 * male motion. Her unarmed attack becomes a single quick jab instead of the
 * three-hit boxing combo.
 */
function softenFemaleRows(rows: number[][], clip: SourceClip): number[][] {
  const walk = clip.startsWith('walk')
  const run = clip.startsWith('run')
  const attack = clip === 'attack'
  const idle = clip.startsWith('idle')
  if (!walk && !run && !attack && !idle) return rows
  const out = rows.map((row) => row.slice())
  const first = rows[0]
  const idleBase = sourceRows('w', 'idle')[0]
  const count = out.length
  const legScale = walk ? 0.68 : run ? 0.74 : attack ? 0.72 : 0.94
  const armScale = walk ? 0.62 : run ? 0.7 : idle ? 0.72 : 1
  const torsoScale = walk ? 0.85 : run ? 0.68 : attack ? 0.88 : 0.9
  for (let i = 0; i < count; i++) {
    const row = out[i]
    const phase = i / count
    for (const col of [4, 5, 6, 9, 10, 11]) row[col] = row[col] * legScale
    row[2] = row[2] * torsoScale
    if (walk || run || idle) {
      for (const col of [7, 8, 12, 13]) row[col] = row[col] * armScale
      const sway = (walk ? 2.6 : run ? 1.6 : 1.1) * Math.sin(2 * Math.PI * phase)
      row[2] = row[2] + sway
      row[3] = row[3] + sway * 0.45
    }
    if (attack) {
      row[0] = first[0] + (row[0] - first[0]) * 0.6
      row[12] = sampleKeys(phase, [
        [0, idleBase[12]],
        [0.05, idleBase[12]],
        [0.16, -28],
        [0.25, 82],
        [0.33, 78],
        [0.52, idleBase[12]],
        [1, idleBase[12]],
      ])
      row[13] = sampleKeys(phase, [
        [0, idleBase[13]],
        [0.05, idleBase[13]],
        [0.16, 55],
        [0.25, 86],
        [0.33, 82],
        [0.52, idleBase[13]],
        [1, idleBase[13]],
      ])
      row[7] = sampleKeys(phase, [
        [0, idleBase[7]],
        [0.05, idleBase[7]],
        [0.16, 14],
        [0.25, 2],
        [0.33, 4],
        [0.52, idleBase[7]],
        [1, idleBase[7]],
      ])
      row[8] = sampleKeys(phase, [
        [0, idleBase[8]],
        [0.05, idleBase[8]],
        [0.16, 30],
        [0.25, 22],
        [0.33, 24],
        [0.52, idleBase[8]],
        [1, idleBase[8]],
      ])
    }
  }
  return out
}

function setHandPose(clip: SourceClip, animation: AnimationJson) {
  // Stow gear on the pose only. The next movement or combat clip restores the equipped slot.
  if (
    /^(work|nukaRush|incidentExtinguish|incidentRun|incidentPregnantRun|challengeBarrels02|challengePickAxe|walkEvict|runEvict)/.test(
      clip
    )
  ) {
    animation.slots = { weapon: { attachment: [{ time: 0, name: 'none' }] } }
    return
  }
  if (
    ['idle', 'walk', 'run', 'dance', 'sit', 'work', 'talk', 'kiss', 'hang'].includes(clip) ||
    /^(work|challenge|levelUp|nuka|incident|deathWasteland|walkHappy|walkUnhappy|walkCrippled|walkConcussed|walkPoisoned|walkEvict|runEvict|idleEvict|hang)/.test(
      clip
    )
  )
    return
  const fist = { attachment: [{ time: 0, name: 'fist' }] }
  animation.slots = { frontHand: fist, backHand: fist }
}

// Each bone carries local X, Y and rotation. Constant channels contain a single key.
type AvatarTracks = Record<string, number[][]>
// Lower the apex without shortening the stride. At contact, solve the knee
// so the lowest painted boot pixel meets the floor. Preserve the foot angle.
function softenStride(
  source: AvatarTracks,
  clothing: AssembledCharacter['bindings'],
  running: boolean
): AvatarTracks {
  const tracks = { ...source }
  const [x, height, rotation] = source.pelvis
  // Walk settles toward the low pose. Center the run so both feet can still lift.
  const base = running ? (Math.min(...height) + Math.max(...height)) / 2 : Math.min(...height)
  const drop = height.map((y) => (y - base) * 0.5)
  tracks.pelvis = [x, height.map((y, i) => y - drop[i]), rotation]
  const rad = Math.PI / 180
  for (const side of ['front', 'back']) {
    const outline = clothing[side === 'front' ? 'foot' : 'backFoot'].outline!
    const [hipX, hipY, thigh] = source[side + 'Thigh']
    const [kneeX, kneeY, shin] = source[side + 'Shin']
    const [ankleX, ankleY, foot] = source[side + 'Foot']
    const upper: number[] = [],
      lower: number[] = [],
      sole: number[] = []
    for (const [i, dy] of drop.entries()) {
      const at = (values: number[]) => values[i % values.length]
      const pelvis = at(rotation) * rad
      const a = pelvis + at(thigh) * rad
      const b = a + at(shin) * rad
      const u = -at(kneeY),
        v = -at(ankleY)
      const dx = u * Math.sin(a) + v * Math.sin(b)
      const down = u * Math.cos(a) + v * Math.cos(b)
      const ankle = height[i] + at(hipX) * Math.sin(pelvis) + at(hipY) * Math.cos(pelvis) - down
      const tilt = b + at(foot) * rad
      const sin = Math.sin(tilt),
        cos = Math.cos(tilt)
      const bottom = ankle - dy + Math.min(...outline.map(([px, py]) => px * sin + py * cos))
      const reach = down + Math.min(0, bottom)
      const cosine = (dx * dx + reach * reach - u * u - v * v) / (2 * u * v)
      const bend = -Math.acos(Math.max(-1, Math.min(1, cosine)))
      const angle = Math.atan2(dx, reach) - Math.atan2(v * Math.sin(bend), u + v * Math.cos(bend))
      upper.push((angle - pelvis) / rad)
      lower.push(bend / rad)
      sole.push(at(foot) + (b - angle - bend) / rad)
    }
    tracks[side + 'Thigh'] = [hipX, hipY, upper]
    tracks[side + 'Shin'] = [kneeX, kneeY, lower]
    tracks[side + 'Foot'] = [ankleX, ankleY, sole]
  }
  return tracks
}

// Decoded timelines index bones and hand slots. Live bodies share the same
// bind pose per sex, but clothing changes foot contact and slot ordering.
const sharedMotion = new Map<string, Skeleton['animations']>()
const strideMotion = new Map<string, Skeleton['animations']>()
const isStride = (name: string) => name.startsWith('walk') || name.startsWith('run')

// Pumps end below the ankle joint, so a thicker leg would lift off them.
const ankleCover = 0.05
/** Boots sized for a thicker leg, grown up from the sole so they stay on the floor. */
function fitBoots(clothing: AssembledCharacter['bindings'], bulk: Record<string, number>) {
  const fitted = { ...clothing }
  for (const piece of ['foot', 'backFoot']) {
    const { xy, outline, ...rest } = clothing[piece]
    const heights = outline!.map(([, y]) => y)
    const sole = Math.min(...heights)
    const wide = bulk[piece]
    const tall = Math.max(wide, (ankleCover - sole) / (Math.max(...heights) - sole))
    const grow = (y: number) => sole + (y - sole) * tall
    fitted[piece] = {
      ...rest,
      xy: xy.map((v, i) => (i % 2 ? grow(v) : v * wide)),
      outline: outline!.map(([x, y]) => [x * wide, grow(y)]),
    }
  }
  return fitted
}

/** The part of a quad above a line across its picture. */
function cutAt({ xy, uv }: { xy: number[]; uv: number[] }, line: number) {
  const cut = { xy: [...xy], uv: [...uv] }
  for (let i = 0; i < 8; i += 2) {
    if (uv[i + 1] <= line) continue
    const above = [(i + 2) % 8, (i + 6) % 8].find((j) => uv[j + 1] < line)!
    const share = (line - uv[above + 1]) / (uv[i + 1] - uv[above + 1])
    for (const [to, from] of [
      [cut.xy, xy],
      [cut.uv, uv],
    ])
      for (const k of [0, 1]) to[i + k] = from[above + k] + share * (from[i + k] - from[above + k])
  }
  return cut
}

function buildAvatarAnimations(
  sex: 'm' | 'w',
  setup: BoneJson[],
  clothing: AssembledCharacter['bindings'],
  originalStride = false,
  selected: SourceClip[],
  live: boolean
) {
  const clips: Record<SourceClip, AvatarTracks> = avatarMotion[sex].clips
  const raw: Record<string, AnimationJson> = {}
  for (const clip of selected) {
    const tracks =
      !originalStride && (clip.startsWith('walk') || clip.startsWith('run'))
        ? softenStride(clips[clip], clothing, clip.startsWith('run'))
        : clips[clip]
    const frames = live && isSpecialistAttack(clip) ? volleyFrames : sourceRows(sex, clip).length
    const bones: AnimationJson['bones'] = {}
    const keys = (channel: number[]) =>
      Array.from({ length: frames + 1 }, (_, i) => channel[i % channel.length])
    for (const bone of setup) {
      const name = bone.name
      if (name === 'root' || name === 'weapon') continue
      const [x, y, angle] = tracks[name]
      const turns = unwrap(angle.length === 1 ? angle : keys(angle))
      const positions = x.length === 1 && y.length === 1 ? x : keys(x)
      bones[name] = {
        rotate: turns.map((value, i) => ({ time: i / 30, angle: value - (bone.rotation ?? 0) })),
        translate: positions.map((value, i) => ({
          time: i / 30,
          x: value * pelvisHeightAtRest - (bone.x ?? 0),
          y: y[i % y.length] * pelvisHeightAtRest - (bone.y ?? 0),
        })),
      }
    }
    // Lower the support wrist from the raised carry pose onto the launcher rail.
    if (clip === 'walkFatMan' || clip === 'runFatMan' || clip === 'attackFatMan') {
      for (const key of bones.frontForearm.rotate!)
        key.angle = (key.angle ?? 0) - (sex === 'w' ? 22 : 40)
    }
    const chain = ['pelvis', 'torso', 'backArm', 'backForearm', 'backHand']
    const raisedHydrant = /^(idle|attack)Hydrant/.test(clip)
    const weapon =
      !raisedHydrant && (meleeGrip(clip) || clip === 'hitMelee')
        ? [meleeGripAngle(clip)]
        : keys(tracks.pelvis[2]).map((_, i) => {
            const wrist = chain.reduce((sum, name) => {
              const turns = tracks[name][2]
              return sum + turns[i % turns.length]
            }, 0)
            // The hydrant rests above the shoulder. Limit the backswing in world
            // space so the shaft stays in front of the face through the windup.
            if (raisedHydrant) return -90 - Math.max(0, turn(wrist, 65))
            return -wrist
          })
    bones.weapon = { rotate: unwrap(weapon).map((angle, i) => ({ time: i / 30, angle })) }
    const animation: AnimationJson = { bones }
    setHandPose(clip, animation)
    setWorkTools(sex, clip, animation)
    raw[clip] = animation
  }
  return raw
}

function buildEquipmentAnimations(
  sex: 'm' | 'w',
  baseJson: Record<string, unknown>,
  selected: SourceClip[]
) {
  const raw: Record<string, AnimationJson> = {}
  for (const clip of selected) {
    const source = sourceRows(sex, clip)
    // The legacy two-hand solver keeps the rifle level and cannot follow
    // the roll. Use the opening volley on this rig.
    const remapped =
      clip === 'attackInstituteRifle'
        ? source.slice(0, volleyFrames)
        : clip === 'attack'
          ? flattenAttackOverhead(source)
          : source
    const rows = sex === 'w' ? softenFemaleRows(remapped, clip) : remapped
    const animation = buildEquipmentAnimation(rows)
    raw[clip] = animation
    if (clip !== 'idle' && clip !== 'walk') setHandPose(clip, animation)
    setWorkTools(sex, clip, animation)
    if (meleeGrip(clip)) {
      animation.bones.weapon = { rotate: [{ time: 0, angle: meleeGripAngle(clip) }] }
    } else if (clip !== 'attack') {
      // Cancel the weapon forearm's world angle, including its setup rotation.
      const weapon = animation.bones.backForearm.rotate!.map(({ time }, i) => ({
        time,
        angle: -rows[i % rows.length][8] - 5,
      }))
      const angles = unwrap(weapon.map(({ angle }) => angle))
      animation.bones.weapon = {
        rotate: weapon.map(({ time }, i) => ({ time, angle: angles[i] })),
      }
    }
  }
  const { skeleton } = readSkeletonJson({ ...baseJson, animations: raw })
  const pose = new Pose(skeleton)
  const frontFoot = skeleton.bones.findIndex((bone) => bone.name === 'frontFoot')
  const backFoot = skeleton.bones.findIndex((bone) => bone.name === 'backFoot')
  const shoulder = skeleton.bones.findIndex((bone) => bone.name === 'frontArm')
  const weapon = skeleton.bones.findIndex((bone) => bone.name === 'weapon')
  pose.reset(skeleton)
  pose.updateWorld(skeleton)
  const floor = Math.min(pose.world[frontFoot].ty, pose.world[backFoot].ty)
  for (const clip of selected) {
    const animation = skeleton.animations.find((entry) => entry.name === clip)!
    const pelvis = raw[clip].bones.pelvis
    const keys = pelvis.translate!
    const frames = keys.length - 1
    for (let i = 0; i < frames; i++) {
      pose.reset(skeleton)
      pose.apply(skeleton, animation, i / 30, 1)
      pose.updateWorld(skeleton)
      const lowest = Math.min(pose.world[frontFoot].ty, pose.world[backFoot].ty)
      keys[i].y = floor - lowest
      if (clip.endsWith('Rifle')) {
        // The far shoulder reaches the trigger while the other fist supports the barrel.
        // Solve to the fist centre (45 forearm + 10 hand) in unscaled rig space.
        const dx = pose.world[weapon].tx - 54 - pose.world[shoulder].tx
        const dy = pose.world[weapon].ty - pose.world[shoulder].ty
        const reach = forearmLength + 10
        const cosine =
          (dx * dx + dy * dy - upperArmLength ** 2 - reach ** 2) / (2 * upperArmLength * reach)
        const elbow = Math.acos(Math.max(-1, Math.min(1, cosine)))
        const upper =
          Math.atan2(dx, -dy) -
          Math.atan2(reach * Math.sin(elbow), upperArmLength + reach * Math.cos(elbow))
        const bones = raw[clip].bones
        bones.frontArm.rotate![i].angle =
          (upper * 180) / Math.PI - bones.torso.rotate![i].angle! + 6
        bones.frontForearm.rotate![i].angle = (elbow * 180) / Math.PI - 1
      }
    }
    if (clip.endsWith('Rifle')) {
      for (const name of ['frontArm', 'frontForearm']) {
        const turns = raw[clip].bones[name].rotate!
        turns[frames].angle = turns[0].angle
      }
    }
    keys[frames] = { ...keys[0], time: frames / 30 }
  }
  return raw
}

/** Map the free-form build trait onto a bounded body-width adjustment (1 = average). */
export function buildScale(build?: string | null): number {
  const key = build?.trim().toLowerCase()
  if (!key) return 1
  if (/(slim|lean|wiry|slender|slight)/.test(key)) return 0.92
  if (/athletic/.test(key)) return 0.98
  if (/(muscular|broad|sturdy|brutish|buff)/.test(key)) return 1.08
  if (/stocky/.test(key)) return 1.12
  if (/(overweight|round|heavy|plump|fat)/.test(key)) return 1.16
  return 1
}

const BODY_VOLUME = new Set([
  'torso',
  'pelvis',
  'backUpperArm',
  'upperArm',
  'backForearm',
  'forearm',
  'backThigh',
  'thigh',
  'backShin',
  'shin',
  'backExtras',
  'extras',
])

/** Copy the active skin's attachments into the default slots so an exported rig stands alone. */
export function bakeActiveSkinAttachments(skeleton: Skeleton) {
  const skin = skeleton.skin ? skeleton.findSkin(skeleton.skin) : null
  for (const entry of skin?.slots ?? []) {
    const slot = skeleton.slots[entry.slot]
    if (!slot) continue
    for (const attachment of entry.attachments) {
      if (!slot.attachments.some((existing) => existing.name === attachment.name)) {
        slot.attachments.push(attachment)
      }
    }
  }
}

// Only expose ink where the clothing sheet leaves bare skin.
export function tattooAreas(body: string, outfit: string) {
  const original = outfit === 'original'
  const sleeveless =
    outfit === 'combat_armor' ||
    (outfit === 'gambler' && (isAssembledBody(body) || isRaceBody(body)) && bodySex(body) === 'w')
  return {
    upperArm:
      sleeveless ||
      outfit === 'raider' ||
      (original &&
        ['bittercup', 'conrad-kellogg', 'dr.-henry', 'maximus', 'moldaver', 'three-dog'].includes(
          body
        )),
    forearm: sleeveless || (original && ['dr.-henry', 'maximus'].includes(body)),
    torso: outfit === 'raider',
  }
}

function headRegion(body: StudyBody, name: string) {
  const own = `${body}-faces-${name}`
  return isRaceBody(body) && !REGIONS[own] ? `${RACES[body].hats}-faces-${name}` : own
}

export function headwearChoices(body: ModularBody) {
  return Object.fromEntries(
    Object.entries(ASSEMBLED.headwear).filter(([name]) => REGIONS[headRegion(body, name)])
  )
}

export function hairStyleChoices(body: ModularBody) {
  if (!isAssembledBody(body)) return {}
  const sex = ASSEMBLED.characters[body].sex
  return Object.fromEntries(
    Object.entries(ASSEMBLED.hairStyles).filter(([name]) => REGIONS[`hair-style-${sex}-${name}`])
  )
}

/** A single three-quarter setup shared by every clip. */
export function createStudySkeleton(
  body: StudyBody,
  portrait = false,
  look?: StudyLook,
  tools?: RobotTools,
  mode: 'lab' | 'live' | 'setup' = 'lab',
  dye?: HairDye,
  extras = false
): Skeleton {
  if (body === 'snip-snip')
    return legendaryRig(
      cast.findIndex((member) => member.profile === 'r'),
      tools
    )
  if (portrait || body === 'lucy')
    return portraitRig(body === 'lucy' ? 'lucy' : 'amata', CLIP_SECONDS.walk, CLIP_SECONDS.idle)
  const race = isRaceBody(body) ? RACES[body] : undefined
  const assembled = isAssembledBody(body) ? ASSEMBLED.characters[body] : race
  const outfit = look && look.outfit !== 'original' ? `-${look.outfit}` : ''
  const donor = race && outfit ? RACE_DONORS[race.sex] : body
  const dressed = assembled && isWardrobeOutfit(look?.outfit) ? look.outfit : undefined
  const kit = mutantKit(body, dressed)
  const { foot, backFoot } = kit ? wardrobeBindings(kit, assembled!.sex) : {}
  const worn = dressed
    ? { ...wardrobeBindings(dressed, assembled!.sex), ...(kit ? { foot, backFoot } : {}) }
    : (ASSEMBLED.bindings[ASSEMBLED.wardrobe[donor + outfit]] ?? assembled?.bindings)
  const skinGroup = look?.skin ?? race?.skin ?? `human-${assembled?.sex}`
  // Race skins are painted in their tone; humans share one skin and tint it.
  const skinTint =
    assembled && 'skin' in assembled && Array.isArray(assembled.skin)
      ? assembled.skin
          .map((v) =>
            Math.round(Math.min(v, 1) * 255)
              .toString(16)
              .padStart(2, '0')
          )
          .join('')
      : undefined
  const clothing = race?.bulk.foot ? fitBoots(worn, race.bulk) : worn
  const face = look || race ? `${body}-faces-${look?.expression ?? 'normal'}` : ''
  // Races paint only what shows their skin, and share hats and the other clothes.
  const wornRegion = (piece: string) => {
    if (kit && /foot/i.test(piece)) return wornPart(kit, piece)
    if (dressed)
      return WARDROBE[dressed].parts[piece]
        ? wornPart(dressed, piece)
        : skinPart(skinGroup, piece, dressed)
    const own = race && outfit ? `${race.skin}${outfit}-${piece}` : ''
    return REGIONS[own] ? own : `${donor}${outfit}-${piece}`
  }
  const butch = body === 'butch'
  const female = assembled ? assembled.sex === 'female' : body === 'female'
  const volumeWidth = race ? 1 : buildScale(look?.build)
  const bodyWidth = 0.86
  const shoulder = 38 * bodyWidth * (female ? 0.84 : 1)
  const hip = (butch ? 14 : 19) * bodyWidth * (female ? 1.22 : 1)
  const thighWidth = female ? 35 : 39
  const thighHeight = female ? 80 : butch ? 94 : 85
  const shinWidth = female ? 28 : 34
  const shinHeight = female ? 74 : butch ? 81 : 72
  const footWidth = female ? 30 : 45
  const footHeight = female ? 24 : 26
  const pelvisWidth = female ? 74 : 90 * bodyWidth
  const pelvisHeight = female ? 57 : 65
  const upperArmWidth = female ? 24 : 32
  const upperArmHeight = female ? 60 : butch ? 74 : 67
  const forearmWidth = female ? 19 : 27
  const forearmHeight = female ? 45 : butch ? 61 : 54
  const torsoWidth = female ? 76 : 98 * bodyWidth
  const bones: BoneJson[] = [
    { name: 'root' },
    { name: 'pelvis', parent: 'root', y: pelvisHeightAtRest },
    { name: 'torso', parent: 'pelvis' },
    { name: 'head', parent: 'torso', y: 97 },
  ]
  for (const [side, sign] of [
    ['back', 1],
    ['front', -1],
  ] as const) {
    bones.push(
      { name: `${side}Thigh`, parent: 'pelvis', x: sign * hip, y: -hipDrop },
      { name: `${side}Shin`, parent: `${side}Thigh`, y: -thighLength },
      { name: `${side}Foot`, parent: `${side}Shin`, y: -shinLength },
      {
        name: `${side}Arm`,
        parent: 'torso',
        x: sign * shoulder,
        y: 82,
        rotation: sign * 6,
      },
      {
        name: `${side}Forearm`,
        parent: `${side}Arm`,
        y: -upperArmLength,
        rotation: side === 'front' ? 1 : 5,
      },
      { name: `${side}Hand`, parent: `${side}Forearm`, y: -forearmLength }
    )
  }
  const sex = female ? 'w' : 'm'
  const profile = avatarMotion[sex]
  if (assembled) {
    for (const side of ['front', 'back']) bones.push({ name: side + 'Skirt', parent: 'pelvis' })
    const idle: AvatarTracks = profile.clips.idle
    for (const bone of bones.slice(1)) {
      const [x, y] = idle[bone.name]
      bone.x = x[0] * pelvisHeightAtRest
      bone.y = y[0] * pelvisHeightAtRest
      bone.rotation = idle[bone.name][2][0]
    }
  }
  bones.push({ name: 'weapon', parent: 'backHand', y: -9 })
  const slots: Array<{ name: string; bone: string; attachment: string | null; color?: string }> = []
  const defaults: Record<string, Record<string, AttachmentJson>> = {}
  const skins: Record<string, Record<string, Record<string, AttachmentJson>>> = assembled
    ? { [body]: {} }
    : female
      ? { 'female-vault': {} }
      : { vault: {}, wasteland: {}, leather: {} }
  function slot(
    name: string,
    bone: string,
    attachments: Record<string, AttachmentJson>,
    active: string | null,
    tint?: string
  ) {
    slots.push({
      name,
      bone,
      attachment: active,
      color: tint ?? (butch && name.startsWith('back') ? 'b6bdcaff' : undefined),
    })
    defaults[name] = attachments
  }
  function bound(piece: string, joint?: string, hem?: number) {
    if (!assembled) throw new Error('Missing avatar profile')
    const head = piece === 'head'
    const quad = (head ? assembled.bindings : clothing)[piece]
    const { bone } = quad
    const { xy, uv } = hem ? cutAt(quad, hem) : quad
    const path = head ? (REGIONS[face] ? face : `${body}-head`) : wornRegion(piece)
    const lengths: Record<string, number> = profile.lengths
    const length = (joint ? (lengths[joint] ?? 1) : 1) * pelvisHeightAtRest
    const [, , width, height] = REGIONS[path].rect
    const vertices: number[] = [],
      triangles: number[] = []
    const offsets: Record<string, number[]> = profile.offsets
    // A super mutant is a human rig with thicker parts and larger hands.
    const thick = /foot/i.test(piece)
      ? 1
      : (race?.bulk[piece] ?? (BODY_VOLUME.has(piece) ? volumeWidth : 1))
    const [dx, dy] = bone.endsWith('_Skirt')
      ? offsets[bone === 'L_Skirt' ? 'frontSkirt' : 'backSkirt']
      : [0, 0]
    for (let i = 0; i < xy.length; i += 2) {
      // A forearm narrows to the width of the hand it ends in.
      const wide = /forearm/i.test(piece) && xy[i + 1] < 0 ? (race?.bulk.hand ?? thick) : thick
      const x = (xy[i] - dx) * pelvisHeightAtRest * wide
      const y = (xy[i + 1] - dy) * length * (/hand|fist/i.test(piece) ? Math.sqrt(thick) : 1)
      if (bone === 'Chest' || bone === 'Root') {
        const upper = xy[i + 1] > 0
        const [ox, oy] = upper ? offsets.torso : offsets.pelvis
        vertices.push(
          1,
          bones.findIndex((b) => b.name === (upper ? 'torso' : 'pelvis')),
          x - ox * pelvisHeightAtRest,
          y - oy * pelvisHeightAtRest,
          1
        )
      } else vertices.push(x, y)
    }
    triangles.push(0, 1, 2, 0, 2, 3)
    return { type: 'mesh', path, width, height, vertices, triangles, uvs: uv }
  }
  const ink = look?.tattoo && look.tattoo !== 'none' ? look.tattoo : undefined
  const areas = ink && look && !dressed ? tattooAreas(body, look.outfit) : undefined
  function inked(piece: string, mesh: ReturnType<typeof bound>, name: string, bone: string) {
    if (piece !== 'upperArm' && piece !== 'forearm' && piece !== 'torso') return
    // Wardrobe clothes are drawn over the ink, so only bare skin shows it.
    if (dressed ? !WARDROBE[dressed].skin.includes(piece) : !areas?.[piece]) return
    // A chest piece would only smudge through the collar of anything but bare-chested outfits.
    if (dressed && piece === 'torso' && !/raider|ninja|wrestler/.test(dressed)) return
    const path = `${ink}-${piece === 'torso' ? (female ? 'midriff' : 'chest') : piece}`
    if (REGIONS[path]) slot(name + 'Ink', bone, { ink: { ...mesh, path } }, 'ink')
  }
  function part(
    name: string,
    bone: string,
    partName: string,
    x: number,
    y: number,
    w: number,
    h: number,
    flip = false,
    rotation = 0
  ) {
    const piece =
      assembled && name.startsWith('back')
        ? 'back' + partName[0].toUpperCase() + partName.slice(1)
        : partName
    const clothed = dressed && WARDROBE[dressed].parts[piece]
    const kitted = kit && WARDROBE[kit].parts[piece]
    const boot = kitted && /foot/i.test(piece)
    if (clothed && !boot && WARDROBE[dressed].skin.includes(piece)) {
      const hem = piece === 'torso' ? WARDROBE[dressed].hem : undefined
      const under = { ...bound(piece, bone, hem), path: skinPart(skinGroup, piece, dressed) }
      slot(name + 'Skin', bone, { skin: under }, 'skin', skinTint)
      if (ink) inked(piece, under, name, bone)
    }
    slot(name, bone, {}, 'part', dressed && !clothed ? skinTint : undefined)
    if (assembled) {
      const mesh = bound(piece, bone)
      const skin = skins[body]
      if (skin) Object.defineProperty(skin, name, { value: { part: mesh }, enumerable: true })
      if (ink && !clothed) inked(piece, mesh, name, bone)
      if (kitted && !boot)
        slot(name + 'Kit', bone, { kit: { ...mesh, path: wornPart(kit, piece) } }, 'kit')
      return
    }
    for (const outfit of Object.keys(skins)) {
      skins[outfit][name] = {
        part: {
          path: `${outfit}-${partName}`,
          x,
          y,
          width: w,
          height: h,
          scaleX: flip ? -1 : 1,
          rotation,
        },
      }
    }
  }
  function leg(side: string) {
    // The source mesh draws boots first and the overlapping knee pad last.
    if (assembled) {
      for (const piece of ['foot', 'shin', 'thigh']) {
        const joint = side + piece[0].toUpperCase() + piece.slice(1)
        part(joint, joint, piece, 0, 0, 0, 0)
      }
      return
    }
    part(
      `${side}Thigh`,
      `${side}Thigh`,
      'thigh',
      0,
      -30,
      thighWidth,
      thighHeight,
      female,
      female ? 0 : 3
    )
    part(`${side}Shin`, `${side}Shin`, 'shin', 0, -25, shinWidth, shinHeight, female)
    part(`${side}Foot`, `${side}Foot`, 'foot', 8, -6, footWidth, footHeight, true)
  }
  function arm(side: string, flipOpenPalm = false) {
    const upperArmX = side === 'back' ? -4 : 0
    const handSlot = `${side}Hand`
    const openHand: AttachmentJson = {
      path: 'hand',
      x: 0,
      y: flipOpenPalm ? -4 : -10,
      width: 32,
      height: 25,
      rotation: -90,
      scaleY: -1,
    }
    const fistHand: AttachmentJson = {
      path: 'fist',
      x: flipOpenPalm ? 2 : 0,
      y: -10,
      width: 26,
      height: 24,
      rotation: 90,
      scaleY: flipOpenPalm ? -1 : 1,
    }
    part(`${side}Arm`, `${side}Arm`, 'upperArm', upperArmX, -22, upperArmWidth, upperArmHeight)
    part(`${side}Forearm`, `${side}Forearm`, 'forearm', 0, -20, forearmWidth, forearmHeight, true)
    const gloved = dressed && WARDROBE[dressed].parts[side === 'front' ? 'hand' : 'backHand']
    slot(
      handSlot,
      handSlot,
      assembled ? {} : { open: openHand, fist: fistHand },
      'open',
      dressed && !gloved ? skinTint : undefined
    )
    if (assembled) {
      skins[body][handSlot] = {
        open: bound(side === 'front' ? 'hand' : 'backHand'),
        fist: bound(side === 'front' ? 'fist' : 'backFist'),
        ...(side === 'front' && mode === 'live' ? { raised: bound('backFist') } : {}),
      }
    }
  }
  arm('back')
  leg('back')
  // Female Vault 101 torso art contains the waistband; keep a pelvis-bound
  // lower slice underneath it so leaning leaves no exposed gap above the thighs.
  if (!assembled || 'pelvis' in clothing)
    part('pelvis', 'pelvis', 'pelvis', 0, female ? 8 : -4, pelvisWidth, female ? 45 : pelvisHeight)
  leg('front')
  for (const panel of ['backExtras', 'extras']) {
    if (clothing?.[panel])
      slot(
        panel,
        panel === 'extras' ? 'frontSkirt' : 'backSkirt',
        { extras: bound(panel) },
        'extras'
      )
  }
  if (!assembled)
    slot(
      'neck',
      'torso',
      {
        neck: {
          path: butch ? 'neck-butch' : female ? 'neck-female' : 'neck-male',
          x: 0,
          y: 78,
          width: 42,
          height: 48,
        },
      },
      'neck'
    )
  part('torso', 'torso', 'torso', 0, 48, torsoWidth, 113, true)
  slot(
    'head',
    'head',
    {
      head: assembled
        ? bound('head')
        : {
            path: butch ? 'head-butch' : female ? 'head-amata' : 'head-quarter',
            x: 0,
            y: female ? 35 : butch ? 42 : 41,
            width: female ? 108 : 94,
            height: female ? 97 : butch ? 102 : 101,
          },
    },
    'head'
  )
  if (assembled && mode === 'live') {
    for (const emotion of Object.keys(ASSEMBLED.expressions)) {
      defaults.head[emotion] = { ...bound('head'), path: headRegion(body, emotion) }
    }
  }
  // Standard portraits share a ponytail and a swept-back cut across outfits.
  const standard = body.endsWith('-female') || body.endsWith('-male')
  const hairSource =
    standard && dye ? (look?.hairSource ?? (female ? 'amata' : 'butch-modular')) : undefined
  const dyedHair = `${hairSource ?? body}-dye-${dye}`
  function alignedHair() {
    const headwear = bound('head')
    // Align the visible hair layer even when it replaces a preset helmet.
    const source = hairSource ? ASSEMBLED.characters[hairSource] : assembled
    if (!female && source?.hair && !source.helmet) {
      const { vertices } = headwear
      // Male head quads run bottom left, top left, top right, bottom right.
      // Split at the brow so glasses and facial hair stay on the face.
      if (source.faceMask) {
        const brow = (q: number[]) => {
          const at = (top: number, bottom: number) => q[top] + 0.45 * (q[bottom] - q[top])
          return [at(2, 0), at(3, 1), at(4, 6), at(5, 7)]
        }
        headwear.uvs = [...headwear.uvs, ...brow(headwear.uvs)]
        vertices.push(...brow(vertices))
        headwear.triangles = [0, 4, 5, 0, 5, 3, 4, 1, 2, 4, 2, 5]
      }
      vertices[3] += 12
      vertices[5] += 12
    }
    return headwear
  }
  const bald = race && !REGIONS[`${body}-faces-none`]
  if (assembled && !look && mode === 'live' && !bald) {
    slot(
      'headwear',
      'head',
      {
        original: {
          ...alignedHair(),
          path:
            dye && REGIONS[dyedHair]
              ? dyedHair
              : `${body}-faces-${assembled.helmet ? 'original' : 'none'}`,
        },
      },
      // A race's hair shares the page of its heads; other dwellers wait for their faces to load.
      race ? 'original' : null
    )
  }
  if (assembled && look) {
    // Mirror the face sheet's pixel coordinates into the head's bind space.
    const head = bound('head')
    const { vertices, width, height } = head
    const headX = (x: number) => vertices[2] + ((vertices[4] - vertices[2]) * x) / width
    const headY = (y: number) => vertices[3] + ((vertices[1] - vertices[3]) * y) / height
    const faceDetailGroup = `face-detail-${assembled.sex === 'female' ? 'female' : 'male'}`
    let detailIndex = 0
    for (const detail of new Set(look.faceDetails ?? [])) {
      if (!detail || detail === 'none') continue
      const path = `${faceDetailGroup}-${detail}`
      if (!REGIONS[path]) continue
      slot(`faceDetail${detailIndex++}`, 'head', { overlay: { ...head, path } }, 'overlay')
    }
    const jewel = (name: string, path: string | undefined, x: number, y: number, size: number) => {
      if (!path || REGIONS[path]?.page !== 'adornments.svg') return
      slot(
        name,
        'head',
        {
          metal: {
            path,
            width: size,
            height: size,
            x: headX(x),
            y: headY(y),
          },
        },
        'metal'
      )
    }
    const [fx, fy, mx, my] = lipCenters[look.expression] ?? lipCenters.normal
    const cuff = look.lip === 'cuff'
    jewel('septum', look.septum, female ? 40 : 34, female ? 93 : 79, 9)
    jewel(
      'lip',
      look.lip,
      (female ? fx : mx) + (cuff ? 5 : 0),
      (female ? fy : my) - (cuff ? 2 : 0),
      look.lip === 'bites' ? 13 : 9
    )
    const headwear = look.outfit === 'pregnant' ? 'none' : look.headwear
    const bearded = !female && look.hair === 'bearded'
    const style = bearded ? 'mohawk' : look.hair
    const cut =
      style &&
      style !== 'none' &&
      Object.hasOwn(hairChoices(assembled.sex), style) &&
      headwear === 'none'
    // The default headwear sheet includes the hair silhouette, even without a hat.
    jewel(
      'earrings',
      look.earrings,
      female ? (cut ? 88 : 81) : 82,
      (female ? 96 : 81) + (look.earrings === 'stud' ? -2 : 4),
      16
    )
    if (cut) {
      slot('hair', 'head', { cut: { ...head, path: assembled.sex + '-' + style } }, 'cut')
    } else if (headwear !== 'none' || (style !== 'bald' && !bald)) {
      const own = headwear === 'none' || headwear === 'original'
      const hair =
        headwear === 'none' && assembled.helmet && !hairSource ? dyedHair + '-none' : dyedHair
      // Hat art bakes in the preset's beard or goggles; saved traits draw those separately.
      const hatSource =
        !own && standard && !female && assembled.faceMask && look.facialHair !== undefined
          ? look.hair === 'bald'
            ? 'sports-fan-male'
            : 'comedian-male'
          : body
      const layerName =
        look.hairStyle && !race
          ? `hair-style-${assembled.sex}-${look.hairStyle}-dye-${dye ?? 'brown'}`
          : undefined
      const layer = headwear === 'none' && layerName && REGIONS[layerName] ? layerName : undefined
      const path = layer ?? (own && dye && REGIONS[hair] ? hair : headRegion(hatSource, headwear))
      // Live expression changes select the original headwear attachment.
      const key = mode === 'live' ? 'original' : 'overlay'
      const aligned = !layer && mode === 'live' && own && (hairSource || look.outfit === 'original')
      const overlay = aligned ? alignedHair() : head
      slot('headwear', 'head', { [key]: { ...overlay, path } }, key)
    }
    const features = bearded
      ? 'male-beard'
      : look.facialHair === undefined && cut
        ? 'features-' + body
        : look.facialHair
    if (features && REGIONS[features]) {
      slot('features', 'head', { overlay: { ...head, path: features } }, 'overlay')
    }
  }
  if (!assembled)
    slot(
      'hat',
      'head',
      {
        // Hat art is authored facing left; mirror it to face the same way as the body.
        // The female head art is shorter, so its hats sit lower to keep the same overlap.
        fedora: { path: 'fedora', x: 0, y: female ? 77 : 85, width: 104, height: 51, scaleX: -1 },
        cowboy: { path: 'cowboy', x: 0, y: female ? 78 : 86, width: 119, height: 63, scaleX: -1 },
      },
      null
    )
  arm('front', true)
  slot(
    'weapon',
    'weapon',
    Object.fromEntries(
      Object.entries(firearms).map(([path, { x, y, width, height }]) => {
        if (path !== 'fatMan' && path !== 'pickaxe')
          return [path, { path, x, y, width, height, scaleX: -1 }]
        // The APK DwellerTool launcher faces right like the actor, unlike the
        // left-facing icons around it, so keep the mesh unmirrored. The stepped
        // silhouette trims the spare projectile in the lower-right corner.
        // The full pickaxe head extends over the neighbouring cleaver.
        const [right, bottom] = path === 'pickaxe' ? [0.78, 0.19] : [0.68, 0.67]
        const uvs = [0, 0, 1, 0, 1, bottom, right, bottom, right, 1, 0, 1]
        const vertices = uvs.map((v, i) => (i % 2 ? y + (0.5 - v) * height : x + (v - 0.5) * width))
        const triangles = [0, 1, 3, 1, 2, 3, 0, 3, 5, 3, 4, 5]
        return [path, { type: 'mesh', path, width, height, vertices, triangles, uvs }]
      })
    ),
    null
  )
  const selectedTool =
    look?.tool && look.tool !== 'none' && ASSEMBLED.tools[look.tool]
      ? { key: look.tool, ...ASSEMBLED.tools[look.tool] }
      : undefined
  if (selectedTool) {
    const attachment = toolAttachment(selectedTool.key, sex, 'left')
    if (attachment) slot('tool', 'frontHand', { [selectedTool.key]: attachment }, selectedTool.key)
  }
  slot('workToolLeft', 'frontHand', toolSlotAttachments(sex, 'left'), null)
  slot('workToolRight', 'backHand', toolSlotAttachments(sex, 'right'), null)
  // Fingers cover the grip, independent of bone hierarchy.
  const slotIndex = (name: string) => slots.findIndex((s) => s.name === name)
  slots.push(...slots.splice(slotIndex('frontHand'), 1))
  for (const [tool, hand] of [
    ['workToolRight', 'backHand'],
    ['workToolLeft', 'frontHand'],
  ] as const) {
    const entry = slots.splice(slotIndex(tool), 1)[0]
    if (entry) slots.splice(slotIndex(hand), 0, entry)
  }
  // Draw the rolled cuffs over the wrists.
  if (assembled) {
    for (const side of ['back', 'front']) {
      const forearm = slotIndex(`${side}Forearm`)
      const cuff = slots.splice(forearm, slots[forearm + 1]?.name === `${side}ForearmInk` ? 2 : 1)
      slots.splice(slotIndex(`${side}Hand`) + 1, 0, ...cuff)
    }
  }
  const baseJson = {
    skeleton: { spine: '3.8', name: `dweller-quarter-${body}` },
    bones,
    slots,
    skins: { default: defaults, ...skins },
  }
  const live = !!assembled && mode === 'live'
  const layout = [sex, slotIndex('frontHand'), slotIndex('backHand')].join(':')
  const strideKey = live
    ? JSON.stringify([
        layout,
        look?.originalStride || [clothing.foot.outline, clothing.backFoot.outline],
      ])
    : ''
  const common = live && sharedMotion.get(layout)
  const strides = live && strideMotion.get(strideKey)
  const selected =
    mode === 'setup'
      ? []
      : live
        ? liveClips.filter((name) => (isStride(name) ? !strides : !common))
        : extras
          ? sourceClips
          : baseClips
  const animations = assembled
    ? buildAvatarAnimations(sex, bones, clothing, look?.originalStride, selected, live)
    : buildEquipmentAnimations(sex, baseJson, selected)
  // Both rig builders close loops with a copy of frame zero. Death poses
  // instead keep the last authored sample through the end of the timeline.
  for (const [name, animation] of Object.entries(animations)) {
    if (!name.startsWith('dead')) continue
    for (const bone of Object.values(animation.bones)) {
      for (const track of [bone.rotate, bone.translate]) {
        if (!track || track.length < 2) continue
        const last = track.length - 1
        track[last] = { ...track[last - 1], time: track[last].time }
      }
    }
  }
  // Clips move bones from their rest pose, so a new build carries through every one of them.
  const build = race?.build
  const built = build
    ? bones.map((bone) => {
        if (bone.name === 'head') return { ...bone, scaleX: build.head, scaleY: build.head }
        const side = { backArm: 1, frontArm: -1 }[bone.name]
        return side ? { ...bone, x: (bone.x ?? 0) + side * build.shoulder } : bone
      })
    : bones
  const { skeleton, warnings } = readSkeletonJson({ ...baseJson, bones: built, animations })
  if (warnings.length) throw new Error(warnings.join('; '))
  if (live) {
    const loaded = skeleton.animations
    if (!common)
      sharedMotion.set(
        layout,
        loaded.filter((a) => !isStride(a.name))
      )
    if (!strides) {
      // Bound the number of retained footwear profiles across vault switches.
      if (strideMotion.size >= 12) strideMotion.delete(strideMotion.keys().next().value!)
      strideMotion.set(
        strideKey,
        loaded.filter((a) => isStride(a.name))
      )
    }
    const byName = new Map(
      [...sharedMotion.get(layout)!, ...strideMotion.get(strideKey)!].map((a) => [a.name, a])
    )
    skeleton.animations = liveClips.map((name) => byName.get(name)!)
  }
  skeleton.skin = assembled ? body : butch ? 'leather' : female ? 'female-vault' : 'vault'
  return skeleton
}
