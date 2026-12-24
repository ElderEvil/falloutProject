import type { components } from '@/core/types/api.generated'
import { humanizePreserveCase } from '@/core/utils/format'

// Re-export generated API types
// Dweller is the full type with all relations (vault, room, weapon, outfit)
export type Dweller = components['schemas']['DwellerReadFull']
export type DwellerFull = components['schemas']['DwellerReadFull']
/** Full dweller details used by exploration cards and timelines. */
export type DetailedDweller = DwellerFull
export type DwellerShort = components['schemas']['DwellerReadLess']
export type DwellerCreate = components['schemas']['DwellerCreate']

/**
 * Per-dweller state carried by a game-tick snapshot. The tick payload is authoritative for
 * these mutable fields only — names, visuals and other immutable data still come from the roster.
 */
export interface DwellerTickSnapshot {
  id: string
  health: number
  max_health: number
  radiation: number
  happiness: number
  level: number
  experience: number
  status: string
  room_id: string | null
  is_dead: boolean
  is_pregnant: boolean
  effective_max_health: number
}

/** Attention filters and overview counts share the API's pet-adjusted health ceiling. */
export const NEEDS_CARE_HEALTH_PERCENT = 50

export function needsCare(dweller: DwellerShort): boolean {
  const effectiveMaxHealth =
    dweller.effective_max_health ?? getEffectiveMaxHealth(dweller.radiation, dweller.max_health)
  return (
    dweller.status !== 'dead' &&
    (dweller.radiation > 0 ||
      dweller.health / Math.max(1, effectiveMaxHealth) < NEEDS_CARE_HEALTH_PERCENT / 100)
  )
}

export function hasLowHappiness(dweller: DwellerShort): boolean {
  const band = getHappinessLevel(dweller.happiness)
  return dweller.status !== 'dead' && (band === 'low' || band === 'critical')
}

type DwellerIdentity =
  | {
      visual_attributes?: { race?: string | null; state_of_being?: string | null } | null
    }
  | null
  | undefined

/**
 * Match the server's Gen-3 concealment rule: humans and Gen-3 synths present as
 * human, while ghouls, super mutants, Gen-1 and Gen-2 synths do not.
 */
export function passesAsHuman(dweller: DwellerIdentity): boolean {
  const race = dweller?.visual_attributes?.race
  if (!race || race === 'human') return true
  if (race !== 'synth') return false
  const state = dweller.visual_attributes?.state_of_being
  return state !== 'gen_1' && state !== 'gen_2'
}

/** Match the server's medical eligibility rule for supply controls. */
export function canUseRadaway(dweller: DwellerIdentity): boolean {
  const race = dweller?.visual_attributes?.race
  const state = dweller?.visual_attributes?.state_of_being
  if (race === 'ghoul' || race === 'super_mutant') return false
  if (race === 'synth') return state === 'gen_3'
  return true
}

export type DwellerBodySize = 'small' | 'medium' | 'large'

export const DWELLER_PORTRAIT_SCALE: Record<DwellerBodySize, number> = {
  small: 0.8,
  medium: 1,
  large: 1.18,
}

interface DwellerBuild {
  age_group?: string | null
  visual_attributes?: {
    race?: string | null
    state_of_being?: string | null
    height?: string | null
  } | null
}

export function getDwellerBodySize(dweller: DwellerBuild): DwellerBodySize {
  if (dweller.visual_attributes?.race === 'super_mutant') return 'large'
  if (dweller.age_group === 'child' || dweller.age_group === 'teen') return 'small'
  return 'medium'
}

const heightFactor = (height?: string | null) =>
  height === 'tall' ? 1.04 : height === 'short' ? 0.96 : 1

// Standing height, independent of the crop/zoom used in portrait cards.
export function getDwellerFigureScale(dweller: DwellerBuild): number {
  const { race, state_of_being, height } = dweller.visual_attributes ?? {}
  let scale = 1
  if (race === 'super_mutant') {
    scale = state_of_being === 'mild' ? 1.1 : state_of_being === 'behemoth' ? 1.3 : 1.18
  } else if (!race || race === 'human') {
    if (dweller.age_group === 'child') scale = 0.6
    if (dweller.age_group === 'teen') scale = 0.85
  }
  return scale * heightFactor(height)
}

