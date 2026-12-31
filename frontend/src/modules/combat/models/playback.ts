import type { petStrike } from '@/modules/pets/models/pet'
import type { CombatBeat } from '@fallout/rigby2d/renderer'
import type { InjectionKey } from 'vue'
import {
  equipmentClip,
  isKickClip,
  isMeleeAttack,
  isSourceClip,
  isSpecialistAttack,
  meleeAttackClip,
  meleeContact,
  meleeReactionClip,
  specialistContact,
  sourceDuration,
  sourceEvents,
  swingStart,
  volleyFrames,
  type SourceClip,
  type SourceSex,
  type SpecialistFamily,
} from '@fallout/rigby2d/motion'
import { isMeleeWeapon, meleeFamilies, type StudyWeapon } from '@fallout/rigby2d/weapons'
import type { CreatureRigKey, RAIDER_WEAPONS } from '@/core/utils/creatureAssets'
import type { SoundKey } from '@/core/audio/soundManifest'
import type { components } from '@/core/types/api.generated'
import {
  creatureAttackClip,
  creatureDeathClip,
  creatureHitClip,
  creatureRoutineClip,
  creatureSpecialClip,
} from './creatureMotion'

export type CombatAction = components['schemas']['CombatAction']
export type CombatImpact = components['schemas']['CombatImpact']
export type CombatEffect = NonNullable<CombatAction['effect']>
export type CombatSkillIcon = NonNullable<CombatAction['skill_icon']>

export interface CombatPlaybackEvent {
  id: string
  message: string
  action?: CombatAction | null
}

export const hasDamage = (action: CombatAction) =>
  action.targets.some((target) => target.damage > 0)

export interface CombatPlaybackSnapshot {
  key: string
  health: Record<string, number>
  events: CombatPlaybackEvent[]
}

export interface PlayingCombatAction extends CombatPlaybackEvent {
  action: CombatAction
  petAttack?: ReturnType<typeof petStrike>
  running?: boolean
  startRun?: (ms: number) => void
  accelerated?: boolean
  rate?: number
  /** Per-actor strike count used to cycle combo variants. */
  strike?: number
}

export type { CombatBeat }
export interface CombatSoundCue {
  /** Delay in ms from the start of the played action (prepare included). */
  atMs: number
  sound: SoundKey
}
export interface CombatPlaybackSound {
  cues: (event: PlayingCombatAction) => readonly CombatSoundCue[]
  play: (sound: SoundKey) => void
}
export const combatBeat: InjectionKey<() => CombatBeat | undefined> = Symbol('combatBeat')
export const isMeleeEffect = (effect: CombatEffect) =>
  ['strike', 'thrust', 'punch', 'sweep', 'chop', 'ripper'].includes(effect)
// Three fighter heights per second. A short step can fit inside the windup.
export function approachMs(distance: number, height: number, windup: number) {
  const ms = height > 0 ? Math.ceil((Math.abs(distance) * 1000) / (3 * height)) : 0
  return ms > windup ? ms : 0
}
export const windupMs = (event: PlayingCombatAction) =>
  event.petAttack ? 350 : event.action.skill ? 250 : 150
export const impactMs = (event: PlayingCombatAction) =>
  event.petAttack ? 400 : event.action.skill ? 300 : 200

const meleeWeaponSounds: Partial<Record<string, SoundKey>> = {
  Bat: 'combatBat',
  Cleaver: 'combatKnife',
  Knife: 'combatKnife',
  Sword: 'combatSwing',
  Pipe: 'combatPipe',
  Pickaxe: 'combatPickaxe',
  Hydrant: 'combatStick',
}

