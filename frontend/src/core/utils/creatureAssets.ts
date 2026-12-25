// Artwork keys and the corresponding exploration/arena catalog keys.
// Model scale is relative to a dweller (1). Keep creature proportions here so
// scene rendering can change without duplicating per-species sizing rules.
// The combat scene supplies one shared, scene-relative body height.
const MODEL_SIZE_CLASSES = {
  0.5: 'size-[calc(var(--scene-actor-height,7rem)*0.5)]',
  0.7: 'size-[calc(var(--scene-actor-height,7rem)*0.7)]',
  0.8: 'size-[calc(var(--scene-actor-height,7rem)*0.8)]',
  1: 'size-[var(--scene-actor-height,7rem)]',
  1.18: 'size-[calc(var(--scene-actor-height,7rem)*1.18)]',
  1.3: 'size-[calc(var(--scene-actor-height,7rem)*1.3)]',
  1.5: 'size-[calc(var(--scene-actor-height,7rem)*1.5)]',
} as const

export const RAIDER_VARIANTS = ['sable', 'rook', 'jinx', 'gristle', 'brick', 'cutter'] as const
// Institute soldiers: one body, told apart only by the gun. They join synth raids, never a raider gang.
export const SYNTH_VARIANTS = ['synth-pistol', 'synth-rifle'] as const
const RAIDER_ASSET_VERSION = '5'

export const raiderVariantPath = (seed = 0): string =>
  `/static/raider_images/variants/${RAIDER_VARIANTS[Math.abs(seed) % RAIDER_VARIANTS.length]}.webp?v=${RAIDER_ASSET_VERSION}`

export const creatureSeed = (value: string): number => {
  let hash = 0
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) | 0
  }
  return hash
}

export type RaiderVariant = (typeof RAIDER_VARIANTS)[number] | (typeof SYNTH_VARIANTS)[number]
export type RaiderLook = { kind: 'raider'; variant: RaiderVariant }
export type RaiderWeaponKind = 'pistol' | 'rifle' | 'melee' | null

export const RAIDER_WEAPONS = {
  sable: 'shotgun',
  rook: 'sword',
  jinx: 'rifle',
  gristle: 'bat',
  brick: 'pipe',
  cutter: 'cleaver',
  'synth-pistol': 'institutePistol',
  'synth-rifle': 'laserRifle',
} as const satisfies Record<RaiderVariant, string>

const RAIDER_LOOKS: Record<RaiderVariant, RaiderLook> = Object.fromEntries(
  [...RAIDER_VARIANTS, ...SYNTH_VARIANTS].map((variant) => [variant, { kind: 'raider', variant }])
) as Record<RaiderVariant, RaiderLook>

export const raiderWeaponKind = (variant: RaiderVariant): RaiderWeaponKind =>
  !RAIDER_WEAPONS[variant]
    ? null
    : ['shotgun', 'rifle', 'laserRifle'].includes(RAIDER_WEAPONS[variant])
      ? 'rifle'
      : RAIDER_WEAPONS[variant] === 'institutePistol'
        ? 'pistol'
        : 'melee'

export const raiderLookFor = (seedOrVariant: string | number): RaiderLook => {
  if (typeof seedOrVariant === 'string') {
    const name = seedOrVariant.replace(/_alt$/i, '').toLowerCase()
    if ((RAIDER_VARIANTS as readonly string[]).includes(name))
      return RAIDER_LOOKS[name as RaiderVariant]
    return RAIDER_LOOKS[
      RAIDER_VARIANTS[Math.abs(creatureSeed(seedOrVariant)) % RAIDER_VARIANTS.length]
    ]
  }
  return RAIDER_LOOKS[RAIDER_VARIANTS[Math.abs(seedOrVariant) % RAIDER_VARIANTS.length]]
}

/** The armed person in one slot of a raid, or nothing when creatures attack. */
export const invaderLookFor = (key: string | null, seed: number): RaiderLook | undefined =>
  key === 'raider'
    ? raiderLookFor(seed)
    : key === 'synth'
      ? RAIDER_LOOKS[SYNTH_VARIANTS[Math.abs(seed) % SYNTH_VARIANTS.length]]
      : undefined

export const isRaiderLook = (value: unknown): value is RaiderLook =>
  typeof value === 'object' &&
  value !== null &&
  (value as { kind?: unknown }).kind === 'raider' &&
  typeof (value as { variant?: unknown }).variant === 'string'

export const raiderVariantFromImage = (url?: string | null): RaiderVariant | undefined => {
  const match = /\/variants\/([a-z]+)(?:_alt)?\.(?:webp|png)/i.exec(url ?? '')
  const name = match?.[1]?.toLowerCase()
  return name && (RAIDER_VARIANTS as readonly string[]).includes(name)
    ? (name as RaiderVariant)
    : undefined
}

// Creatures with an extracted APK rig. Keep in sync with
// frontend/packages/rigby2d/assets/creatures/creatures.json.
export const CREATURE_RIG_KEYS = [
  'deathclaw',
  'feral-ghoul',
  'mole-rat',
  'radscorpion',
  'radroach',
  'protectron',
  'mr-handy',
  'eyebot',
  'securitron',
] as const
export type CreatureRigKey = (typeof CREATURE_RIG_KEYS)[number]
const CREATURE_RIG_SET = new Set<string>(CREATURE_RIG_KEYS)
export const isCreatureRigKey = (value: unknown): value is CreatureRigKey =>
  typeof value === 'string' && CREATURE_RIG_SET.has(value)