export function getDwellerPortraitScale(dweller: DwellerBuild): number {
  return (
    DWELLER_PORTRAIT_SCALE[getDwellerBodySize(dweller)] *
    heightFactor(dweller.visual_attributes?.height)
  )
}

// Square roster thumbnails share framing and state across lists and family cards.
export function getRosterPortraitProps(dweller?: DwellerShort | Dweller | null) {
  return {
    resident: dweller,
    thumbnailUrl: dweller?.thumbnail_url,
    scale: dweller ? getDwellerPortraitScale(dweller) : 1,
    dead: dweller?.status === 'dead',
    fallbackIcon: 'mdi:account-circle',
  }
}

export function formatIdentityLabel(value: string): string {
  return humanizePreserveCase(value)
}

/** State-of-being labels shared by badges and the appearance text rows. */
export const STATE_OF_BEING_LABELS: Record<string, string> = {
  sane: 'Sane',
  wild: 'Wild',
  feral: 'Feral',
  gen_1: 'Gen I',
  gen_2: 'Gen II',
  gen_3: 'Gen III',
  mild: 'Mild Mutation',
  average: 'Average Mutation',
  behemoth: 'Behemoth',
}

export function formatStateOfBeing(value: string): string {
  return STATE_OF_BEING_LABELS[value] ?? formatIdentityLabel(value)
}

/** Dweller display name; last names are nullable, so this never renders `"null"`. */
export function getDwellerDisplayName(
  dweller: { first_name?: string | null; last_name?: string | null } | null | undefined
): string {
  if (!dweller?.first_name) return ''
  return [dweller.first_name, dweller.last_name].filter(Boolean).join(' ')
}

/** Race → display config — single source of truth for race badges and the identity signal. */
export const RACE_CONFIG_MAP: Record<string, { icon: string; label: string; color: string }> = {
  human: { icon: 'mdi:account', label: 'Human', color: 'var(--badge-race-human)' },
  ghoul: { icon: 'mdi:radioactive', label: 'Ghoul', color: 'var(--badge-race-ghoul)' },
  super_mutant: {
    icon: 'mdi:arm-flex',
    label: 'Super Mutant',
    color: 'var(--badge-race-super-mutant)',
  },
  synth: { icon: 'mdi:robot-outline', label: 'Synth', color: 'var(--badge-race-synth)' },
}

export function getRaceConfig(race: string | null | undefined): {
  icon: string
  label: string
  color: string
} {
  const key = String(race ?? '').toLowerCase()
  return (
    RACE_CONFIG_MAP[key] ?? {
      icon: 'mdi:account-question-outline',
      label: formatIdentityLabel(key),
      color: 'var(--color-theme-primary)',
    }
  )
}

export interface BadgeConfig {
  color: string
  icon: string
  label: string
  category?: string
}

/** Age, gender and rarity display config — the badge wrappers read these, never their own copy. */
export const AGE_CONFIG_MAP: Record<components['schemas']['AgeGroupEnum'], BadgeConfig> = {
  child: {
    color: 'var(--badge-age-child)',
    icon: 'mdi:baby-face-outline',
    label: 'Child',
    category: 'Age group',
  },
  teen: {
    color: 'var(--badge-age-teen)',
    icon: 'mdi:account-school',
    label: 'Teen',
    category: 'Age group',
  },
  adult: {
    color: 'var(--badge-age-adult)',
    icon: 'mdi:account',
    label: 'Adult',
    category: 'Age group',
  },
  elder: {
    color: 'var(--badge-age-elder)',
    icon: 'mdi:account-cowboy-hat',
    label: 'Elder',
    category: 'Age group',
  },
}

export const GENDER_CONFIG_MAP: Record<components['schemas']['GenderEnum'], BadgeConfig> = {
  male: {
    color: 'var(--badge-gender-male)',
    icon: 'mdi:gender-male',
    label: 'Male',
    category: 'Gender',
  },
  female: {
    color: 'var(--badge-gender-female)',
    icon: 'mdi:gender-female',
    label: 'Female',
    category: 'Gender',
  },
}

/**
 * Faction → display config — single source of truth for faction chips.
 * Only icon + label: like races, factions carry no accent color.
 */
export const FACTION_CONFIG_MAP: Record<
  components['schemas']['FactionEnum'],
  Pick<BadgeConfig, 'icon' | 'label'>
