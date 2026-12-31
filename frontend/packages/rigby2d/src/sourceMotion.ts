import { firearms, meleeFamilies, isMeleeWeapon, type StudyWeapon } from './studyWeapons'
import clips from '../assets/legendary/clips.json'
import controllerData from '../assets/legendary/controllers.json'

export type SourceSex = 'm' | 'w'
export const specialistFamilies = [
  'Flamer',
  'BigGun',
  'Minigun',
  'Gatlin',
  'FatMan',
  'Missile',
  'JunkJet',
  'PlasmaThrower',
  'InstitutePistol',
  'InstituteRifle',
] as const
export type SpecialistFamily = (typeof specialistFamilies)[number]
type SpecialistAttack = `attack${SpecialistFamily}`
export type MeleeAttack = Exclude<
  Extract<SourceClip, `attack${string}`>,
  'attack' | 'attackGun' | 'attackRifle' | SpecialistAttack
>

export const reactions = [
  'hit',
  'hitGun',
  'hitRifle',
  'hitMelee',
  'hitCleaver',
  'hitBat',
  'hitPipe',
  'hitPickaxe',
  'hitKnife',
  'hitHydrant',
  'hitFatMan',
  'hitFlamer',
  'hitGatlin',
  'hitMinigun',
  'hitMissile',
  'hitInstitutePistol',
  'hitInstituteRifle',
  'hitJunkJet',
  'hitPlasmaThrower',
  'cower',
  'dead',
  'dead2',
  'dead3',
  'dead4',
] as const satisfies readonly SourceClip[]

export type SourceEvent = {
  function: string
  time: number
  type: string
  objectRef: string | null
  stringParam: string | null
  floatParam: number
  intParam: number
}

type ControllerState = {
  state: string
  clip: string
  transitionDuration: number
  wrapMode: string
  events: SourceEvent[]
}

type ControllerData = {
  durations: Record<SourceSex, Record<SourceClip, number>>
  controllers: Record<
    SourceSex,
    { prefabRoot: string; objectPathId: number; states: ControllerState[] }
  >
}

const controllers = controllerData as unknown as ControllerData
const banks = clips as unknown as Record<SourceSex, Record<SourceClip, number[][]>>

