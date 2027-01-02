/**
 * Sound asset manifest — the single map from sound key to asset URL.
 *
 * Files are served statically from `frontend/public/audio/` (URLs start with
 * `/audio/`). The source library lives in the git-ignored `/assets/audio/` —
 * curated copies land in `public/audio/` with clean names. A key whose file is
 * missing fails silently at play time, so the manifest can list sounds before
 * the assets are copied.
 */
export const SOUND_MANIFEST = {
  notification: '/audio/ui/notification.wav',
  objectiveClaim: '/audio/ui/objective-claim.wav',
  levelUp: '/audio/ui/level-up.wav',
  trainingComplete: '/audio/ui/training-complete.wav',
  radioRecruit: '/audio/ui/radio-recruit.wav',
  // Curated from the library: an air-raid style invasion siren, looped while an
  // incident is active (was a gentle synthesized two-note ping).
  alarm: '/audio/ui/incident-alarm.wav',
  success: '/audio/ui/success.wav',
  resourceCollected: '/audio/ui/exploration-loot.mp3',
  // Source Nuka Rush stingers; room rush picks crafting/training variants.
  rushNuka: '/audio/music/rush-nuka.mp3',
  rushNukaCrafting: '/audio/music/rush-nuka-crafting.mp3',
  rushNukaTraining: '/audio/music/rush-nuka-training.mp3',
  rushGo: '/audio/ui/rush-go.mp3',
  rushSuccess: '/audio/ui/success.wav',
  rushFail: '/audio/ui/rush-fail.wav',
  select: '/audio/ui/select.wav',
  tabSwitch: '/audio/ui/tab-switch.wav',
  upgrade: '/audio/ui/upgrade.wav',
  cardDrop: '/audio/ui/card-drop.wav',
  modalOpen: '/audio/ui/modal-open.wav',
  typeKey: '/audio/ui/typewriter-key.mp3',
  messageReceive: '/audio/ui/message-receive.wav',
  lunchboxOpen: '/audio/ui/lunchbox-open.wav',
  cardWeapon: '/audio/ui/card-weapon.wav',
  cardOutfit: '/audio/ui/card-outfit.wav',
  cardCommon: '/audio/ui/card-common.mp3',
  cardRare: '/audio/ui/card-rare.mp3',
  cardLegendary: '/audio/ui/card-legendary.mp3',
  craftStart: '/audio/ui/craft-start.wav',
  vaultBuild: '/audio/ui/vault-build.wav',
  incidentRaider: '/audio/ui/incident-raider.wav',
  incidentRadroach: '/audio/ui/incident-radroach.wav',
  incidentMolerat: '/audio/ui/incident-molerat.wav',
  incidentFeralGhoul: '/audio/ui/incident-feral-ghoul.wav',
  incidentRadscorpion: '/audio/ui/incident-radscorpion.wav',
  incidentDeathclaw: '/audio/ui/incident-deathclaw.wav',
  incidentFire: '/audio/ui/incident-fire.wav',
  incidentDefeat: '/audio/ui/incident-defeat.wav',
  incidentHit: '/audio/ui/incident-hit.wav',
  // The arena's combat fanfare doubles as the incident win cue; both are fights
  // the dwellers finish, and the ui-bus chime was too quiet under the alarm loop.
  incidentVictory: '/audio/ui/arena-finish.mp3',
  // Curated from the source library's combat/critical interface cues.
  arenaCountdown: '/audio/ui/arena-countdown.mp3',
  arenaStart: '/audio/ui/arena-start.mp3',
  arenaReady: '/audio/ui/arena-ready.mp3',
  arenaSkill: '/audio/ui/arena-skill.mp3',
  arenaFinish: '/audio/ui/arena-finish.mp3',
  // Source weapon/impact cues from the APK's Weapons bank, one per combat effect.
  combatPunch: '/audio/ui/combat-punch.wav',
  combatGun: '/audio/ui/combat-gun-shot.wav',
  combatBurst: '/audio/ui/combat-gun-burst.wav',
  combatLaser: '/audio/ui/combat-laser-beam.wav',
  combatPlasma: '/audio/ui/combat-plasma-shot.wav',
  combatFlamer: '/audio/ui/combat-flamer-shot.wav',
  combatExplosion: '/audio/ui/combat-explosion.wav',
  combatJunkJet: '/audio/ui/combat-junkjet-shot.wav',
  // Weapon-specific attack cues picked from the equipped weapon; the effect
  // cues above stay as the fallback for actors without a catalog weapon.
  combatPistol: '/audio/sfx/combat-pistol.wav',
  combatRifle: '/audio/sfx/combat-rifle.wav',
  combatShotgun: '/audio/sfx/combat-shotgun.wav',
  combatSniper: '/audio/sfx/combat-sniper.wav',
  combatLaserPistol: '/audio/sfx/combat-laser-pistol.wav',
  combatMinigun: '/audio/sfx/combat-minigun.wav',
  combatGatling: '/audio/sfx/combat-gatling.wav',
  combatKnife: '/audio/sfx/combat-knife.wav',
  combatBat: '/audio/sfx/combat-bat.wav',
  combatPickaxe: '/audio/sfx/combat-pickaxe.wav',
  combatPipe: '/audio/sfx/combat-pipe.wav',
  combatStick: '/audio/sfx/combat-stick.wav',
  combatSwing: '/audio/sfx/combat-swing.wav',
  // Species attack cues from the APK's Deathclaw, Ghoul, Mole Rat, Radroach,
  // Radscorpion and Mr. Handy banks; unsupported robots keep the effect cue.
  creatureDeathclaw: '/audio/sfx/creature-deathclaw.wav',
  creatureFeralGhoul: '/audio/sfx/creature-feral-ghoul.wav',
  creatureMoleRat: '/audio/sfx/creature-mole-rat.wav',
  creatureRadscorpion: '/audio/sfx/creature-radscorpion.wav',
  creatureRadroach: '/audio/sfx/creature-radroach.wav',
  creatureMrHandy: '/audio/sfx/creature-mr-handy.wav',
  // Room-work cues fired from the source AnimationController event times.
  workHammer: '/audio/sfx/work-hammer.mp3',
  workSitHammer: '/audio/sfx/work-sit-hammer.mp3',
  workComputer: '/audio/sfx/work-computer.mp3',
  workComputerWoman: '/audio/sfx/work-computer-woman.mp3',
  workInventory: '/audio/sfx/work-inventory.mp3',
  workSitWriting: '/audio/sfx/work-sit-writing.mp3',
  workButtons: '/audio/sfx/work-buttons.mp3',
  workCards: '/audio/sfx/work-cards.mp3',
  workCleaning: '/audio/sfx/work-cleaning.mp3',
  workChecking: '/audio/sfx/work-checking.mp3',
  workDrinking: '/audio/sfx/work-drinking.mp3',
  workSitDrinking: '/audio/sfx/work-sit-drinking.mp3',
  workWater: '/audio/sfx/work-water.mp3',
  workHarvest: '/audio/sfx/work-harvest.mp3',
  workChemistry: '/audio/sfx/work-chemistry.mp3',
  workBartender: '/audio/sfx/work-bartender.mp3',
  workButcher: '/audio/sfx/work-butcher.mp3',
  workLever: '/audio/sfx/work-lever.mp3',
  workHandle: '/audio/sfx/work-handle.mp3',
  workPipes: '/audio/sfx/work-pipes.mp3',
  workHatch: '/audio/sfx/work-hatch.mp3',
  workTreadmill: '/audio/sfx/work-treadmill.mp3',
  workHammerCurls: '/audio/sfx/work-hammer-curls.mp3',
  workSitUps: '/audio/sfx/work-sit-ups.mp3',
  workLegPress: '/audio/sfx/work-leg-press.mp3',
  workBoxing: '/audio/sfx/work-boxing.mp3',
  workBaseball: '/audio/sfx/work-baseball.mp3',
  workBicycle: '/audio/sfx/work-bicycle.mp3',
  workBowling: '/audio/sfx/work-bowling.mp3',
  workPinball: '/audio/sfx/work-pinball.mp3',
  workPingPong: '/audio/sfx/work-ping-pong.mp3',
  workPool: '/audio/sfx/work-pool.mp3',
  workRope: '/audio/sfx/work-rope.mp3',
  workEasel: '/audio/sfx/work-easel.mp3',
  workTailoring: '/audio/sfx/work-tailoring.mp3',
  workBuildGun: '/audio/sfx/work-build-gun.mp3',
  workBuildParts: '/audio/sfx/work-build-parts.mp3',
  workGymBar: '/audio/sfx/work-gym-bar.mp3',
  workGunShot: '/audio/sfx/work-gunshot.mp3',
  workMachinery: '/audio/sfx/work-machinery.mp3',
  explorationLoot: '/audio/ui/exploration-loot.mp3',
  explorationComplete: '/audio/ui/exploration-complete.mp3',
  trainingStart: '/audio/ui/training-start.mp3',
  craftComplete: '/audio/ui/craft-complete.mp3',
  recipeUnlocked: '/audio/ui/recipe-unlocked.mp3',
  relationshipFormed: '/audio/ui/relationship-formed.mp3',
  pregnancyDetected: '/audio/ui/pregnancy-detected.mp3',
  babyBorn: '/audio/ui/baby-born.mp3',
  arenaMorale: '/audio/ui/arena-morale.mp3',
  dwellerInjured: '/audio/ui/dweller-injured.mp3',
  dwellerDied: '/audio/ui/dweller-died.mp3',
  dwellerExit: '/audio/ui/dweller-exit.mp3',
  hazardTeamJoined: '/audio/ui/hazard-team-joined.mp3',
  resourceLow: '/audio/ui/resource-low.mp3',
  resourceCritical: '/audio/ui/resource-critical.mp3',
  powerOutage: '/audio/ui/power-outage.mp3',
  // The source library's 4 s quest-complete fanfare (MU_Quest_Complete).
  questComplete: '/audio/ui/quest-complete-fanfare.mp3',
  // Source quest discovery/failure stingers used by the notification bell.
  questDiscover: '/audio/ui/quest-discover.mp3',
  questFailure: '/audio/ui/quest-failure.mp3',
  objectiveReady: '/audio/ui/objective-complete.mp3',
  objectivesRefreshed: '/audio/ui/objectives-refreshed.mp3',
  mapRegistrationFailed: '/audio/ui/map-registration-failed.mp3',
  locationCleared: '/audio/ui/location-cleared.mp3',
  locationReady: '/audio/ui/location-ready.mp3',
  // Curated interface-bank cues for workshop, storage, quest-start and carrier moments.
  craftStartWeapon: '/audio/ui/craft-start-weapon.wav',
  craftStartOutfit: '/audio/ui/craft-start-outfit.wav',
  craftStartTheme: '/audio/ui/craft-start-theme.wav',
  craftCancel: '/audio/ui/craft-cancel.wav',
  inventoryConfirm: '/audio/ui/inventory-confirm.wav',
  inventorySellAll: '/audio/ui/inventory-sell-all.wav',
  inventoryCancel: '/audio/ui/inventory-cancel.wav',
  objectiveCollect: '/audio/ui/objective-collect.wav',
  questStart: '/audio/ui/quest-start.mp3',
  // Dungeon room, dialogue, objective and loot cues from the APK interface bank:
  // Quest_RoomSelection, Quest_Dialogue_Event, Quest_Dialogue_Choice,
  // Quest_Objective_Update and Quest_Loot_Vfx (trailing silence trimmed).
  questRoomSelect: '/audio/ui/quest-room-select.mp3',
  questDialogue: '/audio/ui/quest-dialogue.mp3',
  questDialogueChoice: '/audio/ui/quest-dialogue-choice.mp3',
  questObjectiveUpdate: '/audio/ui/quest-objective-update.mp3',
  questLoot: '/audio/ui/quest-loot.mp3',
  // Curated interface cues for healing, revival, barbershop, room work and map discovery.
  // Sources: Stimpack_Icon_Quick, Radaway_Icon_Quick, Revive (leading silence trimmed),
  // General_BarbershopMenu_Confirm_01, DestroyRoom, Merge_Room and VaultBoyPopup_Unlock.
  medicalStimpack: '/audio/ui/medical-stimpack.mp3',
  medicalRadaway: '/audio/ui/medical-radaway.mp3',
  dwellerRevive: '/audio/ui/dweller-revive.mp3',
  barbershopConfirm: '/audio/ui/barbershop-confirm.mp3',
  roomDestroy: '/audio/ui/room-destroy.mp3',
  roomMerge: '/audio/ui/room-merge.mp3',
  mapDiscovery: '/audio/ui/map-discovery.mp3',
  petCarrierCat: '/audio/ui/pet-carrier-cat.mp3',
  petCarrierDog: '/audio/ui/pet-carrier-dog.mp3',
  petCarrierMacaw: '/audio/ui/pet-carrier-macaw.mp3',
  petCarrierGeneric: '/audio/ui/pet-carrier-generic.mp3',
} as const