> = {
  none: { icon: 'mdi:close-circle-outline', label: 'None' },
  vault_dweller: { icon: 'mdi:home-account', label: 'Vault Dweller' },
  brotherhood_of_steel: { icon: 'mdi:anvil', label: 'Brotherhood Of Steel' },
  enclave: { icon: 'mdi:castle', label: 'Enclave' },
  minutemen: { icon: 'mdi:clock-time-four-outline', label: 'Minutemen' },
  raiders: { icon: 'mdi:axe', label: 'Raiders' },
  super_mutant_tribe: { icon: 'mdi:arm-flex', label: 'Super Mutant Tribe' },
  children_of_atom: { icon: 'mdi:atom', label: 'Children Of Atom' },
  the_institute: { icon: 'mdi:flask-outline', label: 'The Institute' },
  railroad: { icon: 'mdi:train', label: 'Railroad' },
  // 'NCR' diverges from formatIdentityLabel's title case ('Ncr') — the acronym reads wrong.
  ncr: { icon: 'mdi:shield-star-outline', label: 'NCR' },
  caesars_legion: { icon: 'mdi:roman-numeral-1', label: 'Caesars Legion' },
}

export const RARITY_CONFIG_MAP: Record<components['schemas']['RarityEnum'], BadgeConfig> = {
  common: {
    color: 'var(--badge-rarity-common)',
    icon: 'mdi:star-outline',
    label: 'Common',
    category: 'Rarity',
  },
  rare: { color: 'var(--badge-rarity-rare)', icon: 'mdi:star', label: 'Rare', category: 'Rarity' },
  legendary: {
    color: 'var(--badge-rarity-legendary)',
    icon: 'mdi:star-four-points',
    label: 'Legendary',
    category: 'Rarity',
  },
}

// Single source of truth shared by DwellerBio and the detail container (relocated from a component export).
export interface MapPlaceLink {
  name: string
  locationId: string
}

export type DwellerDead = components['schemas']['DwellerDeadRead']
export type DwellerReviveResponse = components['schemas']['DwellerReviveResponse']
export type RevivalCostResponse = components['schemas']['RevivalCostResponse']

// Helper type for SPECIAL stats
export interface Special {
  strength: number
  perception: number
  endurance: number
  charisma: number
  intelligence: number
  agility: number
  luck: number
}

/** SPECIAL attribute key names */
export type SpecialKey =
  | 'strength'
  | 'perception'
  | 'endurance'
  | 'charisma'
  | 'intelligence'
  | 'agility'
  | 'luck'

const COMBAT_STAT_WEIGHTS: Record<string, Partial<Record<SpecialKey, number>>> = {
  melee: { strength: 0.3, agility: 0.3, endurance: 0.15, luck: 0.15 },
  gun: { perception: 0.3, agility: 0.3, luck: 0.15, strength: 0.15 },
  energy: { intelligence: 0.3, perception: 0.3, endurance: 0.15, luck: 0.15 },
  heavy: { strength: 0.3, endurance: 0.3, perception: 0.15, agility: 0.15 },
  unarmed: {
    strength: 0.2,
    perception: 0.1,
    endurance: 0.1,
    charisma: 0.1,
    intelligence: 0.1,
    agility: 0.1,
    luck: 0.1,
  },
}
const LEVEL_POWER_BONUS = 2

export function getCombatPower(
  dweller: Pick<DwellerShort, 'weapon_type' | 'level' | 'combat_power'> &
    Partial<Record<SpecialKey, number>>
): number {
  const backendPower = (dweller as { combat_power?: number | null }).combat_power
  if (typeof backendPower === 'number') return Math.round(backendPower)
  const weights =
    COMBAT_STAT_WEIGHTS[dweller.weapon_type ?? 'unarmed'] ?? COMBAT_STAT_WEIGHTS.unarmed
  const statPower = (Object.keys(weights) as SpecialKey[]).reduce(
    (sum, stat) => sum + (dweller[stat] ?? 1) * (weights[stat] ?? 0),
    0
  )
  return Math.round(statPower + dweller.level * LEVEL_POWER_BONUS)
}

export interface AbilityConfig {
  icon: string
  letter: string
  label: string
  resourceName: string
}