export const STATE_FOR_CLIP = {
  idle: 'Idle',
  walk: 'Walking',
  run: 'Running',
  attack: 'FightFist',
  attackGun: 'FightGun',
  attackRifle: 'FightRifle',
  idleGun: 'FightIdleGun',
  walkGun: 'FightWalkGun',
  idleRifle: 'FightIdleRifle',
  walkRifle: 'FightWalkRifle',
  runGun: 'FightRunningGun',
  runRifle: 'FightRunningRifle',
  dance: 'Dancing',
  sit: 'WorkingSit',
  work: 'WorkingHammering',
  hit: 'FistHit',
  talk: 'Talking',
  special: 'CombatSpecial',
  attackSword: 'FightMelee',
  attackSword2: 'FightMelee2',
  idleSword: 'FightIdleMelee',
  walkSword: 'FightWalkMelee',
  runSword: 'FightRunningMelee',
  attackCleaver: 'FightButcher',
  attackCleaver2: 'FightButcher2',
  idleCleaver: 'FightButcherIdle',
  walkCleaver: 'FightButcherWalk',
  runCleaver: 'FightButcherRun',
  attackBat: 'FightBaseball',
  attackBat2: 'FightBaseball2',
  idleBat: 'FightBaseballIdle',
  walkBat: 'FightBaseballWalk',
  runBat: 'FightBaseballRun',
  attackHydrant: 'FightFireHydrantBat',
  attackHydrant2: 'FightFireHydrantBat2',
  attackPipe: 'FightPoolCue',
  attackPipe2: 'FightPoolCue2',
  idlePipe: 'FightPoolCueIdle',
  walkPipe: 'FightPoolCueWalk',
  runPipe: 'FightPoolCueRun',
  attackPickaxe: 'FightPickAxe',
  attackPickaxe2: 'FightPickAxe2',
  attackKnife: 'FightKitchenKnife',
  attackKnife2: 'FightKitchenKnife2',
  hitGun: 'GunHit',
  hitRifle: 'RifleHit',
  hitMelee: 'MeleeHit',
  kick: 'FightNoWeapon',
  cower: 'CombatCowering',
  dead: 'Dead',
  dead2: 'Dead2',
  dead3: 'Dead3',
  dead4: 'Dead4',
  attackFlamer: 'FightFlamer',
  idleFlamer: 'FightIdleFlamer',
  runFlamer: 'FightRunningFlamer',
  walkFlamer: 'FightWalkFlamer',
  attackBigGun: 'FightBigGun',
  idleBigGun: 'FightIdleBigGun',
  runBigGun: 'FightRunningBigGun',
  attackMinigun: 'FightMinigun',
  idleMinigun: 'FightIdleMinigun',
  runMinigun: 'FightRunningMinigun',
  walkMinigun: 'FightWalkMinigun',
  attackGatlin: 'FightGatlin',
  idleGatlin: 'FightIdleGatlin',
  runGatlin: 'FightRunningGatlin',
  walkGatlin: 'FightWalkGatlin',
  attackFatMan: 'FightFatMan',
  idleFatMan: 'FightIdleFatMan',
  runFatMan: 'FightRunningFatMan',
  walkFatMan: 'FightWalkFatman',
  attackMissile: 'FightMissile',
  idleMissile: 'FightIdleMissile',
  runMissile: 'FightRunningMissile',
  walkMissile: 'FightWalkMissile',
  attackJunkJet: 'FightJunkJet',
  idleJunkJet: 'FightJunkJetIdle',
  runJunkJet: 'FightJunkJetRun',
  walkJunkJet: 'FightJunkJetWalk',
  attackPlasmaThrower: 'FightPlasmaThrower',
  idlePlasmaThrower: 'FightPlasmaThrowerIdle',
  runPlasmaThrower: 'FightPlasmaThrowerRun',
  walkPlasmaThrower: 'FightPlasmaThrowerWalk',
  attackInstitutePistol: 'FightInstitutePistol',
  idleInstitutePistol: 'FightInstitutePistolIdle',
  runInstitutePistol: 'FightInstitutePistolRun',
  walkInstitutePistol: 'FightInstitutePistolWalk',
  attackInstituteRifle: 'FightInstituteRifle',
  idleInstituteRifle: 'FightInstituteRifleIdle',
  runInstituteRifle: 'FightInstituteRifleRun',
  walkInstituteRifle: 'FightInstituteRifleWalk',
  challengeAgiIdle: 'ChallengeAgiIdle',
  challengeBarrels01: 'ChallengeBarrels01',
  challengeBarrels02: 'ChallengeBarrels02',
  challengeDodge: 'ChallengeDodge',
  challengeDucking: 'ChallengeDucking',
  challengeHacking: 'ChallengeHacking',
  challengeIdle: 'ChallengeIdle',
  challengeJump: 'ChallengeJump',
  challengePerception01: 'ChallengePerception01',
  challengePerception02: 'ChallengePerception02',
  challengePickAxe: 'ChallengePickAxe',
  challengeRocks: 'ChallengeRocks',
  deathWasteland: 'DeathWasteland',
  deathWastelandPose: 'DeathWastelandPose',
  hangLeft: 'HangLeft',
  hangMid: 'HangMid',
  hangRight: 'HangRight',
  idleEvict: 'IdleEvict',
  incidentChildRun: 'IncidentChildRun',
  incidentExtinguish: 'IncidentExtinguish',
  incidentPregnantRun: 'IncidentPregnantRun',
  incidentRun: 'IncidentRun',
  incidentSheathe: 'IncidentSheathe',
  incidentUnsheathe: 'IncidentUnsheathe',
  kiss: 'Kissing',
  levelUp: 'LevelUp01',
  levelUpSit: 'LevelUpSit',
  nukaRush: 'NukaQuantumRush',
  nukaRushFace: 'NukaQuantumRushFace',
  nukaRushSit: 'NukaQuantumRushSitting',
  runEvict: 'RunEvict',
  walkConcussed: 'WalkingDead2',
  walkCrippled: 'WalkingDead',
  walkEvict: 'WalkEvict',
  walkHappy: 'WalkingHappy',
  walkPoisoned: 'WalkingDead3',
  workBarberFace: 'WorkingFaceReconstructionIdle',
  workBarberFaceReaction: 'WorkingFaceReconstructionReaction',
  workBarberHaircut: 'WorkingHaircutIdle',
  workBarberHaircutReaction: 'WorkingHaircutReaction',
  workBartender: 'WorkingBartender',
  workBoxes: 'WorkingBoxes',
  workBuildingGun: 'BuildingGun',
  workButcher: 'WorkingButcher',
  workCards: 'WorkingCards',
  workChemistry: 'WorkingChemistry',
  workComputer: 'WorkingComputer',
  workFactoryHammer: 'WorkingFactoryHammering',
  workHarvest: 'WorkingHarvest',
  workInventory: 'WorkingInventory',
  workLever: 'WorkingLever',
  workMusic: 'WorkingMusic',
  workOutfitTailoring: 'WorkingOutfitFactoryTailoring',
  workPinball: 'WorkingPinball',
  workPool: 'WorkingPool',
  workSitWriting: 'WorkingSitWriting',
  workSleep: 'WorkingSleep',
  workTeaching: 'WorkingTeaching',
  workTreadmill: 'WorkingTreadmill',
  workWater: 'WorkingWater',
  workBar: 'WorkingBar',
  workBaseball: 'WorkingBaseball',
  workBicycle: 'WorkingBicycle',
  workBowling: 'WorkingBowling',
  workBoxing: 'WorkingBoxing',
  workBuildingParts: 'BuildingParts',
  workButtons: 'WorkingButtons',
  workChecking: 'WorkingChecking',
  workCleaning: 'WorkingCleaning',
  workDancing: 'WorkingDancing',
  workDesignMachine01: 'WorkingDesignMachine01',
  workDesignMachine02: 'WorkingDesignMachine02',
  workDesignMachine03: 'WorkingDesignMachine03',
  workDesignMachine03v2: 'WorkingDesignMachine03v2',
  workDrinking: 'WorkingDrinking',
  workDrunk: 'WorkingDrunk',
  workEasel: 'WorkingEasel',
  workEating: 'WorkingEating',
  workFactoryMend: 'WorkingFactoryMend',
  workGun: 'WorkingGun',
  workHammerCurls: 'WorkingHammerCurls',
  workHandle: 'WorkingHandle',
  workHatch: 'WorkingHatch',
  workLegMachine: 'WorkingLegMachine',
  workMachinery: 'WorkingMachinery',
  workPingPong: 'WorkingPingPong',
  workPipes: 'WorkingPipes',
  workPush: 'WorkingPush',
  workRope: 'WorkingRope',
  workSinging: 'WorkingSinging',
  workSitButtons: 'WorkingSitButtons',
  workSitDrinking: 'WorkingSitDrinking',
  workSitHammering: 'WorkingSitHammering',
  workSitUps: 'WorkingSitUps',
  workStair: 'WorkingStair',
  workWeaponMachinery: 'WorkingWeaponFactoryMachinery',
  workWeaponMachinery02: 'WorkingWeaponFactoryMachinery02',
  idlePickaxe: 'FightPickAxeIdle',
  walkPickaxe: 'FightPickAxeWalk',
  runPickaxe: 'FightPickAxeRun',
  idleKnife: 'FightKitchenKnifeIdle',
  walkKnife: 'FightKitchenKnifeWalk',
  runKnife: 'FightKitchenKnifeRun',
  idleHydrant: 'FightFireHydrantBatIdle',
  walkHydrant: 'FightFireHydrantBatWalk',
  runHydrant: 'FightFireHydrantBatRun',
  hitCleaver: 'FightButcherReaction',
  hitBat: 'FightBaseballReaction',
  hitPipe: 'FightPoolCueReaction',
  hitPickaxe: 'FightPickAxeReaction',
  hitKnife: 'FightKitchenKnifeReaction',
  hitHydrant: 'FightFireHydrantBatReaction',
  hitFatMan: 'FatmanHit',
  hitFlamer: 'FlamerHit',
  hitGatlin: 'GatlinHit',
  hitMinigun: 'MinigunHit',
  hitMissile: 'MissileHit',
  hitInstitutePistol: 'FightInstitutePistolReaction',
  hitInstituteRifle: 'FightInstituteRifleReaction',
  hitJunkJet: 'FightJunkJetReaction',
  hitPlasmaThrower: 'FightPlasmaThrowerReaction',
  attackCleaver3: 'FightButcher3',
  attackBat3: 'FightBaseball3',
  attackPipe3: 'FightPoolCue3',
  attackPickaxe3: 'FightPickAxe3',
  idleFist: 'FightIdleFist',
  idleNoWeapon: 'FightIdleNoWeapon',
  kickBigGun: 'FightKickBigGun',
  kickFatMan: 'FightKickFatMan',
  kickFlamer: 'FightKickFlamer',
  kickGatlin: 'FightKickGatlin',
  kickMinigun: 'FightKickMinigun',
  kickMissile: 'FightKickMissile',
  kickRifle: 'FightKickRifle',
  kickInstitutePistol: 'FightInstitutePistolKick',
  kickInstituteRifle: 'FightInstituteRifleKick',
  kickJunkJet: 'FightJunkJetKick',
  kickPlasmaThrower: 'FightPlasmaThrowerKick',
  workGeneral: 'Working',
  workChecking02: 'WorkingChecking02',
  workThings: 'WorkingThings',
  walkUnhappy: 'WalkingUnhappy',
  // Streamed clips from the separate Mysterious Stranger and Nuka truck driver
  // avatars; these stay lab/flavor clips rather than dweller controller states.
  mysteriousBar: 'MysteriousBar',
  mysteriousElevator: 'MysteriousElevator',
  mysteriousHidden: 'MysteriousHidden',
  mysteriousIdle: 'MysteriousIdle',
  mysteriousWalk: 'MysteriousWalk',
  mysteriousWall: 'MysteriousWall',
  mysteriousWin: 'MysteriousWin',
  nukaTruckComing: 'NukaTruckComing',
  nukaTruckIdle: 'NukaTruckIdle',
  nukaTruckLeaving: 'NukaTruckLeaving',
} as const