export type SoundKey = keyof typeof SOUND_MANIFEST

const CRAFT_START_SOUNDS: Record<string, SoundKey> = {
  weapon: 'craftStartWeapon',
  outfit: 'craftStartOutfit',
  theme: 'craftStartTheme',
}

/** Pick the interface-bank crafting cue for the workshop type. */
export function craftStartSound(itemType?: string | null): SoundKey {
  return CRAFT_START_SOUNDS[itemType?.trim().toLowerCase() ?? ''] ?? 'craftStart'
}

/** Pick the carrier cue for an opened pet species. */
export function petCarrierSound(species?: string | null): SoundKey {
  switch (species) {
    case 'cat':
      return 'petCarrierCat'
    case 'dog':
      return 'petCarrierDog'
    case 'macaw':
      return 'petCarrierMacaw'
    default:
      return 'petCarrierGeneric'
  }
}

/**
 * Music playlists, keyed for `audioManager.playLoop`. Entries cycle in order —
 * the next track crossfades in as one ends, wrapping after the last entry.
 */
export const MUSIC_MANIFEST = {
  vaultAmbient: [
    // Entries 1-4 are the original curated tracks. Cafeteria, vault-theme and
    // living-quarters loops alternate from there without neighbouring repeats;
    // the two holiday variants close the list. Main-menu themes live in `mainMenu`.
    '/audio/music/vault-ambient-1.mp3',
    '/audio/music/vault-ambient-2.mp3',
    '/audio/music/vault-ambient-3.mp3',
    '/audio/music/vault-ambient-4.mp3',
    '/audio/music/vault-ambient-5.mp3', // 382. MU LivingQuarters Railroad 02.mp3
    '/audio/music/vault-ambient-6.mp3', // 342. MU Cafeteria BoS 02.mp3
    '/audio/music/vault-ambient-7.mp3', // 425. MUS Vault Clari02.mp3
    '/audio/music/vault-ambient-8.mp3', // 376. MU LivingQuarters BoS 02.mp3
    '/audio/music/vault-ambient-9.mp3', // 345. MU Cafeteria Institute 03.mp3
    '/audio/music/vault-ambient-10.mp3', // 422. MUS Vault101 03.mp3
    '/audio/music/vault-ambient-11.mp3', // 378. MU LivingQuarters Institute 03.mp3
    '/audio/music/vault-ambient-12.mp3', // 347. MU Cafeteria Minutemen 02.mp3
    '/audio/music/vault-ambient-13.mp3', // 426. MUS Vault Clari03.mp3
    '/audio/music/vault-ambient-14.mp3', // 380. MU LivingQuarters Minutemen 02.mp3
    '/audio/music/vault-ambient-15.mp3', // 350. MU Cafeteria Railroad 02.mp3
    '/audio/music/vault-ambient-17.mp3', // 354. MU Cafeteria Xmas Jingle Bells.mp3
    '/audio/music/vault-ambient-18.mp3', // 388. MU LivingRoom Xmas SilentNight.mp3
  ],
  // The four source main-menu themes (MU_MainMenu and MU_MainMenu_01..03).
  mainMenu: [
    '/audio/music/main-menu-1.mp3',
    '/audio/music/main-menu-2.mp3',
    '/audio/music/main-menu-3.mp3',
    '/audio/music/main-menu-4.mp3',
  ],
  exploration: [
    '/audio/music/exploration-1.mp3', // 371. MU Explo Standard.mp3
    '/audio/music/exploration-2.mp3',
    '/audio/music/exploration-3.mp3',
    '/audio/music/exploration-4.mp3',
  ],
  // Site-specific exploration tracks from the source MU_Explo_* set.
  explorationRedRocket: ['/audio/music/exploration-red-rocket.mp3'], // 370. MU Explo RedRocket.mp3
  explorationSuperDuperMart: ['/audio/music/exploration-super-duper-mart.mp3'], // 372. MU Explo SuperDuperMarket.mp3
  explorationCave: ['/audio/music/exploration-2.mp3'], // 367. MU Explo Cave.mp3
  explorationIndustrial: ['/audio/music/exploration-industrial.mp3'], // 368. MU Explo Industrial.mp3
  explorationAbandonedHouse: ['/audio/music/exploration-3.mp3'], // 366. MU Explo AbandonedHouse.mp3
  explorationOtherVault: ['/audio/music/exploration-4.mp3'], // 369. MU Explo OtherVault.mp3
  // Quest combat music (398-402. MU Quest Combat 01-05), 15-34 s loops.
  explorationCombat: [
    '/audio/music/exploration-combat-1.mp3',
    '/audio/music/exploration-combat-2.mp3',
    '/audio/music/exploration-combat-3.mp3',
    '/audio/music/exploration-combat-4.mp3',
    '/audio/music/exploration-combat-5.mp3',
  ],
  // Source S.P.E.C.I.A.L. report loops (MU_ObjectivesReport 01-02) for the Objectives view.
  objectives: ['/audio/music/objectives-report-1.mp3', '/audio/music/objectives-report-2.mp3'],
  // Source radio-station loops (MU_RadioStation 01-02) for the Radio Studio room.
  radio: ['/audio/music/radio-station-1.mp3', '/audio/music/radio-station-2.mp3'],
} as const

