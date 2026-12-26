import type { VaultQuest } from './quest'
import placeIndex from './questPlacePlates.json'

/** The six original APK quest-place plates, in their explicit source order. */
export type QuestPlaceId =
  | 'red-rocket'
  | 'robco'
  | 'bos'
  | 'abandoned-house'
  | 'marketplace'
  | 'vault'

export interface QuestPlacePlate {
  id: QuestPlaceId
  label: string
  alt: string
  sourceTexture: string
  image: string
  width: number
  height: number
}

type PlaceIndex = { source: string; places: Record<QuestPlaceId, QuestPlacePlate> }

export const QUEST_PLACE_PLATES = (placeIndex as PlaceIndex).places

// Chains whose every step happens in one place. A step entry below always wins over this table.
const CHAIN_PLACE: Record<string, QuestPlaceId> = {
  vault_tec_training: 'vault',
}

// Where each quest step happens, keyed by "chain_id:chain_order". Map a step only when its
// text names one of the six places; a faction being involved does not count.
const STEP_PLACE: Record<string, QuestPlaceId> = {
  'journey_to_vaultopolis:1': 'vault',
  'journey_to_vaultopolis:3': 'abandoned-house',
  'journey_to_vaultopolis:4': 'vault',
  'journey_to_vaultopolis:6': 'vault',
  'journey_to_vaultopolis:7': 'vault',
  'journey_to_vaultopolis:8': 'vault',
  'journey_to_vaultopolis:10': 'vault',
  'journey_to_vaultopolis:12': 'marketplace',
  'journey_to_vaultopolis:14': 'red-rocket',
  'journey_to_vaultopolis:15': 'vault',
  'climbing_the_ranks:2': 'vault',
  'climbing_the_ranks:3': 'robco',
  'betrayal_of_steel:2': 'bos',
  'betrayal_of_steel:4': 'bos',
  'echoes_of_steel:1': 'vault',
  'echoes_of_steel:5': 'vault',
  'food_glowrious_food:1': 'marketplace',
  'food_glowrious_food:4': 'vault',
  'food_glowrious_food:7': 'red-rocket',
  'major_players:3': 'robco',
  'major_players:4': 'vault',
  'wizard_of_water:2': 'vault',
  'wizard_of_water:3': 'robco',
  'wizard_of_water:7': 'marketplace',
  'zines_from_the_commonwealth:1': 'vault',
  'zines_from_the_commonwealth:2': 'vault',
  'zines_from_the_commonwealth:3': 'robco',
  'almost_human:4': 'marketplace',
  'a_wasteland_tail:1': 'abandoned-house',
  'a_wasteland_tail:3': 'vault',
  'a_wasteland_tail:4': 'vault',
  'a_wasteland_tail:6': 'vault',
  'the_book_of_wuv:1': 'vault',
  'the_book_of_wuv:2': 'abandoned-house',
  'nabbed_from_nuka_world:2': 'vault',
  'nabbed_from_nuka_world:4': 'robco',
  'mystery_of_vault_31:5': 'vault',
  'horsemen_post_apocalypse_part_2:2': 'vault',
  'horsemen_post_apocalypse_part_2:3': 'abandoned-house',
  'horsemen_post_apocalypse_part_2:5': 'vault',
  'horsemen_post_apocalypse_part_3:1': 'vault',
  'horsemen_post_apocalypse_part_3:4': 'vault',
  'search_for_johnsons_jersey:2': 'vault',
  'search_for_johnsons_jersey:4': 'vault',
  'search_for_johnsons_jersey:14': 'vault',
  'a_settler_needs_your_help:4': 'vault',
  'detective_case_files:3': 'vault',
  'labor_dispute:2': 'vault',
  'labor_dispute:3': 'vault',
  'labor_dispute:4': 'vault',
  'labor_dispute:5': 'vault',
  'no_thanks_for_the_gobbler:3': 'vault',
  'secret_agent_person:1': 'marketplace',
  'secret_agent_person:5': 'marketplace',
  'when_irish_eyes_are_glowing:1': 'vault',
}

// Single-stage quests have no chain id; only these exact authored titles are mapped.
const SINGLE_STAGE_PLACE: Record<string, QuestPlaceId> = {
  'A Pale Imitation': 'vault',
  'Beware of Over-dog!': 'vault',
  "Can't Stop the Signal": 'abandoned-house',
  'Duo of Destruction: Glowing Radscorpions': 'vault',
  'Ghooooooooooooooooooul!': 'vault',
  'Hot Tub Slime Machine': 'vault',
  'Mall Madness': 'marketplace',
  "My Brothers' Keeper": 'bos',
  'Radiation Leak!': 'vault',
  'Signal Failure': 'vault',
  'Snipping Coupons': 'marketplace',
  'The Abyss': 'vault',
  'The De-Buggers': 'vault',
  'The Mystery of Vault 666': 'vault',
  'The Secret of (REDACTED)': 'vault',
  'Too Good to be True': 'vault',
  'Vault 789': 'vault',
  'War of the Nerds': 'vault',
  'Welcome to Paradise': 'vault',
}

type QuestKey = Pick<VaultQuest, 'title' | 'chain_id' | 'chain_order'>

/** Resolve a quest's place plate from the explicit authored mapping only. */
export function getQuestPlace(quest: QuestKey): QuestPlacePlate | null {
  if (quest.chain_id) {
    const step = STEP_PLACE[`${quest.chain_id}:${quest.chain_order}`]
    const place = step ?? CHAIN_PLACE[quest.chain_id]
    return place ? QUEST_PLACE_PLATES[place] : null
  }
  const place = SINGLE_STAGE_PLACE[quest.title]
  return place ? QUEST_PLACE_PLATES[place] : null
}