export const flavorClips = [
  'mysteriousBar',
  'mysteriousElevator',
  'mysteriousHidden',
  'mysteriousIdle',
  'mysteriousWalk',
  'mysteriousWall',
  'mysteriousWin',
  'nukaTruckComing',
  'nukaTruckIdle',
  'nukaTruckLeaving',
] as const satisfies readonly SourceClip[]

export type SourceClip = keyof typeof STATE_FOR_CLIP
export type EquipmentClip = SourceClip

export const isSourceClip = (clip: string): clip is SourceClip =>
  Object.hasOwn(STATE_FOR_CLIP, clip)
export const sourceClips = Object.keys(STATE_FOR_CLIP).filter(
  (clip): clip is SourceClip => Object.hasOwn(clips.m, clip) && Object.hasOwn(clips.w, clip)
)
export const standardClips: readonly SourceClip[] = [
  'idle',
  'walk',
  'run',
  'attack',
  'dance',
  'sit',
  'work',
  'hit',
  'talk',
]
export const workClips = sourceClips.filter((clip) => clip.startsWith('work'))
export const challengeClips = sourceClips.filter((clip) => clip.startsWith('challenge'))
export const isSpecialistClip = (clip: string) =>
  specialistFamilies.some((family) => clip.endsWith(family))