const firearmSounds: Partial<Record<StudyWeapon, SoundKey>> = {
  pistol: 'combatPistol',
  revolver: 'combatPistol',
  scopedRevolver: 'combatSniper',
  laserPistol: 'combatLaserPistol',
  institutePistol: 'combatLaserPistol',
  alienBlaster: 'combatPlasma',
  rifle: 'combatRifle',
  assaultRifle: 'combatRifle',
  sniperRifle: 'combatSniper',
  shotgun: 'combatShotgun',
  combatShotgun: 'combatShotgun',
  leverAction: 'combatRifle',
  laserRifle: 'combatLaser',
  minigun: 'combatMinigun',
  gatlingLaser: 'combatGatling',
  missile: 'combatExplosion',
  fatMan: 'combatExplosion',
  flamer: 'combatFlamer',
  junkJet: 'combatJunkJet',
}

const creatureSounds: Partial<Record<CreatureRigKey, SoundKey>> = {
  deathclaw: 'creatureDeathclaw',
  'feral-ghoul': 'creatureFeralGhoul',
  'mole-rat': 'creatureMoleRat',
  radscorpion: 'creatureRadscorpion',
  radroach: 'creatureRadroach',
  'mr-handy': 'creatureMrHandy',
}

function effectSound(effect: CombatEffect): SoundKey {
  switch (effect) {
    case 'punch':
      return 'combatPunch'
    case 'shot':
      return 'combatGun'
    case 'burst':
      return 'combatBurst'
    case 'beam':
      return 'combatLaser'
    case 'pulse':
      return 'combatPlasma'
    case 'gauss':
      return 'combatLaser'
    case 'railway':
    case 'dart':
      return 'combatGun'
    case 'discharge':
      return 'combatPlasma'
    case 'flame':
      return 'combatFlamer'
    case 'blast':
    case 'arc':
    case 'missile':
      return 'combatExplosion'
    case 'debris':
      return 'combatJunkJet'
    default:
      return 'incidentHit'
  }
}

/** Pick the impact sound for a resolved combat action from its effect and weapon. */
export function combatImpactSound(action: CombatAction, weapon?: StudyWeapon | null): SoundKey {
  if (action.skill) return 'arenaSkill'
  if (weapon && weapon !== 'none') {
    if (isMeleeWeapon(weapon)) {
      if (isMeleeEffect(action.effect) && action.effect !== 'punch')
        return meleeWeaponSounds[meleeFamilies[weapon]] ?? 'incidentHit'
    } else if (!isMeleeEffect(action.effect)) {
      return firearmSounds[weapon] ?? effectSound(action.effect)
    }
  }
  return effectSound(action.effect)
}

/** Pick a species attack cue when the attacker is an extracted creature rig. */
export function combatCreatureSound(creature?: CreatureRigKey | null): SoundKey | undefined {
  return creature ? creatureSounds[creature] : undefined
}

/**
 * Pick the cue for a resolved combat action, preferring the species bank for
 * creature attackers, then the equipped weapon, then the effect fallback.
 */
export function combatActorSound(
  action: CombatAction,
  options: { weapon?: StudyWeapon | null; creature?: CreatureRigKey | null } = {}
): SoundKey {
  if (action.skill) return 'arenaSkill'
  return combatCreatureSound(options.creature) ?? combatImpactSound(action, options.weapon)
}

/** Normalize a schema gender onto the extracted controller sex key. */
export const combatSex = (gender?: string | null): SourceSex =>
  gender?.trim().toLowerCase() === 'female' ? 'w' : 'm'

// Keep in sync with the heavy-weapon families mapped in vaultRenderer.
const heavyFamilies: Partial<Record<StudyWeapon, SpecialistFamily>> = {
  minigun: 'Minigun',
  gatlingLaser: 'Gatlin',
  missile: 'Missile',
  fatMan: 'FatMan',
  flamer: 'Flamer',
  junkJet: 'JunkJet',
}

const attackEventFunctions = new Set([
  'OnWeaponShootAnimationEvent',
  'OnWeaponMissileEvent',
  'OnJunkJetShootAnimationEvent',
  'OnMeleeAnimationEvent',
])

export interface CombatSoundOptions {
  weapon?: StudyWeapon | null
  creature?: CreatureRigKey | null
  sex?: SourceSex
  /** Pre-resolved humanoid attack clip (used by actors with custom clip routing). */
  clip?: string
}