export type MusicKey = keyof typeof MUSIC_MANIFEST

/** Pick the source Nuka Rush theme for a room category. */
export function rushMusicForRoomCategory(category?: string | null): SoundKey {
  switch (category?.trim().toLowerCase()) {
    case 'crafting':
      return 'rushNukaCrafting'
    case 'training':
      return 'rushNukaTraining'
    default:
      return 'rushNuka'
  }
}

/**
 * Pick the exploration playlist for an expedition scene. Scenes the source set
 * has no track for share the standard exploration rotation.
 */
export function explorationMusicForScene(sceneId?: string | null): MusicKey {
  switch (sceneId) {
    case 'red_rocket':
      return 'explorationRedRocket'
    case 'supermarket_interior':
      return 'explorationSuperDuperMart'
    case 'gloomwater_bog':
    case 'gloomwater_bog_night':
      return 'explorationCave'
    case 'subway_station':
    case 'outskirts_interchange':
    case 'raider_tollbooth':
      return 'explorationIndustrial'
    case 'campsite':
      return 'explorationAbandonedHouse'
    case 'arctic_research_station':
      return 'explorationOtherVault'
    default:
      return 'exploration'
  }
}

/**
 * Exploration and quest scene beds from the APK ambience bank.
 * `wasteland` is the default travel bed and `quest_dungeon` covers quest
 * dungeon rooms (which carry no scene id).
 */