/** Room ability → display config — single source of truth for icons, letters, labels. */
export const ABILITY_CONFIG: Record<SpecialKey, AbilityConfig> = {
  strength: { icon: 'mdi:lightning-bolt', letter: 'S', label: 'Strength', resourceName: 'Power' },
  perception: { icon: 'mdi:water', letter: 'P', label: 'Perception', resourceName: 'Water' },
  endurance: { icon: 'mdi:flash', letter: 'E', label: 'Endurance', resourceName: 'All Resources' },
  charisma: {
    icon: 'mdi:account-voice',
    letter: 'C',
    label: 'Charisma',
    resourceName: 'Resources',
  },
  intelligence: {
    icon: 'mdi:brain',
    letter: 'I',
    label: 'Intelligence',
    resourceName: 'Resources',
  },
  agility: { icon: 'mdi:food-drumstick', letter: 'A', label: 'Agility', resourceName: 'Food' },
  luck: { icon: 'mdi:clover', letter: 'L', label: 'Luck', resourceName: 'Resources' },
}

export function getAbilityConfig(ability: string | null | undefined): AbilityConfig | null {
  if (!ability) return null
  return ABILITY_CONFIG[ability.toLowerCase() as SpecialKey] ?? null
}

/** Visual attributes type — generated from backend OpenAPI schema. */
export type VisualAttributes = components['schemas']['DwellerVisualAttributes']

// The single-letter SPECIAL fields on DwellerReadFull, in the same order the
// backend ranks them, so ties resolve identically.
const SPECIAL_LETTERS = ['S', 'P', 'E', 'C', 'I', 'A', 'L'] as const
type SpecialLetter = (typeof SPECIAL_LETTERS)[number]

const SPECIAL_LETTER_TO_STAT: Record<SpecialLetter, SpecialKey> = {
  S: 'strength',
  P: 'perception',
  E: 'endurance',
  C: 'charisma',
  I: 'intelligence',
  A: 'agility',
  L: 'luck',
}

/** Highest SPECIAL stat, mirroring the backend's ``get_highest_special`` (ties keep the earlier stat). */
export function getHighestSpecial(dweller: Pick<Dweller, SpecialLetter>): SpecialKey {
  const best = SPECIAL_LETTERS.reduce<SpecialLetter>(
    (acc, letter) => (dweller[letter] > dweller[acc] ? letter : acc),
    'S'
  )
  return SPECIAL_LETTER_TO_STAT[best]
}

/**
 * Highest SPECIAL for roster rows. `DwellerReadLess` carries the long stat names
 * instead of the S–L fields, so map them onto the ranking helper rather than
 * re-deriving the tie-break order.
 */
export function getHighestSpecialKey(dweller: Pick<DwellerShort, SpecialKey>): SpecialKey {
  return getHighestSpecial({
    S: dweller.strength,
    P: dweller.perception,
    E: dweller.endurance,
    C: dweller.charisma,
    I: dweller.intelligence,
    A: dweller.agility,
    L: dweller.luck,
  })
}

/** Radiation as a 0-100 share of a dweller's maximum health. */
export function getRadiationPercentage(
  radiation: number | null | undefined,
  maxHealth: number
): number {
  if (!radiation || radiation <= 0 || maxHealth <= 0) return 0
  return Math.min(100, (radiation / maxHealth) * 100)
}

/**
 * Radiation share of max health at or above which a dweller reads as severely
 * irradiated (matches the explorer "heavy radiation" badge threshold).
 */
export const SEVERE_RADIATION_PERCENT = 50

/** True when radiation consumes at least {@link SEVERE_RADIATION_PERCENT}% of max health. */
export function isSeverelyIrradiated(
  radiation: number | null | undefined,
  maxHealth: number
): boolean {
  return getRadiationPercentage(radiation, maxHealth) >= SEVERE_RADIATION_PERCENT
}

/** Health ceiling after radiation damage, kept at one so existing death rules still apply. */
export function getEffectiveMaxHealth(
  radiation: number | null | undefined,
  maxHealth: number
): number {
  return Math.max(1, maxHealth - Math.max(0, radiation ?? 0))
}

/** Health as a 0-100 share of max health, capped by the radiation-reduced ceiling. */
export function getHealthPercentage(
  dweller: Pick<Dweller, 'health' | 'max_health' | 'radiation'>
): number {
  if (!dweller.max_health) return 0
  const effectiveMaxHealth = getEffectiveMaxHealth(dweller.radiation, dweller.max_health)
  return (Math.min(dweller.health, effectiveMaxHealth) / dweller.max_health) * 100
}