/**
 * Schedule authored weapon-hit events along a combat action's windup/impact
 * timeline. Skills, creature rigs, unknown weapons and clips without mapped
 * events keep the single impact cue as a reliable fallback.
 */
export function combatSoundCues(
  event: PlayingCombatAction,
  options: CombatSoundOptions = {}
): CombatSoundCue[] {
  const action = event.action
  const fallback = (): CombatSoundCue[] => [
    { atMs: windupMs(event), sound: combatActorSound(action, options) },
  ]
  if (action.skill || event.petAttack || options.creature) return fallback()
  const weapon = options.weapon
  if (!weapon || weapon === 'none') return fallback()
  if (action.effect === 'punch' || action.skill_icon === 'unarmed') return fallback()
  const sex = options.sex ?? 'm'
  const baseClip = options.clip ?? combatActorClip(event, 'prepare', action.actor_id, false, weapon)
  if (!isSourceClip(baseClip)) return fallback()
  const clip: SourceClip = equipmentClip(baseClip, weapon, heavyFamilies[weapon])
  const events = sourceEvents(sex, clip).filter((entry) => attackEventFunctions.has(entry.function))
  if (!events.length) return fallback()
  const duration = isSpecialistAttack(clip) ? volleyFrames / 30 : sourceDuration(sex, clip)
  if (duration <= 0) return fallback()
  const contact = isSpecialistAttack(clip)
    ? specialistContact(sex, clip)
    : isMeleeAttack(clip) || isKickClip(clip)
      ? meleeContact(sex, clip)
      : undefined
  const windup = windupMs(event)
  const impact = impactMs(event)
  const total = windup + impact
  const sound = combatImpactSound(action, weapon)
  const cues: CombatSoundCue[] = []
  for (const entry of events) {
    let atMs: number
    if (contact != null) {
      const start = swingStart(clip)
      const span = contact - start
      if (entry.time >= start && entry.time <= contact) {
        atMs = span > 0 ? ((entry.time - start) / span) * windup : windup
      } else if (entry.time > contact && entry.time <= duration) {
        const tail = duration - contact
        atMs = tail > 0 ? windup + ((entry.time - contact) / tail) * impact : total
      } else continue
    } else {
      if (entry.time < 0 || entry.time > duration) continue
      atMs = (entry.time / duration) * total
    }
    cues.push({ atMs: Math.max(0, Math.min(total, atMs)), sound })
  }
  if (!cues.length) return fallback()
  return cues.sort((left, right) => left.atMs - right.atMs)
}

// The sheet has fewer silhouettes than the item catalog. Prefer the equipped
// family, then keep the right grip for variants and older snapshots.
const familyWeapons = new Map<string, StudyWeapon>([
  ['.44', 'revolver'],
  ['scoped .44', 'scopedRevolver'],
  ['alien blaster', 'alienBlaster'],
  ['institute pistol', 'institutePistol'],
  ['assault rifle', 'assaultRifle'],
  ['bos assault rifle', 'assaultRifle'],
  ['sniper rifle', 'sniperRifle'],
  ['combat shotgun', 'combatShotgun'],
  ['lever-action rifle', 'leverAction'],
  ['butcher knife', 'cleaver'],
  ['kitchen knife', 'knife'],
  ['ripper', 'knife'],
  ['surgical ripper', 'knife'],
  ['pool cue', 'pipe'],
  ['pickaxe', 'pickaxe'],
  ['fire hydrant bat', 'hydrant'],
  ['power fist', 'none'],
  ['gatling laser', 'gatlingLaser'],
  ['ultracite gatling laser', 'gatlingLaser'],
  ['fat man', 'fatMan'],
  ['junk jet', 'junkJet'],
])
const skillWeapons: Record<CombatSkillIcon, StudyWeapon> = {
  'gun-pistol': 'pistol',
  'gun-rifle': 'rifle',
  'gun-shotgun': 'shotgun',
  'energy-pistol': 'laserPistol',
  'energy-rifle': 'laserRifle',
  'melee-blunt': 'bat',
  'melee-edged': 'sword',
  'melee-pointed': 'pipe',
  'heavy-automatic': 'minigun',
  'heavy-flamer': 'flamer',
  'heavy-explosive': 'missile',
  unarmed: 'none',
}

