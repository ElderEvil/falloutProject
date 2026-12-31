import type { SourceEvent } from '@fallout/rigby2d/motion'
import type { SoundKey } from './soundManifest'

/**
 * Authored AnimationController audio events → curated sound keys.
 * Only work-room events are mapped here; combat surfaces own their weapon and
 * creature cues so rig playback never double-plays a strike.
 */
export const RIG_AUDIO_CUES = {
  AudioObjectEvent_DwellerHammerGeneric: 'workHammer',
  AudioObjectEvent_AN_WorkSitHammer: 'workSitHammer',
  AudioObjectEvent_AN_DwellerComputer: 'workComputer',
  AudioObjectEvent_AN_DwellerComputerWoman: 'workComputerWoman',
  AudioObjectEvent_AN_WritingInventory: 'workInventory',
  AudioObjectEvent_AN_SitWriting: 'workSitWriting',
  AudioObjectEvent_AN_WorkButton: 'workButtons',
  AudioObjectEvent_AN_WorkCards: 'workCards',
  AudioObjectEvent_AN_WorkCards_Woman: 'workCards',
  AudioObjectEvent_AN_DwellerCleaning: 'workCleaning',
  AudioObjectEvent_AN_DwellerChecking: 'workChecking',
  AudioObjectEvent_AN_WorkDrink: 'workDrinking',
  AudioObjectEvent_AN_SitDrinking: 'workSitDrinking',
  AudioObjectEvent_AN_WorkWater: 'workWater',
  AudioObjectEvent_AN_WorkHarvest: 'workHarvest',
  AudioObjectEvent_AN_WorkChemistry: 'workChemistry',
  AudioObjectEvent_AN_WorkBartender: 'workBartender',
  AudioObjectEvent_AN_ButcherChop: 'workButcher',
  AudioObjectEvent_AN_WorkLever: 'workLever',
  AudioObjectEvent_AN_WorkHandle: 'workHandle',
  AudioObjectEvent_AN_WorkPipes: 'workPipes',
  AudioObjectEvent_AN_WorkHatch: 'workHatch',
  AudioObjectEvent_AN_WorkTreadmill: 'workTreadmill',
  AudioObjectEvent_AN_WorkHammerCurls: 'workHammerCurls',
  AudioObjectEvent_AN_WorkSitUps: 'workSitUps',
  AudioObjectEvent_AN_WorkLegPress: 'workLegPress',
  AudioObjectEvent_AN_WorkBoxing: 'workBoxing',
  AudioObjectEvent_AN_WorkBaseball: 'workBaseball',
  AudioObjectEvent_AN_WorkBicycle: 'workBicycle',
  AudioObjectEvent_AN_Bowling: 'workBowling',
  AudioObjectEvent_AN_WorkPinBall: 'workPinball',
  AudioObjectEvent_AN_WorkPingPong: 'workPingPong',
  AudioObjectEvent_AN_WorkPool: 'workPool',
  AudioObjectEvent_AN_WorkRope: 'workRope',
  AudioObjectEvent_AN_WorkEasel: 'workEasel',
  AudioObjectEvent_AN_Crafting_Tailoring: 'workTailoring',
  AudioObjectEvent_AN_Crafting_BuildingGun: 'workBuildGun',
  AudioObjectEvent_AN_Crafting_BuildingParts: 'workBuildParts',
  AudioObjectEvent_AN_WorkGymBar: 'workGymBar',
  AudioObjectEvent_AN_DwellerGunShot: 'workGunShot',
  AudioObjectEvent_AM_ArmoryLathe02: 'workMachinery',
} as const satisfies Record<string, SoundKey>

const cueMap = new Map<string, SoundKey>(Object.entries(RIG_AUDIO_CUES))

export type RigAudioEvent = Pick<SourceEvent, 'objectRef'>

/** Resolve an authored animation audio event to its curated one-shot cue. */
export function rigCueSound(event: RigAudioEvent): SoundKey | undefined {
  return event.objectRef ? cueMap.get(event.objectRef) : undefined
}