/** Shows the radiation-reduced maximum while retaining the base maximum for context. */
export function getHealthDisplay(
  health: number,
  maxHealth: number,
  radiation: number | null | undefined
): string {
  const effectiveMaxHealth = getEffectiveMaxHealth(radiation, maxHealth)
  return radiation && radiation > 0
    ? `${Math.min(health, effectiveMaxHealth)} / ${effectiveMaxHealth} (${maxHealth})`
    : `${health} / ${maxHealth}`
}

/** Icon mapping for death causes */
export const DEATH_CAUSE_ICON_MAP: Record<string, string> = {
  health: 'mdi:heart-broken',
  radiation: 'mdi:radioactive',
  incident: 'mdi:fire',
  exploration: 'mdi:compass',
  combat: 'mdi:sword',
  exile: 'mdi:exit-run',
}

/** Get the icon for a death cause, defaulting to skull */
export function getDeathCauseIcon(deathCause: string | null | undefined): string {
  if (!deathCause) return 'mdi:skull'
  return DEATH_CAUSE_ICON_MAP[deathCause] ?? 'mdi:skull'
}

/** Status badge configuration */
export interface StatusConfig {
  icon: string
  label: string
  color: string
  bgColor: string
  borderColor: string
  glowColor: string
}

/** Status → display config — single source of truth for dweller status badges */
export const STATUS_CONFIG_MAP: Record<string, StatusConfig> = {
  exploring: {
    icon: 'mdi:compass-outline',
    label: 'Exploring',
    color: 'text-status-exploring',
    bgColor: 'bg-status-exploring/10',
    borderColor: 'border-status-exploring/50',
    glowColor: 'rgb(from var(--color-status-exploring) r g b / 0.3)',
  },
  questing: {
    icon: 'mdi:sword-cross',
    label: 'Questing',
    color: 'text-status-questing',
    bgColor: 'bg-status-questing/10',
    borderColor: 'border-status-questing/50',
    glowColor: 'rgb(from var(--color-status-questing) r g b / 0.3)',
  },
  working: {
    icon: 'mdi:hammer-wrench',
    label: 'Working',
    color: 'text-status-working',
    bgColor: 'bg-status-working/10',
    borderColor: 'border-status-working/50',
    glowColor: 'rgb(from var(--color-status-working) r g b / 0.3)',
  },
  training: {
    icon: 'mdi:dumbbell',
    label: 'Training',
    color: 'text-status-training',
    bgColor: 'bg-status-training/10',
    borderColor: 'border-status-training/50',
    glowColor: 'rgb(from var(--color-status-training) r g b / 0.3)',
  },
  resting: {
    icon: 'mdi:heart-outline',
    label: 'Socializing',
    color: 'text-status-resting',
    bgColor: 'bg-status-resting/10',
    borderColor: 'border-status-resting/50',
    glowColor: 'rgb(from var(--color-status-resting) r g b / 0.3)',
  },
  fighting: {
    icon: 'mdi:boxing-glove',
    label: 'Fighting',
    color: 'text-status-fighting',
    bgColor: 'bg-status-fighting/10',
    borderColor: 'border-status-fighting/50',
    glowColor: 'rgb(from var(--color-status-fighting) r g b / 0.3)',
  },
  dead: {
    icon: 'mdi:skull',
    label: 'Dead',
    color: 'text-status-dead',
    bgColor: 'bg-status-dead/10',
    borderColor: 'border-status-dead/50',
    glowColor: 'rgb(from var(--color-status-dead) r g b / 0.3)',
  },
  idle: {
    icon: 'mdi:coffee-outline',
    label: 'Idle',
    color: 'text-status-idle',
    bgColor: 'bg-status-idle/10',
    borderColor: 'border-status-idle/50',
    glowColor: 'rgb(from var(--color-status-idle) r g b / 0.3)',
  },
  unknown: {
    icon: 'mdi:help-circle-outline',
    label: 'Unknown',
    color: 'text-status-unknown',
    bgColor: 'bg-status-unknown/10',
    borderColor: 'border-status-unknown/50',
    glowColor: 'rgb(from var(--color-status-unknown) r g b / 0.3)',
  },
}