export const isSpecialistAttack = (clip: string): clip is SpecialistAttack =>
  clip.startsWith('attack') && isSpecialistClip(clip) && Object.hasOwn(STATE_FOR_CLIP, clip)
export const isMeleeAttack = (clip: string): clip is MeleeAttack =>
  Object.hasOwn(STATE_FOR_CLIP, clip) &&
  clip.startsWith('attack') &&
  !isSpecialistClip(clip) &&
  !['attack', 'attackGun', 'attackRifle'].includes(clip)
export const meleeAttacks = sourceClips.filter(isMeleeAttack)

export type KickClip = Extract<SourceClip, `kick${string}`>
export type WeaponKickClip = Exclude<KickClip, 'kick'>
export const isKickClip = (clip: string): clip is KickClip =>
  Object.hasOwn(STATE_FOR_CLIP, clip) && clip.startsWith('kick')
export const weaponKicks = sourceClips.filter(
  (clip): clip is WeaponKickClip => clip.startsWith('kick') && clip !== 'kick'
)
export const stateClips = sourceClips.filter(
  (clip) =>
    !standardClips.includes(clip) &&
    !clip.startsWith('attack') &&
    !clip.startsWith('kick') &&
    !clip.startsWith('work') &&
    !clip.startsWith('challenge') &&
    !(reactions as readonly string[]).includes(clip) &&
    !(flavorClips as readonly string[]).includes(clip)
)

