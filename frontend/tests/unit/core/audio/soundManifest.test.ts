import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import {
  AMBIENCE_MANIFEST,
  ROOM_AMBIENCE_MANIFEST,
  SCENE_AMBIENCE,
  craftStartSound,
  explorationMusicForScene,
  getAmbienceSrc,
  getQuestDungeonAmbience,
  getRoomAmbienceKey,
  getSceneAmbienceKey,
  petCarrierSound,
  rushMusicForRoomCategory,
} from '@/core/audio/soundManifest'
import { WASTELAND_SCENES } from '@/modules/exploration/models/wastelandScenes'

describe('getRoomAmbienceKey', () => {
  it('prefers the per-room loop over the category loop', () => {
    expect(getRoomAmbienceKey({ name: 'Power Generator', category: 'PRODUCTION' })).toBe(
      'power generator'
    )
  })

  it('ignores case and surrounding whitespace', () => {
    expect(getRoomAmbienceKey({ name: '  Classroom  ', category: 'training' })).toBe('classroom')
  })

  it('falls back to the category loop for a room with no per-room loop', () => {
    expect(getRoomAmbienceKey({ name: 'Broom Closet', category: 'Training' })).toBe('training')
  })

  it('returns undefined when neither the room nor the category is mapped', () => {
    expect(getRoomAmbienceKey({ name: 'Broom Closet', category: 'storage' })).toBeUndefined()
  })

  it('returns undefined for a missing room', () => {
    expect(getRoomAmbienceKey(null)).toBeUndefined()
    expect(getRoomAmbienceKey(undefined)).toBeUndefined()
  })
})

describe('getAmbienceSrc', () => {
  it('resolves a per-room key', () => {
    expect(getAmbienceSrc('armory')).toBe('/audio/ambience/armory.mp3')
  })

  it('resolves a category key', () => {
    expect(getAmbienceSrc('training')).toBe(AMBIENCE_MANIFEST.training)
  })
})

it('gives every room in the backend catalog a per-room loop', () => {
  const catalogPath = resolve('..', 'backend', 'app', 'data', 'vault', 'rooms.json')
  expect(existsSync(catalogPath), `Missing room catalog: ${catalogPath}`).toBe(true)

  const rooms: { name: string; category: string }[] = JSON.parse(readFileSync(catalogPath, 'utf8'))
  const uncovered = rooms
    .filter((room) => !(room.name.trim().toLowerCase() in ROOM_AMBIENCE_MANIFEST))
    .map((room) => room.name)

  expect(uncovered).toEqual([])
  expect(Object.keys(ROOM_AMBIENCE_MANIFEST)).toHaveLength(rooms.length)
})

describe('explorationMusicForScene', () => {
  it('maps source scene families to their own exploration tracks', () => {
    expect(explorationMusicForScene('red_rocket')).toBe('explorationRedRocket')
    expect(explorationMusicForScene('supermarket_interior')).toBe('explorationSuperDuperMart')
    expect(explorationMusicForScene('gloomwater_bog')).toBe('explorationCave')
    expect(explorationMusicForScene('subway_station')).toBe('explorationIndustrial')
    expect(explorationMusicForScene('campsite')).toBe('explorationAbandonedHouse')
    expect(explorationMusicForScene('arctic_research_station')).toBe('explorationOtherVault')
  })

  it('falls back to the standard exploration rotation for other scenes', () => {
    expect(explorationMusicForScene('desert_highway')).toBe('exploration')
    expect(explorationMusicForScene(null)).toBe('exploration')
    expect(explorationMusicForScene(undefined)).toBe('exploration')
  })
})

describe('interface cue helpers', () => {
  it('maps workshop item types to their crafted-start cues', () => {
    expect(craftStartSound('weapon')).toBe('craftStartWeapon')
    expect(craftStartSound('Outfit')).toBe('craftStartOutfit')
    expect(craftStartSound('theme')).toBe('craftStartTheme')
    expect(craftStartSound('unknown')).toBe('craftStart')
    expect(craftStartSound(undefined)).toBe('craftStart')
  })

  it('maps opened carrier species to their species cue', () => {
    expect(petCarrierSound('cat')).toBe('petCarrierCat')
    expect(petCarrierSound('dog')).toBe('petCarrierDog')
    expect(petCarrierSound('macaw')).toBe('petCarrierMacaw')
    expect(petCarrierSound('drone')).toBe('petCarrierGeneric')
    expect(petCarrierSound(undefined)).toBe('petCarrierGeneric')
  })
})