export const SCENE_AMBIENCE = {
  wasteland: '/audio/ambience/scenes/wasteland.mp3',
  desert_highway: '/audio/ambience/scenes/wasteland-day.mp3',
  supermarket_interior: '/audio/ambience/scenes/standard-interior.mp3',
  subway_station: '/audio/ambience/scenes/industrial.mp3',
  amusement_park: '/audio/ambience/scenes/wasteland-night.mp3',
  arctic_research_station: '/audio/ambience/scenes/other-vault.mp3',
  gloomwater_bog: '/audio/ambience/scenes/cave.mp3',
  gloomwater_bog_night: '/audio/ambience/scenes/cave-night.mp3',
  outskirts_interchange: '/audio/ambience/scenes/wasteland-morning.mp3',
  red_rocket: '/audio/ambience/scenes/wasteland-day.mp3',
  raider_tollbooth: '/audio/ambience/scenes/wasteland-dusk.mp3',
  campsite: '/audio/ambience/scenes/wasteland-dusk.mp3',
  // Dungeon beds from the APK ambience bank: Quest_Elevator_RoomTone,
  // Standard_RoomTone_01, Industrial_RoomTone_02, Cave_Room_Tone_02 and the
  // existing steady other-vault bed for vault-themed quests.
  quest_dungeon: '/audio/ambience/scenes/quest-elevator.mp3',
  quest_standard: '/audio/ambience/scenes/quest-standard.mp3',
  quest_industrial: '/audio/ambience/scenes/quest-industrial.mp3',
  quest_cave: '/audio/ambience/scenes/quest-cave.mp3',
  quest_vault: '/audio/ambience/scenes/other-vault.mp3',
} as const