/** Get status config, defaulting to unknown */
export function getStatusConfig(status: string | null | undefined): StatusConfig {
  if (!status) return STATUS_CONFIG_MAP.unknown
  return STATUS_CONFIG_MAP[status] ?? STATUS_CONFIG_MAP.unknown
}

export type HappinessLevel = 'high' | 'medium' | 'low' | 'critical'

/** Happiness band shared by the detail card and the status strip. */
export function getHappinessLevel(happiness: number | null | undefined): HappinessLevel {
  const value = happiness ?? 50
  if (value >= 75) return 'high'
  if (value >= 50) return 'medium'
  if (value >= 25) return 'low'
  return 'critical'
}

/** Theme color for a happiness band. */
export function getHappinessColor(level: HappinessLevel): string {
  switch (level) {
    case 'high':
      return 'var(--color-theme-primary)'
    case 'medium':
      return 'var(--color-terminal-green-dark)'
    case 'low':
      return 'var(--color-warning)'
    case 'critical':
      return 'var(--color-danger)'
  }
}

/**
 * Caption text for the detail header: only what the status badge does not already say.
 * Returns ``''`` when the badge and the alert line already cover it.
 */
export function getActivitySummary(dweller: Pick<Dweller, 'status' | 'room' | 'is_dead'>): string {
  if (dweller.is_dead) return ''
  if (dweller.room?.name) return dweller.room.name
  if (dweller.status === 'exploring') return 'In the wasteland'
  if (dweller.status === 'questing') return 'On a quest'
  return ''
}

/**
 * Age groups the backend counts as grown-up (`ADULT_AGE_GROUPS` in `app/core/enums.py`):
 * work, room assignment, combat and exploration all use this set. Elders are included —
 * checking `=== 'adult'` silently locked every elder out of those actions.
 */
export const ADULT_AGE_GROUPS: ReadonlySet<string> = new Set(['adult', 'elder'])

/** Mature by age group, mirroring the backend's ``Dweller.is_mature``. */
export function isMature(dweller: Pick<Dweller, 'age_group'>): boolean {
  return ADULT_AGE_GROUPS.has(dweller.age_group)
}

/** True when the dweller occupies a production room's dedicated apprentice slot. */
export function isApprentice(
  dweller: { apprentice_stat?: string | null } | null | undefined
): boolean {
  return Boolean(dweller?.apprentice_stat)
}

/**
 * Room roster order: regular workers first, apprentices last; each by level (highest first),
 * then first name, then id. The roster arrives in whatever order the Dwellers page last sorted
 * it, so the room card and the room detail sort here, never by arrival.
 */
export function orderRoomDwellers<
  T extends {
    id: string
    apprentice_stat?: string | null
    level?: number | null
    first_name?: string | null
  },
>(dwellers: readonly T[]): T[] {
  return [...dwellers].sort(
    (a, b) =>
      Number(isApprentice(a)) - Number(isApprentice(b)) ||
      (b.level ?? 0) - (a.level ?? 0) ||
      (a.first_name ?? '').localeCompare(b.first_name ?? '') ||
      a.id.localeCompare(b.id)
  )
}

/**
 * Statuses that take a dweller off the vault floor: dead, away on a run or quest, or in the ring.
 * Shared so the roster, the unassigned tray and the onboarding guide agree.
 */
export const UNAVAILABLE_STATUSES: ReadonlySet<string> = new Set([
  'dead',
  'questing',
  'exploring',
  'fighting',
  'raiding',
])

/** A dweller with no room assignment that is not dead or away from the vault (available to assign). */
export function isAvailableUnassignedDweller(dweller: {
  room_id?: string | null
  status: string
}): boolean {
  return !dweller.room_id && !UNAVAILABLE_STATUSES.has(dweller.status)
}

/**
 * True when a dweller may be sent to the wasteland: a mature adult, present in the
 * vault, and unharmed. Mirrors the departure eligibility the onboarding guide reports.
 */
export function canDepartToWasteland(dweller: {
  age_group: string
  status: string
  health: number
}): boolean {
  return (
    ADULT_AGE_GROUPS.has(dweller.age_group) &&
    !UNAVAILABLE_STATUSES.has(dweller.status) &&
    dweller.health > 0
  )
}