describe('getSceneAmbienceKey', () => {
  it('gives every authored wasteland scene an ambience bed', () => {
    for (const sceneId of Object.keys(WASTELAND_SCENES)) {
      expect(getSceneAmbienceKey(sceneId)).toBe(sceneId)
      expect(SCENE_AMBIENCE[sceneId as keyof typeof SCENE_AMBIENCE]).toBeDefined()
    }
  })

  it('uses the travel bed when no scene is selected and silence for unknown ids', () => {
    expect(getSceneAmbienceKey(undefined)).toBe('wasteland')
    expect(getSceneAmbienceKey('')).toBe('wasteland')
    expect(getSceneAmbienceKey(' Red_Rocket ')).toBe('red_rocket')
    expect(getSceneAmbienceKey('unknown_scene')).toBeUndefined()
  })

  it('maps the quest dungeon bed and resolves scene urls', () => {
    expect(getSceneAmbienceKey('quest_dungeon')).toBe('quest_dungeon')
    expect(getAmbienceSrc('red_rocket')).toBe(SCENE_AMBIENCE.red_rocket)
    expect(getAmbienceSrc('quest_dungeon')).toBe(SCENE_AMBIENCE.quest_dungeon)
  })

  it('gives each authored quest dungeon its location ambience bed', () => {
    expect(getQuestDungeonAmbience('Wonders of Science')).toBe('quest_standard')
    expect(getQuestDungeonAmbience('Wonders of Nature')).toBe('quest_cave')
    expect(getQuestDungeonAmbience('Wonders of Technology')).toBe('quest_industrial')
    expect(getQuestDungeonAmbience("Can't Stop the Signal")).toBe('quest_industrial')
    expect(getQuestDungeonAmbience('The De-Buggers')).toBe('quest_vault')
    expect(getQuestDungeonAmbience('Vault 789')).toBe('quest_vault')
    expect(getQuestDungeonAmbience('Unknown quest')).toBe('quest_dungeon')
    expect(getQuestDungeonAmbience(undefined)).toBe('quest_dungeon')
    expect(getAmbienceSrc('quest_vault')).toBe('/audio/ambience/scenes/other-vault.mp3')
    for (const key of [
      'quest_standard',
      'quest_industrial',
      'quest_cave',
      'quest_vault',
    ] as const) {
      expect(existsSync(`public${getAmbienceSrc(key)}`)).toBe(true)
    }
  })

  it('gives every authored dungeon quest in the backend catalog a dedicated bed', () => {
    const path = resolve('..', 'backend', 'app', 'data', 'exploration', 'quest_dungeons.json')
    const titles = Object.keys(JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>)
    for (const title of titles) {
      expect(getQuestDungeonAmbience(title)).not.toBe('quest_dungeon')
    }
  })
})

describe('rushMusicForRoomCategory', () => {
  it('matches crafting and training rooms to their Nuka Rush variants', () => {
    expect(rushMusicForRoomCategory('CRAFTING')).toBe('rushNukaCrafting')
    expect(rushMusicForRoomCategory('training')).toBe('rushNukaTraining')
    expect(rushMusicForRoomCategory('PRODUCTION')).toBe('rushNuka')
    expect(rushMusicForRoomCategory(undefined)).toBe('rushNuka')
  })
})

it('ships the quest dungeon cue assets listed in the manifest', () => {
  for (const file of [
    '/audio/ui/quest-room-select.mp3',
    '/audio/ui/quest-dialogue.mp3',
    '/audio/ui/quest-dialogue-choice.mp3',
    '/audio/ui/quest-objective-update.mp3',
    '/audio/ui/quest-loot.mp3',
  ]) {
    expect(existsSync(`public${file}`)).toBe(true)
  }
})