/** Pick the scene bed for an expedition scene, or the default travel bed when none is set. */
export function getSceneAmbienceKey(sceneId?: string | null): AmbienceKey | undefined {
  const key = sceneId?.trim().toLowerCase()
  if (!key) return 'wasteland'
  return key in SCENE_AMBIENCE ? (key as keyof typeof SCENE_AMBIENCE) : undefined
}

/** Dungeon quest titles mapped to their authored location ambience bed. */
const QUEST_DUNGEON_AMBIENCE: Record<string, AmbienceKey> = {
  'wonders of science': 'quest_standard',
  'wonders of nature': 'quest_cave',
  'wonders of technology': 'quest_industrial',
  "can't stop the signal": 'quest_industrial',
  'the de-buggers': 'quest_vault',
  'vault 789': 'quest_vault',
}

/** Pick the quest dungeon ambience bed, falling back to the elevator bed for other quests. */
export function getQuestDungeonAmbience(questTitle?: string | null): AmbienceKey {
  const key = questTitle?.trim().toLowerCase() ?? ''
  return QUEST_DUNGEON_AMBIENCE[key] ?? 'quest_dungeon'
}

/**
 * Room-category ambience loops, keyed by the room's lowercased category.
 * The fallback for rooms that have no per-room loop of their own.
 */