// Older roster snapshots carry only the broad weapon class.
const roomWeapons = {
  gun: 'pistol',
  melee: 'bat',
  heavy: 'minigun',
  energy: 'laserPistol',
} as const

export function roomWeapon(
  dweller: Pick<
    components['schemas']['DwellerReadLess'],
    'weapon_type' | 'weapon_subtype' | 'weapon_family'
  >
): StudyWeapon {
  const { weapon_type: type, weapon_subtype: subtype, weapon_family: family } = dweller
  if (!type) return 'none'
  const icon = `${type}-${subtype}` as CombatSkillIcon
  return familyWeapons.get((family ?? '').toLowerCase()) ?? skillWeapons[icon] ?? roomWeapons[type]
}

export function arenaWeapon(
  fighter: Pick<components['schemas']['ArenaFighter'], 'active_skill' | 'weapon_family'>
) {
  const icon = fighter.active_skill?.icon
  return familyWeapons.get(fighter.weapon_family ?? '') ?? (icon ? skillWeapons[icon] : undefined)
}

function targetClip(
  event: PlayingCombatAction | null | undefined,
  phase: CombatBeat['phase'] | null | undefined,
  fighterId: string,
  weapon?: (typeof RAIDER_WEAPONS)[keyof typeof RAIDER_WEAPONS] | 'pistol' | 'melee' | null
) {
  const action = event?.action
  if (!action || !phase || !action.targets.some((target) => target.target_id === fighterId))
    return undefined
  const { effect, skill_icon: icon } = action
  if (phase === 'prepare')
    return effect === 'blast' || effect === 'arc' || effect === 'missile' || effect === 'flame'
      ? 'cower'
      : undefined
  if (weapon && isMeleeWeapon(weapon)) return meleeReactionClip(meleeFamilies[weapon])
  if (effect === 'punch' || icon === 'unarmed') return 'hit'
  if (icon?.startsWith('melee-') || effect === 'chop' || effect === 'ripper') return 'hitMelee'
  if (icon === 'gun-pistol' || icon === 'energy-pistol') return 'hitGun'
  if (icon) return 'hitRifle'
  if (
    effect === 'shot' ||
    effect === 'pulse' ||
    effect === 'gauss' ||
    effect === 'dart' ||
    effect === 'discharge'
  )
    return 'hitGun'
  if (effect === 'strike' || effect === 'thrust' || effect === 'sweep') return 'hitMelee'
  return 'hitRifle'
}

/** Pick the Rigby2D clip for a participant during structured combat playback. */
export function combatActorClip(
  action: PlayingCombatAction | null | undefined,
  phase: 'prepare' | 'impact' | null | undefined,
  fighterId: string,
  pet = false,
  weapon?: StudyWeapon
) {
  const attacking = action?.action.actor_id === fighterId
  if (pet) return attacking ? 'Fight_Attack' : 'Idle01'
  if (attacking && action) {
    if (action.running) return isMeleeEffect(action.action.effect) ? 'run' : 'idle'
    const { skill_icon: icon, effect } = action.action
    const strike = action.strike ?? 1
    // Incident rounds address their shared opponent as "threat".
    if (
      effect === 'punch' &&
      !action.action.skill &&
      !icon &&
      action.action.targets.some((target) => target.target_id === 'threat')
    )
      return 'kick'
    if (effect === 'punch' || icon === 'unarmed') return 'attack'
    if (effect === 'chop') return meleeAttackClip('Pickaxe', strike)
    if (effect === 'ripper') return meleeAttackClip('Knife', strike)
    if (weapon && isMeleeWeapon(weapon)) return meleeAttackClip(meleeFamilies[weapon], strike)
    if (icon === 'melee-edged') return meleeAttackClip('Sword', strike)
    if (icon === 'melee-pointed') return meleeAttackClip('Knife', strike)
    if (icon === 'melee-blunt') return meleeAttackClip('Bat', strike)
    if (effect === 'debris') return 'attackJunkJet'
    if (effect === 'gauss') return icon === 'gun-rifle' ? 'attackRifle' : 'attackGun'
    if (effect === 'railway') return 'attackRifle'
    if (effect === 'dart') return 'attackGun'
    if (effect === 'discharge') return 'attackInstitutePistol'
    if (effect === 'arc' || effect === 'missile') return 'attackMissile'
    if (icon === 'heavy-automatic') return effect === 'beam' ? 'attackGatlin' : 'attackMinigun'
    if (icon === 'heavy-flamer' || effect === 'flame') return 'attackFlamer'
    if (icon === 'heavy-explosive' || effect === 'blast') return 'attackMissile'
    if (icon === 'energy-pistol' || (!icon && effect === 'pulse')) return 'attackInstitutePistol'
    if (icon === 'energy-rifle' || (!icon && effect === 'beam')) return 'attackInstituteRifle'
    if (!icon && effect === 'burst') return 'attackRifle'
    if (!icon && effect === 'sweep') return meleeAttackClip('Sword', strike)
    if (!icon && effect === 'thrust') return meleeAttackClip('Pipe', strike)
    if (!icon && effect === 'strike') return meleeAttackClip('Bat', strike)
    return 'attack'
  }
  return targetClip(action, phase, fighterId) ?? 'idle'
}