/** Pick the authored reaction clip for the weapon family held by the target. */
export function meleeReactionClip(family: string): SourceClip {
  const candidate = `hit${family}`
  return Object.hasOwn(STATE_FOR_CLIP, candidate) ? (candidate as SourceClip) : 'hitMelee'
}

/** Rotate through the extracted attack variants for a melee weapon family. */
export function meleeAttackClip(family: string, strike = 1): SourceClip {
  const variants = [1, 2, 3]
    .map((index) => (index === 1 ? `attack${family}` : `attack${family}${index}`))
    .filter((clip): clip is SourceClip => Object.hasOwn(STATE_FOR_CLIP, clip))
  if (!variants.length) return 'attack'
  const turn = Math.max(1, Math.floor(strike)) - 1
  return variants[turn % variants.length]
}

/** Preserve a combo variant when an equipped weapon remaps the base attack. */
export function attackVariantClip(base: SourceClip, strike = 1): SourceClip {
  const turn = Math.max(1, Math.floor(strike))
  if (turn <= 1) return base
  const candidate = `${base}${turn}`
  return Object.hasOwn(STATE_FOR_CLIP, candidate) ? (candidate as SourceClip) : base
}

export function sourceRows(sex: SourceSex, clip: SourceClip) {
  return banks[sex][clip]
}

export function sourceDuration(sex: SourceSex, clip: SourceClip) {
  return controllers.durations[sex][clip]
}

export function equipmentClip(
  clip: EquipmentClip,
  selected: StudyWeapon,
  specialist?: SpecialistFamily | ''
): SourceClip {
  if (clip !== 'attack' && clip !== 'idle' && clip !== 'walk' && clip !== 'run') return clip
  if (specialist === 'BigGun') return clip === 'walk' ? 'walkRifle' : `${clip}BigGun`
  if (specialist) return `${clip}${specialist}`
  if (selected === 'none') return clip
  if (['laserPistol', 'institutePistol', 'alienBlaster'].includes(selected))
    return `${clip}InstitutePistol`
  if (selected === 'laserRifle') return `${clip}InstituteRifle`
  if (isMeleeWeapon(selected)) return `${clip}${meleeFamilies[selected]}`
  return firearms[selected].grip === 'pistol' ? `${clip}Gun` : `${clip}Rifle`
}

export function controllerState(sex: SourceSex, clip: SourceClip) {
  const state = STATE_FOR_CLIP[clip]
  return controllers.controllers[sex].states.find((entry) => entry.state === state)
}

export function sourceEvents(sex: SourceSex, clip: SourceClip) {
  return controllerState(sex, clip)?.events ?? []
}

/**
 * Authored events reached while a looping clip advances from `from` to `to`.
 * `includeStart` fires events at the clip's opening instant; later loop wraps
 * always include time zero so start-of-clip sounds repeat every cycle.
 */