export const AMBIENCE_MANIFEST = {
  production: '/audio/ambience/production.wav',
  crafting: '/audio/ambience/crafting.wav',
  capacity: '/audio/ambience/capacity.wav',
  training: '/audio/ambience/training.wav',
} as const

/**
 * Per-room ambience loops, keyed by the room's lowercased name. A key must match
 * the room name modulo case, or the lookup misses and the room falls back to its category.
 */
export const ROOM_AMBIENCE_MANIFEST = {
  'living room': '/audio/ambience/living-room.mp3',
  'storage room': '/audio/ambience/storage-room.mp3',
  'outfit workshop': '/audio/ambience/outfit-workshop.mp3',
  'weapon workshop': '/audio/ambience/weapon-workshop.mp3',
  barbershop: '/audio/ambience/barbershop.mp3',
  corridor: '/audio/ambience/elevator.mp3',
  elevator: '/audio/ambience/elevator.mp3',
  'vault door': '/audio/ambience/vault-door.mp3',
  diner: '/audio/ambience/diner.mp3',
  garden: '/audio/ambience/garden.mp3',
  medbay: '/audio/ambience/medbay.mp3',
  'nuclear reactor': '/audio/ambience/nuclear-reactor.mp3',
  'nuka-cola bottler': '/audio/ambience/nuka-cola-bottler.mp3',
  'power generator': '/audio/ambience/power-generator.mp3',
  'radio studio': '/audio/ambience/radio-studio.mp3',
  'science lab': '/audio/ambience/science-lab.mp3',
  'water treatment': '/audio/ambience/water-treatment.mp3',
  'water purification': '/audio/ambience/water-purification.mp3',
  "overseer's office": '/audio/ambience/overseers-office.mp3',
  'theme workshop': '/audio/ambience/theme-workshop.mp3',
  armory: '/audio/ambience/armory.mp3',
  'athletics room': '/audio/ambience/athletics-room.mp3',
  classroom: '/audio/ambience/classroom.mp3',
  'fitness room': '/audio/ambience/fitness-room.mp3',
  'game room': '/audio/ambience/game-room.mp3',
  lounge: '/audio/ambience/lounge.mp3',
  'weight room': '/audio/ambience/weight-room.mp3',
  arena: '/audio/ambience/arena.mp3',
  'response station': '/audio/ambience/response-station.mp3',
} as const