export interface CreatureCombatOptions {
  dead?: boolean
  seed?: number
  facing?: 'left' | 'right'
  idle?: string
  /** Robots power down instead of using a biological death clip. */
  poweredOff?: boolean
}

/** Pick the Rigby2D clip for an extracted creature rig during combat playback. */
export function creatureCombatClip(
  key: CreatureRigKey | undefined,
  action: PlayingCombatAction | null | undefined,
  phase: 'prepare' | 'impact' | null | undefined,
  fighterId: string,
  options: CreatureCombatOptions = {}
): string {
  if (!key) return options.idle ?? 'idle'
  if (options.poweredOff)
    return creatureRoutineClip(key, 'turnOff') ?? creatureDeathClip(key, options.seed) ?? 'hit'
  if (options.dead) return creatureDeathClip(key, options.seed) ?? 'hit'
  const attacking = action?.action.actor_id === fighterId
  if (attacking && action) {
    if (action.running) {
      const move = options.facing
        ? creatureRoutineClip(key, options.facing === 'left' ? 'goLeft' : 'goRight')
        : undefined
      return move ?? 'run'
    }
    if (action.action.skill)
      return creatureSpecialClip(key) ?? creatureAttackClip(key, action.strike) ?? 'attack'
    return creatureAttackClip(key, action.strike) ?? 'attack'
  }
  if (
    action &&
    phase === 'impact' &&
    action.action.targets.some((target) => target.target_id === fighterId)
  )
    return creatureHitClip(key, action.strike) ?? 'hit'
  return options.idle ?? 'idle'
}

/** Pick a raider rig clip from its carried weapon and the current combat beat. */
export function raiderCombatClip(
  action: PlayingCombatAction | null | undefined,
  phase: 'prepare' | 'impact' | null | undefined,
  fighterId: string,
  weapon: (typeof RAIDER_WEAPONS)[keyof typeof RAIDER_WEAPONS] | 'pistol' | 'melee' | null,
  special = false
) {
  if (special) return 'special'
  const attacking = action?.action.actor_id === fighterId
  const family = weapon && isMeleeWeapon(weapon) ? meleeFamilies[weapon] : null
  if (attacking) {
    if (action?.running) return 'run'
    if (family) return meleeAttackClip(family, action?.strike ?? 1)
    return weapon === 'pistol' || weapon === 'institutePistol'
      ? 'attackGun'
      : weapon === 'rifle' || weapon === 'shotgun' || weapon === 'laserRifle'
        ? 'attackRifle'
        : 'attack'
  }
  return targetClip(action, phase, fighterId, weapon) ?? (family ? `idle${family}` : 'idle')
}