const CREATURE_RIG_ASPECTS: Record<CreatureRigKey, number> = {
  deathclaw: 1.479592,
  'feral-ghoul': 0.758297,
  'mole-rat': 2.000021,
  radscorpion: 1.44881,
  radroach: 1.645947,
  protectron: 0.616581,
  'mr-handy': 0.932063,
  eyebot: 0.980792,
  securitron: 1.287877,
}
export const getCreatureAspect = (key: string): number =>
  isCreatureRigKey(key) ? CREATURE_RIG_ASPECTS[key] : 1

export const CREATURE_ASSETS = (
  [
    { name: 'Deathclaw', key: 'deathclaw', modelScale: 1.5, arenaKey: 'deathclaw' },
    { name: 'Feral Ghoul', key: 'feral-ghoul', modelScale: 1, arenaKey: 'feral-ghoul' },
    {
      name: 'Glowing Ghoul',
      key: 'glowing-ghoul',
      modelScale: 1,
      arenaKey: 'glowing-ghoul',
      generated: true,
    },
    {
      name: 'Raider',
      key: 'raider',
      modelScale: 1,
      arenaKey: 'raider',
      generated: true,
      image: raiderVariantPath(0),
    },
    {
      name: 'Super Mutant',
      key: 'super-mutant',
      modelScale: 1.3,
      arenaKey: 'super-mutant',
      originalImage:
        '/static/dweller_images/variants/non_human/super_mutant/FOS_Dw_Default_SuperMutant_Male_Average_Alt.webp',
    },
    { name: 'Mole Rat', key: 'mole-rat', modelScale: 0.7, arenaKey: 'mole-rat-pack' },
    { name: 'Radscorpion', key: 'radscorpion', modelScale: 1.3, arenaKey: 'giant-radscorpion' },
    { name: 'Radroach', key: 'radroach', modelScale: 0.5, arenaKey: 'radroach-swarm' },
    {
      name: 'Glowing Radroach',
      key: 'glowing-radroach',
      modelScale: 0.5,
      arenaKey: 'glowing-radroach',
      generated: true,
    },
    { name: 'Eyebot', key: 'eyebot', modelScale: 0.7, arenaKey: 'training-eyebot' },
    { name: 'Protectron', key: 'protectron', modelScale: 1, arenaKey: 'training-protectron' },
    {
      name: 'Mr. Handy',
      key: 'mr-handy',
      modelScale: 1,
      arenaKey: 'training-mr-handy',
      originalImage: '/static/creature_images/originals/mr-handy.webp',
    },
    { name: 'Securitron', key: 'securitron', modelScale: 1.3, arenaKey: 'training-securitron' },
    { name: 'Yao Guai', key: 'yao-guai', modelScale: 1.5, arenaKey: 'yao-guai', generated: true },
    { name: 'Mirelurk', key: 'mirelurk', modelScale: 1.3, arenaKey: 'mirelurk', generated: true },
    { name: 'Bloatfly', key: 'bloatfly', modelScale: 0.5, arenaKey: 'bloatfly', generated: true },
    { name: 'Radstag', key: 'radstag', modelScale: 1.3, arenaKey: 'radstag', generated: true },
    {
      name: 'Night Stalker',
      key: 'night-stalker',
      modelScale: 1,
      arenaKey: 'night-stalker',
      generated: true,
    },
  ] satisfies Array<{
    name: string
    key: string
    arenaKey: string
    modelScale: keyof typeof MODEL_SIZE_CLASSES
    generated?: boolean
    originalImage?: string
    image?: string
  }>
).map((asset) => ({
  ...asset,
  image:
    asset.image ?? asset.originalImage ?? `/static/creature_images/assembled/${asset.key}.webp`,
  sourceImage: asset.generated
    ? undefined
    : (asset.originalImage ?? `/static/creature_images/${asset.key}.png`),
}))

const getCreatureAsset = (key: string) =>
  CREATURE_ASSETS.find((asset) => asset.arenaKey === key || asset.key === key)

export const getCreatureImagePath = (key: string, seed = 0): string | undefined =>
  key === 'raider' || key === 'raider-gang'
    ? raiderVariantPath(seed)
    : key === 'synth'
      ? '/static/raider_images/variants/synth.webp'
      : getCreatureAsset(key)?.image

/** Resolves an asset/arena catalog key (e.g. `radroach-swarm`) to its rig key. */
export const getCreatureRigKey = (key: string): CreatureRigKey | undefined => {
  const asset = getCreatureAsset(key)
  return asset && isCreatureRigKey(asset.key) ? asset.key : undefined
}

export const getCreatureModelSizeClass = (key: string): string =>
  MODEL_SIZE_CLASSES[getCreatureAsset(key)?.modelScale ?? 1]

/** Lift airborne artwork and its controls while leaving slots and floor shadows in place. */
export const getCreatureHoverClass = (key: string): string | undefined => {
  const creature = getCreatureAsset(key)?.key
  if (creature === 'bloatfly') return '-translate-y-[calc(var(--scene-actor-height,7rem)*0.1)]'
  if (creature === 'eyebot' || creature === 'mr-handy')
    return '-translate-y-[calc(var(--scene-actor-height,7rem)*0.2)]'
  return undefined
}