/** Curated themed-room loops. Party and Thanksgiving intentionally fall back
 * to the room's standard ambience until those themes have source audio. */
export const THEMED_ROOM_AMBIENCE = {
  'diner:brotherhood': '/audio/ambience/themed/diner-brotherhood.mp3',
  'diner:halloween': '/audio/ambience/themed/diner-halloween.mp3',
  'diner:institute': '/audio/ambience/themed/diner-institute.mp3',
  'diner:minutemen': '/audio/ambience/themed/diner-minutemen.mp3',
  'diner:railroad': '/audio/ambience/themed/diner-railroad.mp3',
  'diner:xmas': '/audio/ambience/themed/diner-xmas.mp3',
  'living:brotherhood': '/audio/ambience/themed/living-brotherhood.mp3',
  'living:halloween': '/audio/ambience/themed/living-halloween.mp3',
  'living:institute': '/audio/ambience/themed/living-institute.mp3',
  'living:minutemen': '/audio/ambience/themed/living-minutemen.mp3',
  'living:railroad': '/audio/ambience/themed/living-railroad.mp3',
  'living:xmas': '/audio/ambience/themed/living-xmas.mp3',
} as const

export type AmbienceKey =
  | keyof typeof AMBIENCE_MANIFEST
  | keyof typeof ROOM_AMBIENCE_MANIFEST
  | keyof typeof THEMED_ROOM_AMBIENCE
  | keyof typeof SCENE_AMBIENCE

/** Whether an ambience key is a themed room loop, which doubles as the room's theme music. */
export function isThemedRoomKey(key: AmbienceKey): boolean {
  return key in THEMED_ROOM_AMBIENCE
}

/** Resolve an ambience key to its asset URL across every ambience map. */
export function getAmbienceSrc(key: AmbienceKey): string | undefined {
  if (key in THEMED_ROOM_AMBIENCE) {
    return THEMED_ROOM_AMBIENCE[key as keyof typeof THEMED_ROOM_AMBIENCE]
  }
  if (key in SCENE_AMBIENCE) {
    return SCENE_AMBIENCE[key as keyof typeof SCENE_AMBIENCE]
  }
  return key in ROOM_AMBIENCE_MANIFEST
    ? ROOM_AMBIENCE_MANIFEST[key as keyof typeof ROOM_AMBIENCE_MANIFEST]
    : AMBIENCE_MANIFEST[key as keyof typeof AMBIENCE_MANIFEST]
}

const THEMED_ROOM_PREFIX: Record<string, string> = {
  diner: 'diner',
  'living room': 'living',
}

/**
 * Pick the ambience key for a room: its own loop when the library has one,
 * otherwise the room's category loop.
 */
export function getRoomAmbienceKey(
  room:
    | { name?: string | null; category?: string | null; room_style?: string | null }
    | null
    | undefined
): AmbienceKey | undefined {
  const name = room?.name?.trim().toLowerCase()
  const style = room?.room_style?.trim().toLowerCase()
  if (name && style && style !== 'default') {
    const themedKey = `${THEMED_ROOM_PREFIX[name] ?? name}:${style}`
    if (themedKey in THEMED_ROOM_AMBIENCE) {
      return themedKey as keyof typeof THEMED_ROOM_AMBIENCE
    }
  }
  if (name && name in ROOM_AMBIENCE_MANIFEST) return name as AmbienceKey
  const category = room?.category?.trim().toLowerCase()
  return category && category in AMBIENCE_MANIFEST ? (category as AmbienceKey) : undefined
}