export function sourceCuesBetween(
  sex: SourceSex,
  clip: SourceClip,
  from: number,
  to: number,
  duration: number,
  includeStart = false
): SourceEvent[] {
  if (duration <= 0 || to <= from) return []
  const events = sourceEvents(sex, clip)
  if (!events.length) return []
  const cues: SourceEvent[] = []
  const firstCycle = Math.floor(from / duration)
  const lastCycle = Math.floor(to / duration)
  for (let cycle = firstCycle; cycle <= lastCycle; cycle += 1) {
    const start = cycle === firstCycle ? from - cycle * duration : 0
    const end = cycle === lastCycle ? to - cycle * duration : duration
    const include = (cycle === firstCycle && includeStart) || cycle > firstCycle
    for (const event of events) {
      if ((include ? event.time >= start : event.time > start) && event.time <= end)
        cues.push(event)
    }
  }
  return cues
}

// Both second swings start with a backward roll. In combat, play only the
// planted swing so the attacker stays in reach when the hit lands.
export const swingStart = (clip: string) =>
  clip === 'attackCleaver2' || clip === 'attackKnife2' ? 47 / 30 : 0

export function meleeContact(sex: SourceSex, clip: MeleeAttack | KickClip) {
  // Controller events can fire during windup (or be absent on the female
  // pool cue). Sample the forward wrist pose on the 30 fps source timeline.
  if (clip === 'kick') return (sex === 'w' ? 14 : 11.4) / 30
  if (clip.startsWith('kick')) {
    return (
      sourceEvents(sex, clip).find((event) => event.function === 'OnMeleeAnimationEvent')?.time ??
      sourceDuration(sex, clip) / 2
    )
  }
  if (clip === 'attackBat') return 17.75 / 30
  if (clip === 'attackCleaver') return 18.7 / 30
  if (swingStart(clip)) return 59 / 30
  if (clip === 'attackSword' && sex === 'w') return 19 / 30
  if (clip === 'attackPipe') return 12 / 30
  return (
    sourceEvents(sex, clip).find((event) => event.function === 'OnWeaponShootAnimationEvent')
      ?.time ?? sourceDuration(sex, clip) / 2
  )
}

// One short combat beat only covers the initial volley. Later frames include
// long reloads and an off-centre roll on the Institute rifle.
export const volleyFrames = 21

export function specialistContact(sex: SourceSex, clip: SpecialistAttack) {
  return (
    sourceEvents(sex, clip).find((event) =>
      [
        'OnWeaponShootAnimationEvent',
        'OnWeaponMissileEvent',
        'OnJunkJetShootAnimationEvent',
      ].includes(event.function)
    )?.time ?? sourceDuration(sex, clip) / 2
  )
}

const clamp01 = (value: number) => Math.max(0, Math.min(1, value))
const smoothstep = (t: number) => {
  const x = clamp01(t)
  return x * x * (3 - 2 * x)
}

/**
 * The third Fight_Punch hit swings the far arm overhead in the source clip.
 * On the fixed three-quarter card rigs that arm is drawn in front of the face,
 * so fold the overhead raise into a straight third punch while keeping the
 * source timing and the rest of the clip untouched.
 */
export function flattenAttackOverhead(frames: number[][]): number[][] {
  const rows = frames.map((row) => row.slice())
  const count = rows.length
  const start = 0.42
  const rise = 0.08
  const hold = 0.68
  const end = 0.93
  const guardArm = rows[Math.min(count - 1, Math.round(end * count))][12]
  const guardFore = rows[Math.min(count - 1, Math.round(end * count))][13]
  for (let i = 0; i < count; i++) {
    const phase = i / count
    if (phase < start || phase > end) continue
    const row = rows[i]
    if (phase < start + rise) {
      const t = smoothstep((phase - start) / rise)
      row[12] = row[12] + (90 - row[12]) * t
      row[13] = row[13] + (93 - row[13]) * t
    } else if (phase <= hold) {
      const t = smoothstep((phase - start - rise) / (hold - start - rise))
      row[12] = 90 + 2 * t
      row[13] = 93 + 3 * t
    } else {
      const t = smoothstep((phase - hold) / (end - hold))
      row[12] = row[12] + (guardArm - row[12]) * t
      row[13] = 96 + (guardFore - 96) * Math.pow(t, 2.4)
    }
  }
  return rows
}
